import {beforeEach, describe, expect, test, vi} from "vitest";
import {makeCard, makeChoice, makeXyRowsHtml} from "../factories.js";
import DialogV2Double from "../doubles/dialog-v2.js";
import {HAND_TYPE, PILE_TYPE} from "../../src/domain/trading/trading-cards.js";

// Le personnage porteur de la main : le dialogue prélève sur l'ACTEUR qu'elle
// désigne, jamais sur un personnage attitré d'utilisateur.
const ACTOR_ID = "actor-1";

// ─── Mocks des feuilles Foundry (couplées à dnd5e / DOM, hors périmètre ici) ──
// Couture identique à tests/window/play-dialog.test.js : vi.mock est hissé PAR
// FICHIER (limitation Vitest), donc redéclaré ici.
vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

vi.mock("../../src/domain/engine/play-card.js", () => ({
    default: {
        discardCard: vi.fn(),
        callBackplayCard: vi.fn().mockResolvedValue(null),
        renderChatMessage: vi.fn()
    }
}));

globalThis.socketlib = {
    registerModule: vi.fn(() => ({register: vi.fn()}))
};

// Import dynamique APRÈS les mocks : peuple window.FqCardEngineModule sans
// dépendre du rendu réel (Handlebars reste mocké, Foundry rend le dialogue par
// sa doublure — tests/doubles/dialog-v2.js).
await import("../../src/init-engine.js");

globalThis.CONST.DOCUMENT_OWNERSHIP_LEVELS = {NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3};

/**
 * Construit un choix de carte jouable, avec un champ `damage` portant une
 * variable `XXX` (pilote le vrai clic sur une pastille de X, jamais une
 * ré-implémentation du re-rendu).
 *
 * @param {object} [overrides] Surcharge de premier niveau (merge superficiel).
 * @returns {object} Un choix de carte jouable, avec `damage: "XXXd6"` par défaut.
 */
function makeVariableChoice(overrides = {}) {
    return makeChoice({replayable: "", damage: "XXXd6", targetType: "Default", ...overrides});
}

/**
 * Construit une carte jouable par `playDialog`, dont la description
 * interpole `{0_damage}` (le champ `damage` du premier choix).
 *
 * @param {object} [overrides] Surcharge de premier niveau (merge superficiel).
 * @returns {object} Une carte jouable, une seule face, un seul choix par défaut.
 */
function makePlayableCard(overrides = {}) {
    return makeCard({
        face: 0,
        faces: {0: {text: "{0_damage}"}},
        system: {
            fq: {
                maxSameCard: 1,
                class: "neutral",
                level: 1,
                isInnate: false,
                choices: [makeVariableChoice()]
            }
        },
        ...overrides
    });
}

/**
 * Construit une pile de défausse espionnable, filtrable par `playDialog`.
 *
 * @param {object} [overrides] Surcharge de premier niveau (merge superficiel).
 * @returns {object} Une pile de défausse simple.
 */
function makePile(overrides = {}) {
    return {
        id: "pile-1",
        system: {fq: {type: PILE_TYPE}},
        testUserPermission: vi.fn(() => true),
        ...overrides
    };
}

/**
 * Construit une main (`Cards` de type hand) navigable par `playDialog`, avec
 * la permission OWNER par défaut (jeu autorisé).
 *
 * @param {object[]} cards       Les cartes de la main (insérées dans un `Set`).
 * @param {object}   [overrides] Surcharge de premier niveau (merge superficiel).
 * @returns {object} Une main simple.
 */
function makeHand(cards, overrides = {}) {
    return {
        id: "hand-1",
        permission: CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER,
        // La main désigne son porteur : c'est sur lui que tout le dialogue porte.
        system: {fq: {type: HAND_TYPE, owner: ACTOR_ID}},
        cards: new Set(cards),
        ...overrides
    };
}

/**
 * Le balisage minimal que rend le gabarit du dialogue, pour ce que consomme
 * `refreshDescription` : le bloc des champs (`.cards-dialog`, avec les rangées
 * de pastilles `XXX`/`YYY` demandées) et le conteneur de description
 * (`.fq-card-description-box` / `.fq-card-description`), avec un texte initial
 * sentinelle pour prouver qu'un re-rendu a bien eu lieu.
 *
 * @param {{withX?: boolean, withY?: boolean, withDescription?: boolean, withPanel?: boolean}} [opts]
 *        Les éléments à inclure.
 * @returns {string} Le balisage.
 */
function makeDialogContent({withX = true, withY = false, withDescription = true, withPanel = false} = {}) {
    const rows = makeXyRowsHtml([withX && "XXX", withY && "YYY"].filter(Boolean));
    const description = withDescription
        ? "<div class=\"fq-card-description-box\" style=\"font-size: 40px\">"
        + "<span class=\"fq-card-description\">SENTINEL-INITIAL</span></div>"
        : "";
    const panel = withPanel ? "<div class=\"fq-play-targets-content\">PANEL-SENTINEL</div>" : "";
    return `<div class="cards-dialog">${rows}</div>${description}${panel}`;
}

// Ce que rend le gabarit du dialogue (`dialog-play.hbs`) au prochain `playDialog`.
let playContent = "";

/**
 * Ouvre le dialogue d'une carte : Foundry (sa doublure) le rend dans la page,
 * autour du balisage du gabarit.
 *
 * @param {object} hand   La main qui porte la carte.
 * @param {object} shown  La carte à ouvrir.
 * @param {object} [opts] Les éléments du gabarit à inclure (voir `makeDialogContent`).
 * @returns {Promise<HTMLElement>} La racine du dialogue rendu.
 */
async function openDialog(hand, shown, opts) {
    playContent = makeDialogContent(opts);
    await window.FqCardEngineModule.playDialog(hand, shown);
    return DialogV2Double.instances.at(-1).element;
}

/**
 * Clique la pastille d'une valeur, dessinée par le dialogue au rendu.
 *
 * @param {HTMLElement} root     La racine du dialogue rendu.
 * @param {string}      variable La variable : `XXX` ou `YYY`.
 * @param {number}      value    La valeur à choisir.
 * @returns {void}
 */
function choose(root, variable, value) {
    root.querySelector(`.fq-play-xy-row[data-variable="${variable}"] .fq-play-xy-pill[data-value="${value}"]`).click();
}

describe("card-actions.js — refreshDescription (re-rendu vivant de la description au choix de X/Y, AFF-09)", () => {
    let card;
    let pile;
    let currentCards;

    beforeEach(() => {
        vi.clearAllMocks();

        card = makePlayableCard({id: "card-1", _id: "card-1", sort: 1});
        pile = makePile();
        currentCards = makeHand([card]);

        DialogV2Double.reset();
        document.body.replaceChildren();
        globalThis.foundry.applications.api.DialogV2 = DialogV2Double;
        globalThis.foundry.applications.handlebars.renderTemplate = async (template, data) => (
            template.includes("dialog-play.hbs") ? playContent : `<div>${template} - ${JSON.stringify(data)}</div>`);
        Hooks.off = vi.fn();
        globalThis.ui = {
            notifications: {
                warn: vi.fn(),
                error: vi.fn()
            }
        };
        globalThis.game = {
            cards: [currentCards, pile],
            user: {
                character: {
                    id: ACTOR_ID,
                    isOwner: true,
                    name: "Test Character",
                    img: "character.png",
                    items: [],
                    system: {
                        attributes: {hp: {value: 8, max: 10}},
                        abilities: {},
                        fq: {
                            action: {value: 3, max: 5},
                            mana: {value: 2, max: 4},
                            zeal: {value: 1, max: 8},
                            cards: {currentDrop: 0}
                        }
                    }
                },
                targets: new Set()
            },
            i18n: {
                localize: (key) => key,
                format: (key, obj) => `${key} ${JSON.stringify(obj)}`
            },
            combat: null
        };
        // FormDataExtended réel (pas un mock à valeur constante, contrairement à
        // play-dialog.test.js) : lit les VRAIES valeurs du formulaire du dialogue
        // — celui de Foundry, qui enveloppe le gabarit — via l'API FormData de
        // jsdom. X et Y n'y figurent pas : le dialogue les lit sur les pastilles.
        globalThis.foundry.applications.ux = {
            FormDataExtended: vi.fn().mockImplementation(function (form) {
                this.object = Object.fromEntries(new FormData(form).entries());
            })
        };
    });

    test("Test 1 : au choix d'une pastille de X, .fq-card-description est remplacé par la description recalculée avec la valeur choisie", async () => {
        const root = await openDialog(currentCards, card, {withX: true});

        choose(root, "XXX", 3);

        const span = root.querySelector(".fq-card-description");
        expect(span.innerHTML).toContain("3d6");
        expect(span.innerHTML).not.toContain("Xd6");
        expect(span.innerHTML).not.toContain("SENTINEL-INITIAL");
    });

    test("Test 2 : au choix d'une pastille de Y, le même re-rendu a lieu", async () => {
        const cardWithY = makePlayableCard({
            id: "card-y", _id: "card-y", sort: 1,
            system: {
                fq: {
                    maxSameCard: 1, class: "neutral", level: 1, isInnate: false,
                    choices: [makeVariableChoice({damage: "YYYd4"})]
                }
            }
        });
        currentCards = makeHand([cardWithY]);
        globalThis.game.cards = [currentCards, pile];

        const root = await openDialog(currentCards, cardWithY, {withX: false, withY: true});

        choose(root, "YYY", 2);

        const span = root.querySelector(".fq-card-description");
        expect(span.innerHTML).toContain("2d4");
        expect(span.innerHTML).not.toContain("Yd4");
    });

    test("Test 3 : le font-size de .fq-card-description-box est recalculé sur le texte visible de la nouvelle description", async () => {
        const root = await openDialog(currentCards, card, {withX: true});

        choose(root, "XXX", 3);

        const DisplayCard = (await import("../../src/domain/interface/card-svg/display-card.js")).default;
        const box = root.querySelector(".fq-card-description-box");
        const span = root.querySelector(".fq-card-description");
        const expectedSize = DisplayCard.getDescriptionSizeForCardSvg(span.textContent);
        expect(box.style.fontSize).toBe(`${expectedSize}px`);
    });

    test("Test 4 : changer de pastille re-rend la description avec la nouvelle valeur", async () => {
        const root = await openDialog(currentCards, card, {withX: true});

        choose(root, "XXX", 3);
        expect(root.querySelector(".fq-card-description").innerHTML).toContain("3d6");

        choose(root, "XXX", 5);
        expect(root.querySelector(".fq-card-description").innerHTML).toContain("5d6");
        expect(root.querySelector(".fq-card-description").innerHTML).not.toContain("3d6");
    });

    test("Test 5 : le re-rendu ne touche pas la racine de la dialog, ni le panneau de ciblage, ni les bulles rondes", async () => {
        // Panneau de ciblage témoin : son contenu ne doit pas bouger (D-13, hors
        // périmètre) au changement de X/Y.
        const root = await openDialog(currentCards, card, {withX: true, withPanel: true});
        const holder = root.querySelector(".fq-card-description-box").parentElement;
        const childCountBefore = holder.children.length;
        const rootChildCountBefore = root.children.length;

        choose(root, "XXX", 3);

        expect(root.querySelector(".fq-play-targets-content").textContent).toBe("PANEL-SENTINEL");
        expect(holder.children.length).toBe(childCountBefore);
        expect(root.children.length).toBe(rootChildCountBefore);
    });

    test("Test 6 : une carte sans variable (aucune rangée XXX/YYY) ne provoque aucun re-rendu et aucune erreur", async () => {
        const cardNoVariable = makePlayableCard({
            id: "card-novar", _id: "card-novar", sort: 1,
            system: {
                fq: {
                    maxSameCard: 1, class: "neutral", level: 1, isInnate: false,
                    choices: [makeChoice({replayable: "", damage: "1d6", targetType: "Default"})]
                }
            }
        });
        currentCards = makeHand([cardNoVariable]);
        globalThis.game.cards = [currentCards, pile];

        const root = await openDialog(currentCards, cardNoVariable, {withX: false, withY: false});

        expect(root.querySelector(".fq-card-description").innerHTML).toContain("SENTINEL-INITIAL");
    });

    test("un fragment sans .fq-card-description ne provoque aucune exception au choix d'une pastille (garde défensive, comme renderPanel)", async () => {
        const root = await openDialog(currentCards, card, {withX: true, withDescription: false});

        expect(() => choose(root, "XXX", 3)).not.toThrow();
    });

    test("recliquer la pastille déjà choisie ne re-rend rien", async () => {
        const root = await openDialog(currentCards, card, {withX: true});
        choose(root, "XXX", 3);
        const span = root.querySelector(".fq-card-description");
        span.innerHTML = "SENTINEL-AGAIN";

        choose(root, "XXX", 3);

        expect(span.innerHTML).toBe("SENTINEL-AGAIN");
    });
});
