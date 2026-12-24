import {describe, expect, it} from "vitest";
import fs from "node:fs";
import path from "node:path";
import eslint from "eslint";
import js from "@eslint/js";
import CardScript from "../../src/domain/engine/shared/card-script.js";

/**
 * Le LINT des scripts de carte du corpus `packs/_source` : `executeEval`,
 * `customEvals`, et les `xvalue`/`yvalue` en `SCRIPT:`.
 *
 * POURQUOI cette garde existe : ces scripts sont du code rangé dans des
 * DONNÉES. ESLint ne lit pas un fichier JSON, et le moteur avale ce qu'un
 * script lève — condition « non remplie », valeur ramenée à 0, effet ignoré.
 * Une parenthèse oubliée ou un nom mal écrit ne casse donc rien de visible :
 * la carte devient muette, ou injouable, et personne ne le sait avant de la
 * jouer.
 *
 * Elle garde surtout LE CONTRAT des scripts (cf. `CardScript`) : un script ne
 * voit que `cardContent`, `card`, `to` et les globaux. Un script qui lit autre
 * chose ne trouvera rien en jeu — cette garde le dit ici, à la place.
 *
 * Deux exigences :
 *
 * - TOUS les paquets, decks historiques compris : chaque script se lit (pas de
 *   faute de syntaxe) et ne cite que des noms du contrat. C'est ce qu'un
 *   changement du moteur peut casser, à tous les âges d'une carte.
 * - les paquets VIVANTS : en plus, les règles recommandées d'ESLint (variable
 *   jamais lue, clé en double, code inatteignable…). Les decks historiques sont
 *   des archives figées, qu'on ne réécrit pas pour une règle de style.
 *
 * Le corpus est découvert par parcours des dossiers, jamais par nom de carte.
 * `FQ_EXTRA_PACKS` y ajoute d'autres racines (séparées par `path.delimiter`),
 * pour passer la même garde sur un module de contenu qui n'a pas de lanceur de
 * tests :
 *
 *     FQ_EXTRA_PACKS=../fq-card-engine-extended/packs/_source npx vitest run tests/decks/script-contract.test.js
 */

/** Les racines de paquets à garder : celle du dépôt, et celles qu'on y ajoute. */
const PACK_ROOTS = [
    path.join(process.cwd(), "packs", "_source"),
    ...(process.env.FQ_EXTRA_PACKS ?? "").split(path.delimiter).filter(Boolean).map(root => path.resolve(root))
];

/** Les dossiers d'archives : tenus au contrat, pas aux règles recommandées. */
const ARCHIVE_DIRS = ["decks-historique-fq8"];

/** Ce que le navigateur offre à un script, au-delà du langage. */
const BROWSER_GLOBALS = ["console", "setTimeout"];

/** Les globaux de Foundry et des modules sur lesquels un script peut s'appuyer. */
const FOUNDRY_GLOBALS = [
    "game", "canvas", "ui", "foundry", "CONFIG", "Hooks", "ChatMessage", "fromUuid", "fromUuidSync", "socketlib"
];

/** La façade du moteur : l'API des scripts (`cst`, `cond`, `rolls`, `walls`). */
const ENGINE_GLOBALS = ["FqCardEngineModule"];

/**
 * Les variables de carte : le moteur les remplace par leur nombre AVANT
 * d'exécuter le script, qui ne les voit donc jamais comme des noms.
 */
const PLACEHOLDERS = ["XXX", "YYY"];

/**
 * Ce que chaque sorte de script reçoit du moteur. Une valeur X/Y se calcule
 * hors d'un jeu précis : son script n'a que les globaux.
 */
const SCOPE_BY_KIND = {
    executeEval: CardScript.SCOPE,
    customEvals: CardScript.SCOPE,
    xvalue: [],
    yvalue: []
};

/** Le contrat seul : la syntaxe (toujours vérifiée) et les noms. */
const CONTRACT_RULES = {"no-undef": "error"};

/** Les règles recommandées, aux mêmes réglages que le lint du moteur. */
const RECOMMENDED_RULES = {...js.configs.recommended.rules, "no-prototype-builtins": "off", ...CONTRACT_RULES};

const linter = new eslint.Linter();

/**
 * Passe un script au lint, tel que le moteur l'exécute : comme un script (et
 * non un module), en mode strict, avec les seuls noms de son contrat.
 *
 * @param {string} kind   - La sorte de script (clé de `SCOPE_BY_KIND`).
 * @param {string} source - Le script.
 * @param {object} rules  - Les règles à appliquer.
 *
 * @returns {string[]} Les reproches, vides si le script est propre.
 */
function lintScript(kind, source, rules) {
    const names = [...BROWSER_GLOBALS, ...FOUNDRY_GLOBALS, ...ENGINE_GLOBALS, ...PLACEHOLDERS, ...SCOPE_BY_KIND[kind]];
    return linter.verify(source, [{
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "script",
            parserOptions: {ecmaFeatures: {impliedStrict: true}},
            globals: Object.fromEntries(names.map(name => [name, "readonly"]))
        },
        rules
    }]).map(message => `${message.ruleId ?? "syntaxe"} — ${message.message}`);
}

/**
 * Relève les scripts que porte une valeur de paquet, où qu'ils soient rangés.
 *
 * @param {*}        node    - La valeur parcourue.
 * @param {string}   where   - Le fichier, pour le rapport.
 * @param {?string}  card    - La carte en cours de parcours.
 * @param {object[]} scripts - L'accumulateur.
 *
 * @returns {void}
 */
function harvest(node, where, card, scripts) {
    if (Array.isArray(node)) {
        node.forEach(child => harvest(child, where, card, scripts));
        return;
    }
    if (!node || typeof node !== "object") {
        return;
    }
    const owner = typeof node.name === "string" && node.system ? node.name : card;
    for (const [field, value] of Object.entries(node)) {
        if (field === "executeEval" && typeof value === "string" && value.trim()) {
            // Le moteur décode ces trois entités avant d'exécuter un script d'effet.
            const source = value.replaceAll("&gt;", ">").replaceAll("&lt;", "<").replaceAll("&amp;", "&");
            scripts.push({where: `${where} · ${owner} · executeEval`, kind: "executeEval", source});
        } else if ((field === "xvalue" || field === "yvalue") && typeof value === "string"
            && value.startsWith("SCRIPT:")) {
            scripts.push({where: `${where} · ${owner} · ${field}`, kind: field, source: value.substring(7)});
        } else if (field === "customEvals" && Array.isArray(value)) {
            value.filter(evaluation => evaluation?.script?.trim()).forEach(evaluation => {
                scripts.push({where: `${where} · ${owner} · customEvals`, kind: "customEvals", source: evaluation.script});
            });
        } else {
            harvest(value, where, owner, scripts);
        }
    }
}

/**
 * Tous les scripts du corpus, repérés par leur paquet, leur carte et leur champ.
 *
 * @returns {{where: string, kind: string, source: string, archive: boolean}[]} Les scripts découverts.
 */
function corpusScripts() {
    const scripts = [];
    for (const root of PACK_ROOTS) {
        for (const dir of fs.readdirSync(root).filter(name => fs.statSync(path.join(root, name)).isDirectory())) {
            for (const file of fs.readdirSync(path.join(root, dir)).filter(name => name.endsWith(".json"))) {
                const found = [];
                harvest(JSON.parse(fs.readFileSync(path.join(root, dir, file), "utf8")), `${dir}/${file}`, null, found);
                scripts.push(...found.map(script => ({...script, archive: ARCHIVE_DIRS.includes(dir)})));
            }
        }
    }
    return scripts;
}

/**
 * Les reproches faits à une liste de scripts, un par ligne.
 *
 * @param {object[]} scripts - Les scripts à juger.
 * @param {object}   rules   - Les règles à appliquer.
 *
 * @returns {string[]} Les reproches, chacun précédé de sa carte.
 */
function offenders(scripts, rules) {
    return scripts.flatMap(({where, kind, source}) =>
        lintScript(kind, source, rules).map(reproach => `${where} : ${reproach}`));
}

describe("scripts de carte — le contrat, passé au lint", () => {

    const scripts = corpusScripts();

    it("le corpus porte bien des scripts de chaque sorte (sinon la garde ne garde rien)", () => {
        for (const kind of ["executeEval", "customEvals", "xvalue"]) {
            expect(scripts.filter(script => script.kind === kind).length, kind).toBeGreaterThan(0);
        }
        expect(scripts.some(script => script.archive)).toBe(true);
    });

    it("tout script se lit et ne cite que des noms de son contrat, decks historiques compris", () => {
        expect(offenders(scripts, CONTRACT_RULES)).toEqual([]);
    });

    it("tout script d'un paquet vivant passe les règles recommandées d'ESLint", () => {
        expect(offenders(scripts.filter(script => !script.archive), RECOMMENDED_RULES)).toEqual([]);
    });

    // La garde doit mordre : un lint qui ne reproche rien à un script fautif
    // laisserait croire que le corpus est propre.
    describe("ce que la garde attrape", () => {
        it("une faute de syntaxe", () => {
            expect(lintScript("customEvals", "FqCardEngineModule.cond.hasMana(", CONTRACT_RULES))
                .toEqual([expect.stringContaining("syntaxe")]);
        });

        it("un nom du moteur, hors contrat", () => {
            expect(lintScript("executeEval", "cardContent.heal = Constants.actorCurrent.system.fq.mana;", CONTRACT_RULES))
                .toEqual([expect.stringContaining("'Constants' is not defined")]);
        });

        it("une variable jamais déclarée — elle lèverait en jeu, le script étant strict", () => {
            expect(lintScript("executeEval", "total = cardContent.heal;", CONTRACT_RULES))
                .toEqual([expect.stringContaining("'total' is not defined")]);
        });

        it("la carte dans une valeur X/Y, qui ne la reçoit pas", () => {
            expect(lintScript("xvalue", "cardContent.minions.length", CONTRACT_RULES))
                .toEqual([expect.stringContaining("'cardContent' is not defined")]);
            expect(lintScript("executeEval", "cardContent.minions.length", CONTRACT_RULES)).toEqual([]);
        });

        it("une variable déclarée et jamais lue, dans un paquet vivant", () => {
            expect(lintScript("executeEval", "const aide = 1; cardContent.heal = \"2\";", RECOMMENDED_RULES))
                .toEqual([expect.stringContaining("no-unused-vars")]);
        });

        it("rien, pour un script qui s'en tient au contrat", () => {
            const source = "const aid = FqCardEngineModule.cst.myId;"
                + " cardContent.chooseCardsCount = String(game.cards.filter(c => c.system?.fq?.owner === aid).length + XXX);";

            expect(lintScript("executeEval", source, RECOMMENDED_RULES)).toEqual([]);
        });
    });
});
