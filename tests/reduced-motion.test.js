import {describe, expect, it} from "vitest";
import fs from "fs";
import path from "path";

/**
 * Garde-fou : tout ce qui BOUGE dans les feuilles de style du module se plie au
 * réglage « animations réduites » du système (`prefers-reduced-motion`).
 *
 * Chaque animation, et chaque transition qui déplace ou redimensionne quelque
 * chose, doit être neutralisée ou remplacée dans un bloc
 * `@media (prefers-reduced-motion: reduce)` — sur le même sélecteur, ou par une
 * durée `!important` posée sur le même élément. Une animation ajoutée sans son
 * pendant fait échouer cette suite : c'est le but.
 *
 * Les fondus de couleur et d'opacité ne sont pas concernés : ils ne déplacent
 * rien.
 */

const ROOT = process.cwd();

/**
 * Ce qui continue de bouger en animations réduites, et pourquoi.
 */
const KEPT = new Map([
    [".fq-result-bar.is-draining", "la barre dit combien de temps le calque reste : une information, pas un décor"]
]);

/** Propriétés dont la transition déplace ou redimensionne un élément. */
const MOVING = /^(all|transform|translate|scale|rotate|(min-|max-)?(width|height)|top|left|right|bottom|inset(-.+)?|margin(-.+)?|padding(-.+)?)$/;

/** Une durée en tête de transition : aucune propriété nommée, donc toutes. */
const TIME = /^[\d.]+m?s$/;

/**
 * Les feuilles de style du module, telles que `module.json` les charge.
 *
 * @returns {string[]} Leurs chemins, relatifs à la racine du dépôt.
 */
function styleSheets() {
    return JSON.parse(fs.readFileSync(path.join(ROOT, "module.json"), "utf8")).styles;
}

/**
 * Découpe une feuille en blocs de premier niveau.
 *
 * @param {string} css - La feuille, sans commentaires.
 *
 * @returns {Array<{prelude: string, body: string}>} Ses blocs.
 */
function blocks(css) {
    const found = [];
    let depth = 0;
    let preludeStart = 0;
    let bodyStart = 0;
    for (let i = 0; i < css.length; i++) {
        if (css[i] === "{") {
            if (depth === 0) {
                bodyStart = i + 1;
            }
            depth++;
        } else if (css[i] === "}") {
            depth--;
            if (depth === 0) {
                found.push({prelude: css.slice(preludeStart, bodyStart - 1).trim(), body: css.slice(bodyStart, i)});
                preludeStart = i + 1;
            }
        }
    }
    return found;
}

/**
 * Coupe un texte sur un séparateur, hors parenthèses et crochets.
 *
 * @param {string} text      - Le texte.
 * @param {RegExp} separator - Le séparateur, testé caractère par caractère.
 *
 * @returns {string[]} Les morceaux non vides.
 */
function splitOutside(text, separator) {
    const parts = [];
    let depth = 0;
    let current = "";
    for (const char of text) {
        if (char === "(" || char === "[") {
            depth++;
        } else if (char === ")" || char === "]") {
            depth--;
        }
        if (depth === 0 && separator.test(char)) {
            parts.push(current);
            current = "";
        } else {
            current += char;
        }
    }
    parts.push(current);
    return parts.map(part => part.trim()).filter(Boolean);
}

/**
 * Relève les déclarations d'animation et de transition d'une feuille, en
 * distinguant celles posées dans un bloc d'animations réduites.
 *
 * @param {string} file - Le chemin de la feuille.
 *
 * @returns {{normal: object[], reduced: object[]}} Les déclarations, par sélecteur.
 */
function motionOf(file) {
    const css = fs.readFileSync(path.join(ROOT, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const normal = [];
    const reduced = [];
    const walk = (text, inReduced, optIn) => {
        for (const {prelude, body} of blocks(text)) {
            if (/^@(keyframes|property|font-face)/.test(prelude)) {
                continue;
            }
            if (prelude.startsWith("@")) {
                walk(body,
                    inReduced || /prefers-reduced-motion:\s*reduce/.test(prelude),
                    optIn || /prefers-reduced-motion:\s*no-preference/.test(prelude));
                continue;
            }
            // Une animation réservée à qui n'a rien demandé est déjà en règle.
            if (optIn) {
                continue;
            }
            for (const declaration of splitOutside(body, /;/)) {
                const [property, ...rest] = declaration.split(":");
                const value = rest.join(":").trim();
                if (!/^(animation|animation-name|animation-duration|transition|transition-duration)$/.test(property.trim())) {
                    continue;
                }
                for (const selector of splitOutside(prelude, /,/)) {
                    (inReduced ? reduced : normal).push({
                        file, selector: selector.replace(/\s+/g, " "), property: property.trim(), value
                    });
                }
            }
        }
    };
    walk(css, false, false);
    return {normal, reduced};
}

/**
 * Les marques d'un sélecteur composé : balise, classes, identifiant, attributs,
 * pseudo-élément. Les pseudo-classes d'état (`:hover`, `:not(…)`) n'en sont pas.
 *
 * @param {string} compound - Le sélecteur composé.
 *
 * @returns {string[]} Ses marques.
 */
function marks(compound) {
    return compound
        .replace(/(?<!:):(?!:)[\w-]+(\((?:[^()]|\([^()]*\))*\))?/g, "")
        .match(/::[\w-]+|[.#][\w-]+|\[[^\]]*\]|^[a-z][\w-]*/g) ?? [];
}

/**
 * Dit si un sélecteur vise le même élément qu'un autre, en moins précis : son
 * dernier composé n'exige rien que l'autre n'ait, et ses ancêtres se retrouvent,
 * dans l'ordre, parmi ceux de l'autre. Un pseudo-élément est un autre élément
 * que son porteur : les deux sélecteurs doivent viser le même.
 *
 * @param {string} loose  - Le sélecteur le moins précis.
 * @param {string} strict - Le sélecteur le plus précis.
 *
 * @returns {boolean} Vrai si `loose` s'applique partout où `strict` s'applique.
 */
function targetsSameElement(loose, strict) {
    const looseParts = splitOutside(loose, /[\s>+~]/).map(marks);
    const strictParts = splitOutside(strict, /[\s>+~]/).map(marks);
    const within = (a, b) => a.every(mark => b.includes(mark));
    const pseudo = part => part.filter(mark => mark.startsWith("::")).join();
    if (!within(looseParts.at(-1), strictParts.at(-1)) || pseudo(looseParts.at(-1)) !== pseudo(strictParts.at(-1))) {
        return false;
    }
    let from = 0;
    return looseParts.slice(0, -1).every((part) => {
        const index = strictParts.slice(from, -1).findIndex(other => within(part, other));
        from += index + 1;
        return index >= 0;
    });
}

/**
 * Dit si une déclaration qui bouge a son pendant en animations réduites.
 *
 * @param {object}   rule    - La déclaration hors bloc réduit.
 * @param {object[]} reduced - Les déclarations des blocs réduits de la même feuille.
 *
 * @returns {boolean} Vrai si elle est neutralisée ou remplacée.
 */
function isCovered(rule, reduced) {
    const family = rule.property.startsWith("animation") ? "animation" : "transition";
    const sameFamily = reduced.filter(other => other.property.startsWith(family));
    const shortens = other => other.property === `${family}-duration`;
    // Une durée infime rejouée sans fin clignoterait : raccourcir ne vaut que
    // pour ce qui se joue une fois. Une animation sans fin doit être retirée
    // ou remplacée.
    const endless = /\binfinite\b/.test(rule.value);
    return sameFamily.some(other => other.selector === rule.selector && !(shortens(other) && endless))
        || !endless && sameFamily.some(other => shortens(other) && /!important/.test(other.value)
            && targetsSameElement(other.selector, rule.selector));
}

/**
 * Dit si une transition déplace ou redimensionne quelque chose.
 *
 * @param {string} value - La valeur de la déclaration `transition`.
 *
 * @returns {boolean} Vrai si l'une de ses propriétés bouge.
 */
function movesSomething(value) {
    return splitOutside(value, /,/).some((part) => {
        const property = part.split(/\s+/)[0];
        return TIME.test(property) || MOVING.test(property);
    });
}

const SHEETS = styleSheets().map(motionOf);
const MOVES = SHEETS.flatMap(({normal, reduced}) => normal
    .filter(rule => !/^none\b/.test(rule.value))
    .filter(rule => rule.property.startsWith("animation")
        ? rule.property !== "animation-duration"
        : rule.property === "transition" && movesSomething(rule.value))
    .map(rule => ({...rule, covered: isCovered(rule, reduced)})));

describe("animations réduites — tout ce qui bouge se plie au réglage du système", () => {
    it("le relevé lit bien les feuilles de style : il y trouve leurs animations", () => {
        expect(SHEETS.length).toBeGreaterThan(10);
        expect(MOVES.filter(rule => rule.property.startsWith("animation")).length).toBeGreaterThan(40);
        expect(MOVES.filter(rule => rule.property === "transition").length).toBeGreaterThan(5);
    });

    it("chaque animation est neutralisée ou remplacée quand le système en demande moins", () => {
        const loose = MOVES
            .filter(rule => rule.property.startsWith("animation") && !rule.covered && !KEPT.has(rule.selector))
            .map(rule => `${rule.file} — ${rule.selector} { ${rule.property}: ${rule.value} }`);

        expect(loose).toEqual([]);
    });

    it("chaque transition qui déplace ou redimensionne l'est aussi", () => {
        const loose = MOVES
            .filter(rule => rule.property === "transition" && !rule.covered && !KEPT.has(rule.selector))
            .map(rule => `${rule.file} — ${rule.selector} { ${rule.property}: ${rule.value} }`);

        expect(loose).toEqual([]);
    });

    it("ce qui est gardé en mouvement existe encore : la liste ne retient rien de périmé", () => {
        const selectors = new Set(MOVES.map(rule => rule.selector));

        expect([...KEPT.keys()].filter(selector => !selectors.has(selector))).toEqual([]);
    });

    describe("targetsSameElement — une durée `!important` vaut pour le même élément, visé plus précisément", () => {
        it.each([
            [".fq-draw-reveal-card", ".fq-draw-reveal-overlay.fq-draw-reveal-in .fq-draw-reveal-card", true],
            [".fq-draw-reveal-card", ".fq-draw-reveal-card.fq-card", true],
            [".fq-card-selection-card .fq-card-inner", ".fq-overlay .fq-card-selection-card:hover .fq-card-inner", true],
            [".fq-draw-reveal-card", ".fq-draw-reveal-card::after", false],
            [".fq-draw-reveal-card::after", ".fq-draw-reveal-card", false],
            [".fq-draw-reveal-card::after", ".fq-overlay .fq-draw-reveal-card::after", true],
            [".fq-draw-reveal-card", ".fq-draw-reveal-card .fq-card-inner", false],
            [".fq-a .fq-b", ".fq-b", false],
            [".fq-a.fq-c", ".fq-a", false]
        ])("%s couvre %s : %s", (loose, strict, expected) => {
            expect(targetsSameElement(loose, strict)).toBe(expected);
        });
    });
});
