const js = require("@eslint/js");

// Les noms que le code peut utiliser sans les déclarer ni les importer. Tout
// autre nom libre est une erreur (`no-undef`) : une faute de frappe dans un nom
// de variable est arrêtée ici au lieu d'échouer en pleine partie.
//
// Les listes sont tenues à la main, et courtes exprès. La liste complète des
// noms d'un navigateur laisserait passer `name`, `event`, `status`, `top`… qui
// existent tous sur la page : l'oubli d'une déclaration ne se verrait pas.
// Un nouveau global s'ajoute ici, dans la liste de celui qui le fournit.

/** Fournis par le navigateur. */
const BROWSER = [
    "window", "document", "console",
    "setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "getComputedStyle",
    "Node", "HTMLElement", "DOMParser", "FormData",
    "Event", "EventTarget", "MouseEvent", "KeyboardEvent", "FocusEvent"
];

/** Fournis par Foundry. */
const FOUNDRY = [
    "game", "ui", "foundry", "Hooks", "CONFIG", "CONST",
    "Actor", "Item", "ActiveEffect", "Cards", "Card", "ChatMessage", "Folder", "Macro", "Roll",
    "ImagePopout", "SortingHelpers", "fromUuid", "fromUuidSync",
    "Handlebars", "PIXI", "$"
];

/** Fournis par le système de jeu et par les modules dont celui-ci dépend. */
const PARTNERS = ["dnd5e", "libWrapper", "socketlib", "Sequence", "Sequencer"];

/** Posés sur la page par le module lui-même (`init-engine.js`). */
const OWN = ["FqCardEngineModule"];

/** Fournis par Node aux suites de tests, en plus de ceux de la page simulée. */
const NODE = ["process", "global", "__dirname", "setImmediate"];

/**
 * Déclare une liste de noms comme globaux.
 *
 * @param {string[]} names  - Les noms.
 * @param {string}   access - "readonly" : le code les lit ; "writable" : il peut aussi les remplacer.
 *
 * @returns {Object<string, string>} Les globaux, au format d'ESLint.
 */
const globalsOf = (names, access) => Object.fromEntries(names.map(name => [name, access]));

module.exports = [
    {
        files: ["**/*.js", "**/*.mjs"],
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "module",
            globals: globalsOf([...BROWSER, ...FOUNDRY, ...PARTNERS, ...OWN], "readonly"),
        },
    },

    // Les suites de tests remplacent les globaux de Foundry par des doublures.
    {
        files: ["tests/**/*.js"],
        languageOptions: {
            globals: globalsOf([...BROWSER, ...FOUNDRY, ...PARTNERS, ...OWN, ...NODE], "writable"),
        },
    },

    js.configs.recommended,

    {
        rules: {
            "no-unused-vars": [
                "error",
                {
                    argsIgnorePattern: "^_", varsIgnorePattern: "^_",
                    caughtErrorsIgnorePattern: "^_"
                },
            ],
            "no-prototype-builtins": "off",
            "indent": ["error", 4, {"ignoredNodes": ["TemplateLiteral *"]}],
            "quotes": ["error", "double", {"allowTemplateLiterals": true}],
            "semi": ["error", "always"],
            "no-restricted-syntax": [
                "error",
                {
                    "selector": "MemberExpression[object.name='game'][property.name='actors']",
                    "message": "L'accès à game.actors est interdit."
                },
                // Interdit game['actors'] (accès par index)
                {
                    "selector": "MemberExpression[object.name='game'][computed=true][property.type='Literal'][property.value='actors']",
                    "message": "L'accès à game['actors'] est interdit."
                },
                // Interdit game?.actors (optional chaining)
                {
                    "selector": "ChainExpression > MemberExpression[object.name='game'][property.name='actors']",
                    "message": "L'accès à game?.actors est interdit."
                },
                // Interdit game?.['actors']
                {
                    "selector": "ChainExpression > MemberExpression[object.name='game'][computed=true][property.type='Literal'][property.value='actors']",
                    "message": "L'accès à game?.['actors'] est interdit."
                }
            ]
        }
    }
];