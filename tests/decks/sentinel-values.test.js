import {describe, expect, it} from "vitest";
import fs from "node:fs";
import path from "node:path";
import CardBound from "../../src/domain/system/cards/card-bound.js";

/**
 * La garde des VALEURS SENTINELLES du corpus `packs/_source`.
 *
 * POURQUOI cette garde existe : les cartes disaient « pas de critique »,
 * « inesquivable », « portée illimitée », « rejouable sans limite » par un
 * nombre démesuré — `-9999`, `-99999`, `999999999`, `99999999`, écrit autrement
 * d'une carte à l'autre. Rien ne distinguait ce nombre d'une vraie valeur :
 * le moteur le devinait par arithmétique (un bonus de −9999 ferme le critique)
 * ou par des seuils cachés (« au-delà de 99 », « au-delà de 100 »).
 *
 * Ces idées ont maintenant un nom :
 *
 * - `noCrit`, `sureCrit`, `unavoidable` — des cases à cocher du choix ;
 * - `infini` — le mot-clé d'une borne sans limite ({@link CardBound}), dans
 *   `maxReach`, `nbTargets` et `replayable`, et nulle part ailleurs.
 *
 * La garde empêche les nombres démesurés de revenir dans les paquets VIVANTS.
 * Les decks historiques sont des archives figées : ils gardent leur écriture
 * d'époque, que le moteur lit toujours (cf. `CardBound.isUnlimited`).
 *
 * Hors périmètre, et dit ici pour qu'on ne le croie pas oublié : les VALEURS
 * DE CHANGEMENT des effets actifs (`applyEffectsFormulas…changes[].value`).
 * `999999` de points de vie ou `-999999` de bonus de dégâts y décrivent un état
 * d'immunité porté par un effet, pas un champ de carte ; c'est un autre
 * mécanisme, qui reste à nommer.
 *
 * Le corpus est découvert par parcours des dossiers. `FQ_EXTRA_PACKS` y ajoute
 * d'autres racines (séparées par `path.delimiter`), pour passer la même garde
 * sur un module de contenu qui n'a pas de lanceur de tests :
 *
 *     FQ_EXTRA_PACKS=../fq-card-engine-extended/packs/_source npx vitest run tests/decks/sentinel-values.test.js
 */

/** Les racines de paquets à garder : celle du dépôt, et celles qu'on y ajoute. */
const PACK_ROOTS = [
    path.join(process.cwd(), "packs", "_source"),
    ...(process.env.FQ_EXTRA_PACKS ?? "").split(path.delimiter).filter(Boolean).map(root => path.resolve(root))
];

/** Les dossiers d'archives : hors de cette garde. */
const ARCHIVE_DIRS = ["decks-historique-fq8"];

/** Une valeur faite uniquement de 9 (au moins trois), signe compris : la signature d'une sentinelle. */
const SENTINEL = /^-?9{3,}$/;

/** Les seuls champs d'un choix où le mot-clé d'une borne sans limite a un sens. */
const BOUND_FIELDS = ["maxReach", "nbTargets", "replayable"];

/**
 * Les choix de carte des paquets vivants.
 *
 * @returns {{where: string, choice: object}[]} Chaque choix, avec de quoi le retrouver.
 */
function liveChoices() {
    const found = [];
    for (const root of PACK_ROOTS) {
        for (const dir of fs.readdirSync(root, {withFileTypes: true})) {
            if (!dir.isDirectory() || ARCHIVE_DIRS.includes(dir.name)) {
                continue;
            }
            for (const file of fs.readdirSync(path.join(root, dir.name)).filter(name => name.endsWith(".json"))) {
                const deck = JSON.parse(fs.readFileSync(path.join(root, dir.name, file), "utf8"));
                for (const card of deck.cards ?? []) {
                    (card.system?.fq?.choices ?? []).forEach((choice, index) => {
                        found.push({where: `${dir.name}/${file} · ${card.name} · choix ${index}`, choice});
                    });
                }
            }
        }
    }
    return found;
}

/**
 * Parcourt toutes les valeurs simples d'un choix.
 *
 * @param {*}        node  - Le nœud courant.
 * @param {string[]} trail - Le chemin jusqu'à lui.
 * @param {function(string[], *): void} visit - Appelée pour chaque valeur simple.
 *
 * @returns {void}
 */
function walk(node, trail, visit) {
    if (node !== null && typeof node === "object") {
        for (const [key, value] of Object.entries(node)) {
            walk(value, [...trail, key], visit);
        }
        return;
    }
    visit(trail, node);
}

/**
 * Indique si un chemin désigne la valeur d'un changement d'effet actif.
 *
 * @param {string[]} trail - Le chemin de la valeur dans le choix.
 *
 * @returns {boolean} True pour `…changes[n].value`.
 */
function isEffectChangeValue(trail) {
    return trail.at(-1) === "value" && trail.at(-3) === "changes";
}

describe("Valeurs sentinelles des paquets vivants", () => {
    const choices = liveChoices();

    it("le corpus n'est pas vide", () => {
        expect(choices.length).toBeGreaterThan(100);
    });

    it("aucun champ de carte ne porte un nombre démesuré en guise de drapeau", () => {
        const offenders = [];
        for (const {where, choice} of choices) {
            walk(choice, [], (trail, value) => {
                if (SENTINEL.test(String(value ?? "").trim()) && !isEffectChangeValue(trail)) {
                    offenders.push(`${where} · ${trail.join(".")} = ${value}`);
                }
            });
        }

        expect(offenders).toEqual([]);
    });

    it("le mot-clé `infini` ne s'écrit que dans une borne (portée max, cibles, rejouabilité)", () => {
        const offenders = [];
        for (const {where, choice} of choices) {
            walk(choice, [], (trail, value) => {
                if (value === CardBound.UNLIMITED && !(trail.length === 1 && BOUND_FIELDS.includes(trail[0]))) {
                    offenders.push(`${where} · ${trail.join(".")}`);
                }
            });
        }

        expect(offenders).toEqual([]);
    });

    it("aucun choix ne coche à la fois « sans critique » et « critique assuré »", () => {
        const offenders = choices
            .filter(({choice}) => choice.noCrit === true && choice.sureCrit === true)
            .map(({where}) => where);

        expect(offenders).toEqual([]);
    });

    it("une case de toucher cochée remplace le bonus démesuré, elle ne s'y ajoute pas", () => {
        const offenders = choices
            .filter(({choice}) => ((choice.noCrit === true || choice.sureCrit === true) && choice.bonusCrit)
                || (choice.unavoidable === true && choice.bonusEva))
            .map(({where}) => where);

        expect(offenders).toEqual([]);
    });
});
