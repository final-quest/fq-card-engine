import {describe, expect, it} from "vitest";
import fs from "node:fs";
import path from "node:path";
import CardCondition from "../../src/domain/engine/shared/card-condition.js";
import Constants from "../../src/domain/constants.js";
import StatusEffects from "../../src/domain/system/effects/status-effects.js";

/**
 * Garde-fou des RÉFÉRENCES sortantes des decks sources : une carte ne cite ni
 * un prédicat, ni une clé de traduction, ni un nom d'effet qui n'existe pas.
 *
 * POURQUOI cette garde existe : un `customEval` est une expression évaluée par
 * `eval()` dont l'échec vaut « condition non remplie » — une faute de frappe
 * sur `FqCardEngineModule.cond.xxx` ne lève donc aucune erreur visible, elle
 * rend simplement la carte injouable pour toujours, silencieusement. Même
 * silence pour une clé i18n absente : `game.i18n.localize` rend la clé brute,
 * et c'est elle que le joueur lit.
 *
 * Même silence encore pour un NOM D'EFFET. Les cartes se répondent par le nom
 * anglais des effets qu'elles posent : l'une pose « Burn », une autre compte
 * les « Burn » de sa cible, une troisième les retire. Renommer l'effet d'un
 * côté sans l'autre ne lève rien — la condition ne se remplit plus jamais, le
 * compte vaut 0, le retrait ne trouve rien. Un nom lu doit donc être posé
 * quelque part : par une carte, ou par un statut du registre du moteur.
 *
 * Le corpus est balayé par glob de répertoire
 * (`packs/_source/decks-pattern-fq8`), jamais par nom de carte. Pour les noms
 * d'effets, `FQ_EXTRA_PACKS` y ajoute d'autres racines de paquets (séparées par
 * `path.delimiter`) : les cartes d'un module de contenu lisent des effets que
 * posent les statuts du moteur, et réciproquement.
 *
 *     FQ_EXTRA_PACKS=../fq-card-engine-extended/packs/_source npx vitest run tests/decks/deck-references.test.js
 */

const DECKS_DIR = path.resolve(__dirname, "../../packs/_source/decks-pattern-fq8");
const LANG_DIR = path.resolve(__dirname, "../../lang");

const fr = JSON.parse(fs.readFileSync(path.join(LANG_DIR, "fr.json"), "utf8"));
const en = JSON.parse(fs.readFileSync(path.join(LANG_DIR, "en.json"), "utf8"));

/** Les cartes de tous les decks pattern, avec leur fichier d'origine. */
function collectCards() {
    return fs.readdirSync(DECKS_DIR).filter(f => f.endsWith(".json")).flatMap(file => {
        const doc = JSON.parse(fs.readFileSync(path.join(DECKS_DIR, file), "utf8"));
        const cards = Array.isArray(doc) ? doc : (doc.cards ?? [doc]);
        return cards.map(card => ({file, card}));
    });
}

/**
 * Parcourt récursivement une valeur de carte et collecte, dans les accumulateurs
 * fournis, les membres `FqCardEngineModule.cond.*`/`cst.*` cités par ses chaînes
 * et les clés i18n portées par ses champs `key`.
 */
function harvest(value, {members, keys}) {
    if (!value || typeof value !== "object") {
        return;
    }
    for (const [field, child] of Object.entries(value)) {
        if (typeof child !== "string") {
            harvest(child, {members, keys});
        } else if (field === "key" && child.startsWith("FQ")) {
            keys.add(child);
        } else {
            for (const [, name] of child.matchAll(/FqCardEngineModule\.cond\.(\w+)/g)) {
                members.add(`cond.${name}`);
            }
            for (const [, name] of child.matchAll(/FqCardEngineModule\.cst\.(\w+)/g)) {
                members.add(`cst.${name}`);
            }
        }
    }
}

const members = new Set();
const keys = new Set();
for (const {card} of collectCards()) {
    if (card?.name?.startsWith("FQ")) {
        keys.add(card.name);
    }
    for (const face of card?.faces ?? []) {
        if (face?.text?.startsWith("FQ")) {
            keys.add(face.text);
        }
    }
    harvest(card?.system, {members, keys});
}

/** Les dossiers de decks pattern où lire les noms d'effets : celui du dépôt, et ceux qu'on y ajoute. */
const EFFECT_DECK_DIRS = [
    DECKS_DIR,
    ...(process.env.FQ_EXTRA_PACKS ?? "").split(path.delimiter).filter(Boolean)
        .map(root => path.join(path.resolve(root), "decks-pattern-fq8"))
];

/**
 * Parcourt récursivement une valeur de carte et collecte les noms d'effets
 * qu'elle POSE (une donnée d'effet nommée, ou un statut normalisé du registre)
 * et ceux qu'elle LIT (un retrait par nom, un prédicat d'effets, une
 * comparaison de nom dans un script).
 *
 * @param {*}      value - La valeur à parcourir.
 * @param {string} where - La carte d'où elle vient, pour le message d'échec.
 * @param {{posed: Set<string>, read: Map<string, Set<string>>}} names - Les accumulateurs.
 *
 * @returns {void}
 */
function harvestEffectNames(value, where, names) {
    if (!value || typeof value !== "object") {
        return;
    }
    const note = name => names.read.set(name, (names.read.get(name) ?? new Set()).add(where));
    if (typeof value.name === "string" && value.name && ("changes" in value || "duration" in value)) {
        names.posed.add(value.name);
    }
    for (const effect of StatusEffects.expand(value.status) ?? []) {
        names.posed.add(effect.name);
    }
    for (const [field, child] of Object.entries(value)) {
        if (typeof child !== "string") {
            harvestEffectNames(child, where, names);
        } else if (field === "removeEffectName") {
            // « @choose » laisse le joueur choisir : ce n'est pas un nom.
            if (child && !child.startsWith("@")) {
                note(child);
            }
        } else {
            for (const [, list] of child.matchAll(/cond\.\w*Effect\w*\(\s*\[([^\]]*)\]/g)) {
                for (const [, name] of list.matchAll(/"([^"]+)"/g)) {
                    note(name);
                }
            }
            for (const [, name] of child.matchAll(/\.name\s*===?\s*"([^"]+)"/g)) {
                note(name);
            }
        }
    }
}

const effectNames = {
    // Un statut du registre pose ses effets quelle que soit la carte qui l'appelle.
    posed: new Set(Object.keys(StatusEffects.STATUS_CHOICES)
        .flatMap(key => StatusEffects.expand(key) ?? []).map(effect => effect.name)),
    read: new Map()
};
for (const dir of EFFECT_DECK_DIRS) {
    for (const file of fs.readdirSync(dir).filter(f => f.endsWith(".json"))) {
        for (const card of JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).cards ?? []) {
            harvestEffectNames(card?.system, `${file} :: ${card.name}`, effectNames);
        }
    }
}

describe("Références des decks pattern fq8", () => {

    it("tout membre FqCardEngineModule.cond/cst cité par un deck existe", () => {
        const namespaces = {cond: CardCondition, cst: Constants};
        // `in` plutôt qu'un accès : les membres de `cst` sont des getters statiques,
        // dont l'évaluation exigerait un `game` monté.
        const offenders = [...members]
            .filter(member => !(member.split(".")[1] in namespaces[member.split(".")[0]]))
            .sort();

        expect(offenders).toEqual([]);
    });

    it("toute clé i18n citée par un deck (titre, description, message) existe en fr et en en", () => {
        const offenders = [...keys].flatMap(key => [
            ...(key in fr ? [] : [`fr.json :: ${key}`]),
            ...(key in en ? [] : [`en.json :: ${key}`])
        ]).sort();

        expect(offenders).toEqual([]);
    });

    it("tout nom d'effet lu par un deck (condition, compte, retrait) est posé par une carte ou par un statut du moteur", () => {
        const offenders = [...effectNames.read]
            .filter(([name]) => !effectNames.posed.has(name))
            .map(([name, cards]) => `« ${name} » lu par ${[...cards].sort().join(", ")}`)
            .sort();

        expect(offenders).toEqual([]);
    });

    it("le corpus balayé n'est pas vide (garde-fou d'auto-couverture)", () => {
        expect(members.size).toBeGreaterThan(0);
        expect(keys.size).toBeGreaterThan(0);
        // Les combos de l'Élémentaliste lisent ces deux noms : s'ils manquent, la récolte est cassée.
        expect([...effectNames.read.keys()]).toEqual(expect.arrayContaining(["Burn", "Frost"]));
        expect(effectNames.read.size).toBeGreaterThanOrEqual(5);
        expect(effectNames.posed.size).toBeGreaterThan(50);
    });
});
