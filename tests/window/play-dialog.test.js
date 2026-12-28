import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import {makeCard, makeChoice, makeXyRowsHtml} from "../factories.js";
import DialogV2Double from "../doubles/dialog-v2.js";
import {HAND_TYPE, PILE_TYPE} from "../../src/domain/trading/trading-cards.js";

// L'id du personnage porteur de la main : `playDialog` prélève sur l'ACTEUR
// désigné par `system.fq.owner` de la main, jamais sur un personnage attitré.
const ACTOR_ID = "actor-1";

// ─── Mocks des feuilles Foundry (couplées à dnd5e / DOM, hors périmètre ici) ──
// Couture identique à 07-01/07-02 (tests/decks/play-harness.js REQUIRED_MOCKS) :
// vi.mock est hissé PAR FICHIER (limitation Vitest), donc redéclaré ici.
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

// PlayCard est mocké : seul le bouton discard de playDialog délègue à
// PlayCard.discardCard (espionné ici). Le bouton ok (playValidatedCard) est
// hors périmètre de ce plan (déjà couvert par play-validated-card.test.js).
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
const PlayCard = (await import("../../src/domain/engine/play-card.js")).default;
const UiSound = (await import("../../src/domain/interface/ui-sound.js")).default;
const FormError = (await import("../../src/core/error/form-error.model.js")).default;

// CONST.DOCUMENT_OWNERSHIP_LEVELS n'est pas fourni par tests/setup.js (zone 1,
// jamais réinitialisée entre les tests) : on l'étend une seule fois ici.
globalThis.CONST.DOCUMENT_OWNERSHIP_LEVELS = {NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3};

// Espion sur le renderTemplate réel fourni par tests/setup.js (zone 1) : on ne
// remplace pas son implémentation, on observe juste les appels/arguments.
const renderTemplateSpy = vi.spyOn(foundry.applications.handlebars, "renderTemplate");

// Ce que rend le gabarit du dialogue (`dialog-play.hbs`) : le balisage dont une
// suite a besoin, ou — tant qu'il vaut `null` — le rendu factice du harnais. Les
// autres gabarits (face de la carte, panneau de ciblage) gardent ce rendu factice.
let playContent = null;

/**
 * Construit un choix de carte jouable par `playDialog` : ajoute `replayable`
 * (absent des défauts de `makeChoice`, mais lu sans garde de nullité par
 * `RollService.hasAbilitiesBonus` lors de la construction des données du template).
 *
 * @param {object} [overrides] Surcharge de premier niveau (merge superficiel).
 * @returns {object} Un choix de carte jouable par `playDialog`.
 */
function makePlayableChoice(overrides = {}) {
    return makeChoice({replayable: "", ...overrides});
}

/**
 * Construit une carte jouable par `playDialog`, avec un `system.fq` complet
 * (un seul choix jouable par défaut). `choices` et `isInnate` sont transmis à
 * `system.fq` ; tout autre champ de premier niveau (id, _id, sort…) est
 * transmis tel quel à `makeCard`.
 *
 * @param {object}   [overrides]          Surcharge de premier niveau.
 * @param {object[]} [overrides.choices]  Les choix de la carte (un choix jouable par défaut).
 * @param {boolean}  [overrides.isInnate]   Si la carte est une carte innée (false par défaut).
 * @returns {object} Une carte simple, jouable par `playDialog`.
 */
function makePlayableCard({choices, isInnate = false, ...overrides} = {}) {
    return makeCard({
        system: {
            fq: {
                maxSameCard: 1,
                class: "neutral",
                level: 1,
                isInnate,
                choices: choices ?? [makePlayableChoice()]
            }
        },
        ...overrides
    });
}

/**
 * Construit une pile de défausse espionnable, filtrable par `playDialog`
 * (`system.fq.type === PILE_TYPE` et `testUserPermission` accordant LIMITED).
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
        system: {fq: {type: HAND_TYPE, owner: ACTOR_ID}},
        cards: new Set(cards),
        ...overrides
    };
}

/**
 * Construit un personnage minimal, suffisant pour la construction de
 * `charStats` par `playDialog` (aucun champ n'exige de faire évaluer un `Roll`).
 *
 * @param {object} [overrides] Surcharge de premier niveau (merge superficiel).
 * @returns {object} Un personnage simple.
 */
function makeCharacter(overrides = {}) {
    return {
        id: ACTOR_ID,
        isOwner: true,
        name: "Test Character",
        img: "character.png",
        system: {
            attributes: {hp: {value: 8, max: 10}},
            fq: {
                action: {value: 3, max: 5},
                mana: {value: 2, max: 4},
                zeal: {value: 1, max: 8},
            }
        },
        ...overrides
    };
}

describe("playDialog", () => {
    let card;
    let pile;
    let currentCards;

    beforeEach(() => {
        vi.clearAllMocks();

        card = makePlayableCard({id: "card-1", _id: "card-1", sort: 1});
        pile = makePile();
        currentCards = makeHand([card]);

        playContent = null;
        renderTemplateSpy.mockImplementation(async (template, data) => (
            playContent !== null && template.includes("dialog-play.hbs")
                ? playContent
                : `<div>${template} - ${JSON.stringify(data)}</div>`));
        globalThis.foundry.applications.api.DialogV2 = DialogV2Double;
        Hooks.off = vi.fn();
        globalThis.ui = {
            notifications: {
                warn: vi.fn(),
                error: vi.fn(),
                info: vi.fn()
            }
        };
        globalThis.game = {
            cards: [currentCards, pile],
            user: {
                character: makeCharacter(),
                isGM: false,
                targets: new Set()
            },
            i18n: {
                localize: (key) => key,
                format: (key, obj) => `${key} ${JSON.stringify(obj)}`
            },
            combat: null
        };
        globalThis.foundry.applications.ux = {
            FormDataExtended: vi.fn().mockImplementation(function () {
                this.object = {XXX: undefined, YYY: undefined};
            })
        };
    });

    afterEach(() => {
        DialogV2Double.reset();
        document.body.replaceChildren();
    });

    /** @returns {DialogV2Double} Le dernier dialogue ouvert. */
    const lastDialog = () => DialogV2Double.instances.at(-1);

    /**
     * @param {string} action L'action d'un bouton.
     * @returns {object|undefined} Ce bouton, tel que le dialogue l'a demandé à Foundry.
     */
    const configOf = action => lastDialog().options.buttons.find(button => button.action === action);

    /** @returns {string[]} Les actions des boutons du dernier dialogue, dans l'ordre. */
    const actions = () => lastDialog().options.buttons.map(button => button.action);

    /** @returns {Promise<void>} Laisse passer ce qu'un clic a mis en route. */
    const settle = () => new Promise(resolve => setTimeout(resolve, 0));

    /**
     * Ouvre le dialogue d'une carte : Foundry (sa doublure) le rend dans la page,
     * autour du balisage que rend le gabarit.
     *
     * @param {object} shownCard La carte à ouvrir.
     * @param {string} [content] Le balisage rendu par `dialog-play.hbs` : par
     *        défaut le bloc des champs, vide, et la croix du calque.
     * @returns {Promise<{dialog: DialogV2Double, root: HTMLElement, button: function(string): HTMLElement}>}
     *          Le dialogue, sa racine dans la page, et l'accès à un bouton par son action.
     */
    async function openDialog(shownCard, content = "<div class=\"cards-dialog\"></div>") {
        playContent = `${content}<button type="button" class="fq-play-close"></button>`;
        await window.FqCardEngineModule.playDialog(currentCards, shownCard);
        const dialog = lastDialog();
        const root = dialog.element;
        return {dialog, root, button: action => root.querySelector(`button[data-action="${action}"]`)};
    }

    /**
     * Appuie sur Entrée dans le dialogue.
     *
     * @param {HTMLElement} target L'élément du dialogue qui porte le focus.
     * @returns {void}
     */
    function pressEnter(target) {
        target.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}));
    }

    describe("cas nominal", () => {
        test("renderTemplate reçoit charStats/panel/cardContents/discards/hasVariables et le dialogue s'ouvre sur le bouton ok", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(renderTemplateSpy).toHaveBeenCalledWith(
                expect.stringContaining("dialog-play.hbs"),
                expect.objectContaining({
                    charStats: expect.any(Object),
                    panel: expect.any(Object),
                    cardContents: expect.any(Array),
                    discards: [pile],
                    hasVariables: false
                })
            );
            // Le bouton par défaut est celui que joue la touche Entrée. Aucun bouton
            // ne ferme le dialogue de lui-même : un jeu refusé le laisse ouvert.
            expect(lastDialog().options).toEqual(expect.objectContaining({
                window: {title: "FQCARDENGINE.PlayCard"},
                classes: ["fq-play-window"],
                buttons: [expect.objectContaining({action: "ok", default: true, class: "fq-play-button"})],
                form: {closeOnSubmit: false}
            }));
        });

        // Foundry nettoie un contenu remis en chaîne : la face de la carte, un
        // SVG, n'y survivrait pas.
        test("le gabarit est remis à Foundry comme un élément : la face de la carte reste entière", async () => {
            const {dialog, root} = await openDialog(card,
                "<div class=\"fq-play-dialog\"><svg class=\"fq-card-face\"></svg><div class=\"cards-dialog\"></div></div>");

            expect(dialog.options.content).toBeInstanceOf(HTMLElement);
            expect(root.querySelector(".fq-play-dialog svg.fq-card-face")).not.toBeNull();
        });

        test("les classes du module sont demandées à Foundry dès la création : le style est en place à la première image", async () => {
            globalThis.game.user.isGM = true;
            const {dialog} = await openDialog(card);

            expect(dialog.options.classes).toEqual(["fq-play-window"]);
            expect(dialog.options.buttons.map(button => button.class)).toEqual(["fq-play-button", "fq-play-button"]);
        });

        test("au rendu, la fenêtre, ses boutons et leur bloc portent les classes du module", async () => {
            globalThis.game.user.isGM = true;
            const {root, button} = await openDialog(card);

            expect(root.classList.contains("fq-play-window")).toBe(true);
            expect(button("ok").parentElement.classList.contains("fq-play-buttons")).toBe(true);
            expect(button("discard").parentElement).toBe(button("ok").parentElement);
            expect([button("ok"), button("discard")].every(b => b.classList.contains("fq-play-button"))).toBe(true);
            // Le contenu d'un bouton est dessiné par le module : une icône, puis le libellé.
            expect(button("ok").innerHTML).toBe("<i class=\"fas fa-bolt\"></i> FQCARDENGINE.PlayCard");
            expect(button("discard").innerHTML).toBe("<i class=\"fas fa-trash\"></i> FQCARDENGINE.DiscardCard");
        });

        test("à l'ouverture, le bouton par défaut porte le focus : Entrée joue la carte", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {dialog, button} = await openDialog(card);

            expect(document.activeElement).toBe(button("ok"));
            pressEnter(document.activeElement);

            expect(playValidatedCard).toHaveBeenCalledTimes(1);
            await vi.waitFor(() => expect(dialog.closed).toBe(true));
            playValidatedCard.mockRestore();
        });

        test("Entrée joue la carte une seule fois, où que soit le focus dans le dialogue", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {dialog, root} = await openDialog(card);
            const cross = root.querySelector(".fq-play-close");
            cross.focus();

            pressEnter(cross);
            await settle();

            // La croix n'est pas activée à la place du bouton par défaut, et
            // Foundry ne soumet rien de son côté.
            expect(playValidatedCard).toHaveBeenCalledTimes(1);
            expect(dialog.submitted).toEqual([]);
            playValidatedCard.mockRestore();
        });

        test("Entrée est prise par le dialogue : ni le navigateur ni le cadre de Foundry ne la reçoivent", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {dialog, root} = await openDialog(card);
            const key = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true});

            root.querySelector(".fq-play-close").dispatchEvent(key);
            await settle();

            // Le navigateur n'active pas l'élément focalisé ; la touche ne remonte ni
            // au cadre ni, plus haut, aux raccourcis clavier.
            expect(key.defaultPrevented).toBe(true);
            expect(dialog.keys).toEqual([]);
            playValidatedCard.mockRestore();
        });

        test("une autre touche ne joue pas la carte et reste au cadre de Foundry", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {dialog, root} = await openDialog(card);
            const key = new KeyboardEvent("keydown", {key: "a", bubbles: true, cancelable: true});

            root.querySelector(".fq-play-close").dispatchEvent(key);
            await settle();

            expect(playValidatedCard).not.toHaveBeenCalled();
            expect(key.defaultPrevented).toBe(false);
            expect(dialog.keys).toEqual(["a"]);
            playValidatedCard.mockRestore();
        });

        test("dans une zone de texte, Entrée reste un saut de ligne : la carte n'est pas jouée", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {root} = await openDialog(card, "<div class=\"cards-dialog\"><textarea></textarea></div>");
            const key = new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true});

            root.querySelector("textarea").dispatchEvent(key);
            await settle();

            expect(playValidatedCard).not.toHaveBeenCalled();
            expect(key.defaultPrevented).toBe(false);
            playValidatedCard.mockRestore();
        });

        // La défausse à la main est un outil d'arbitrage : le joueur ne sort une
        // carte de sa main qu'en la jouant, ou en la payant comme coût d'une autre.
        test("joueur : aucun bouton de défausse, pas même pour une carte innée", async () => {
            const innateCard = makePlayableCard({id: "innate-1", _id: "innate-1", sort: 1, isInnate: true});
            currentCards = makeHand([innateCard]);
            globalThis.game.cards = [currentCards, pile];

            await window.FqCardEngineModule.playDialog(currentCards, innateCard);

            expect(actions()).toEqual(["ok"]);
        });

        test("MJ : le bouton de défausse est proposé, y compris sur une carte innée", async () => {
            globalThis.game.user.isGM = true;
            const innateCard = makePlayableCard({id: "innate-1", _id: "innate-1", sort: 1, isInnate: true});
            currentCards = makeHand([innateCard]);
            globalThis.game.cards = [currentCards, pile];

            await window.FqCardEngineModule.playDialog(currentCards, innateCard);

            expect(actions()).toEqual(["ok", "discard"]);
        });

        test("MJ : une carte éphémère reste indéfaussable (la jouer est sa seule sortie)", async () => {
            globalThis.game.user.isGM = true;
            const ephemeralCard = makePlayableCard({
                id: "eph-1", _id: "eph-1", sort: 1,
                choices: [makePlayableChoice({replayable: "ephemere"})]
            });
            currentCards = makeHand([ephemeralCard]);
            globalThis.game.cards = [currentCards, pile];

            await window.FqCardEngineModule.playDialog(currentCards, ephemeralCard);

            expect(actions()).toEqual(["ok"]);
        });

        test("hasVariables est vrai quand un choix contient XXX sans xvalue", async () => {
            const cardWithVariable = makePlayableCard({
                id: "card-x", _id: "card-x", sort: 1,
                choices: [makePlayableChoice({damage: "XXXd6"})]
            });
            currentCards = makeHand([cardWithVariable]);
            globalThis.game.cards = [currentCards, pile];

            await window.FqCardEngineModule.playDialog(currentCards, cardWithVariable);

            expect(renderTemplateSpy).toHaveBeenCalledWith(
                expect.stringContaining("dialog-play.hbs"),
                expect.objectContaining({hasVariables: true, hasXVariable: true, hasYVariable: false})
            );
        });

        test("hasVariables est faux quand aucun choix ne contient XXX/YYY", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(renderTemplateSpy).toHaveBeenCalledWith(
                expect.stringContaining("dialog-play.hbs"),
                expect.objectContaining({hasVariables: false, hasXVariable: false, hasYVariable: false})
            );
        });

        test("filtre les piles de défausse : exclut la main courante, les non-piles et les piles sans permission", async () => {
            const pileNoPermission = makePile({id: "pile-no-perm", testUserPermission: vi.fn(() => false)});
            const deckNotPile = {id: "deck-1", system: {fq: {type: "DECK"}}, testUserPermission: vi.fn(() => true)};
            // La main courante porte (artificiellement) le type PILE pour vérifier
            // que le filtre l'exclut bien via `c !== currentCards`, pas seulement
            // via son type réel (HAND).
            currentCards = makeHand([card], {
                system: {fq: {type: PILE_TYPE, owner: ACTOR_ID}},
                testUserPermission: vi.fn(() => true)
            });
            globalThis.game.cards = [currentCards, pile, pileNoPermission, deckNotPile];

            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(renderTemplateSpy).toHaveBeenCalledWith(
                expect.stringContaining("dialog-play.hbs"),
                expect.objectContaining({discards: [pile]})
            );
        });
    });

    describe("branches dégradées", () => {
        test("aucune pile de défausse disponible : avertit et n'ouvre pas le dialogue", async () => {
            globalThis.game.cards = [currentCards];

            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningPileMissingForPlayer", {localize: true});
            expect(DialogV2Double.instances).toHaveLength(0);
        });

        test("permission insuffisante sur la main : avertit et n'ouvre pas le dialogue", async () => {
            currentCards.permission = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;

            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoPermission");
            expect(DialogV2Double.instances).toHaveLength(0);
        });

        test("carte non implémentée (aucun choix) : avertit et n'ouvre pas le dialogue", async () => {
            const emptyCard = makePlayableCard({id: "empty-1", _id: "empty-1", sort: 1, choices: []});
            currentCards = makeHand([emptyCard]);
            globalThis.game.cards = [currentCards, pile];

            await window.FqCardEngineModule.playDialog(currentCards, emptyCard);

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningMsgCardNotImplemented");
            expect(DialogV2Double.instances).toHaveLength(0);
        });

        test("aucun personnage possédé : avertit et n'ouvre pas le dialogue", async () => {
            globalThis.game.user.character = null;

            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoOwnedCharacter");
            expect(DialogV2Double.instances).toHaveLength(0);
        });
    });

    describe("navigation (prev/next)", () => {
        // Les flèches de navigation, telles que le gabarit les rend.
        const NAV = "<div class=\"cards-dialog\"></div>"
            + "<button type=\"button\" class=\"fq-play-nav--prev\"></button>"
            + "<button type=\"button\" class=\"fq-play-nav--next\"></button>";
        let card2;

        beforeEach(() => {
            card2 = makePlayableCard({id: "card-2", _id: "card-2", sort: 2});
            currentCards = makeHand([card, card2]);
            globalThis.game.cards = [currentCards, pile];
        });

        test("désactive le bouton précédent au premier index de la main", async () => {
            const {root} = await openDialog(card, NAV);

            expect(root.querySelector(".fq-play-nav--prev").disabled).toBe(true);
            expect(root.querySelector(".fq-play-nav--next").disabled).toBe(false);
        });

        test("désactive le bouton suivant au dernier index de la main", async () => {
            const {root} = await openDialog(card2, NAV);

            expect(root.querySelector(".fq-play-nav--next").disabled).toBe(true);
            expect(root.querySelector(".fq-play-nav--prev").disabled).toBe(false);
        });

        test("un clic de navigation valide ferme le dialogue courant et ouvre la carte voisine", async () => {
            const {dialog, root} = await openDialog(card, NAV);

            root.querySelector(".fq-play-nav--next").click();

            await vi.waitFor(() => expect(DialogV2Double.instances).toHaveLength(2));
            expect(dialog.closed).toBe(true);
            expect(lastDialog().closed).toBe(false);
            // Une flèche n'est pas un bouton du dialogue : Foundry ne soumet rien.
            expect(dialog.submitted).toEqual([]);
        });
    });

    describe("instance unique (fermeture du dialogue précédent)", () => {
        let card2;

        beforeEach(() => {
            card2 = makePlayableCard({id: "card-2", _id: "card-2", sort: 2});
            currentCards = makeHand([card, card2]);
            globalThis.game.cards = [currentCards, pile];
        });

        test("ouvrir un second dialogue ferme le premier", async () => {
            const {dialog: first} = await openDialog(card);

            // 2nd dialogue (autre carte) : doit fermer le premier avant de s'ouvrir.
            const {dialog: second} = await openDialog(card2);

            expect(first.closed).toBe(true);
            expect(second.closed).toBe(false);
        });

        test("un dialogue fermé n'est plus refermé à l'ouverture du suivant", async () => {
            const {dialog: first, root} = await openDialog(card);
            root.querySelector(".fq-play-close").click();
            await vi.waitFor(() => expect(first.closed).toBe(true));

            await openDialog(card2);

            expect(first.closeCalls).toHaveLength(1);
        });
    });

    describe("fermeture", () => {
        test("la croix du calque ferme le dialogue, sans animation", async () => {
            const {dialog, root} = await openDialog(card);

            root.querySelector(".fq-play-close").click();

            await vi.waitFor(() => expect(dialog.closed).toBe(true));
            // La fenêtre n'a pas de boîte à l'écran : Foundry attendrait la fin
            // d'une animation qui ne joue pas avant de retirer le calque.
            expect(dialog.closeCalls).toEqual([{animate: false}]);
        });

        test("la touche Échap ferme le dialogue, sans animation", async () => {
            const {dialog, button} = await openDialog(card);

            button("ok").dispatchEvent(new KeyboardEvent("keydown", {key: "Escape", bubbles: true}));

            await vi.waitFor(() => expect(dialog.closed).toBe(true));
            expect(dialog.closeCalls).toEqual([{animate: false}]);
        });

        test("à la fermeture, le mode ciblage est défait : l'écoute des cibles est retirée", async () => {
            Hooks.on.mockReturnValue(42);
            const {dialog, root} = await openDialog(card);
            expect(Hooks.on).toHaveBeenCalledWith("targetToken", expect.any(Function));

            root.querySelector(".fq-play-close").click();
            await vi.waitFor(() => expect(dialog.closed).toBe(true));

            expect(Hooks.off).toHaveBeenCalledExactlyOnceWith("targetToken", 42);
        });
    });

    describe("bouton de défausse (MJ)", () => {
        test("délègue à PlayCard.discardCard avec (to, fd, cardContent, card, currentCards), puis ferme le dialogue", async () => {
            globalThis.game.user.isGM = true;
            const {dialog, button} = await openDialog(card);

            button("discard").click();

            expect(PlayCard.discardCard).toHaveBeenCalledWith(
                pile,
                {XXX: undefined, YYY: undefined},
                expect.any(Object),
                card,
                currentCards
            );
            await vi.waitFor(() => expect(dialog.closed).toBe(true));
        });
    });

    describe("préparation d'une carte réactive", () => {
        // Le porteur de la main : c'est son tour qui arme une carte réactive.
        const MY_ACTOR_ID = ACTOR_ID;

        /**
         * Place le combat sur le tour du personnage de l'utilisateur — le seul
         * moment où une carte réactive s'arme au lieu de se jouer.
         *
         * @param {string} [combatantId=MY_ACTOR_ID] - L'acteur dont c'est le tour.
         *
         * @returns {void}
         */
        function setTurn(combatantId = MY_ACTOR_ID) {
            globalThis.game.user.character.id = MY_ACTOR_ID;
            globalThis.game.combat = {combatant: {actor: {id: combatantId}}};
        }

        /**
         * Construit une carte au choix unique réactif.
         *
         * @param {object} [overrides] - Surcharge de la carte (flags, id…).
         *
         * @returns {object} La carte réactive.
         */
        function makeReactiveCard(overrides = {}) {
            return makePlayableCard({
                id: "reactive-1", _id: "reactive-1", sort: 1,
                choices: [makePlayableChoice({reactive: true})],
                ...overrides
            });
        }

        test("à son tour, le bouton principal propose de préparer la carte", async () => {
            const reactiveCard = makeReactiveCard();
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn();

            await window.FqCardEngineModule.playDialog(currentCards, reactiveCard);

            expect(configOf("ok").label).toBe("FQCARDENGINE.PrepareCard");
        });

        test("hors de son tour, la même carte se joue normalement", async () => {
            const reactiveCard = makeReactiveCard();
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn("someone-else");

            await window.FqCardEngineModule.playDialog(currentCards, reactiveCard);

            expect(configOf("ok").label).toBe("FQCARDENGINE.PlayCard");
        });

        test("à son tour, une carte non réactive se joue normalement", async () => {
            setTurn();

            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(configOf("ok").label).toBe("FQCARDENGINE.PlayCard");
        });

        describe("carte déjà armée", () => {
            const ARMED_CLASS = "fq-play-armed";

            /**
             * Construit une carte réactive armée, dont `unsetFlag` lève réellement
             * la préparation comme le ferait Foundry.
             *
             * @param {object} [fd]        L'instantané du formulaire de la préparation.
             * @param {object} [overrides] Surcharge de la carte (choix, face…).
             * @returns {object} La carte armée.
             */
            function makeArmedCard(fd = {}, overrides = {}) {
                const armedCard = makeReactiveCard({
                    flags: {"fq-card-engine": {prepared: {fd, toId: "pile-1"}}},
                    ...overrides
                });
                armedCard.unsetFlag = vi.fn(async () => {
                    delete armedCard.flags["fq-card-engine"].prepared;
                });
                return armedCard;
            }

            /**
             * Ouvre le dialogue d'une carte : le gabarit rend le bloc des champs
             * et le panneau de ciblage, Foundry monte la fenêtre et ses boutons.
             *
             * @param {object}   shownCard            La carte à ouvrir.
             * @param {object}   [options]            Les options du rendu.
             * @param {string[]} [options.variables]  Les variables X/Y qui ont une rangée de pastilles.
             * @param {string}   [options.selected]   Le nom du choix que porte le champ caché.
             * @returns {Promise<{dialog: DialogV2Double, root: HTMLElement, button: function(string): HTMLElement}>}
             *          Le dialogue rendu.
             */
            async function openArmedDialog(shownCard, {variables = [], selected} = {}) {
                currentCards = makeHand([shownCard]);
                globalThis.game.cards = [currentCards, pile];
                return openDialog(shownCard, "<div class=\"cards-dialog\">"
                    + (selected ? `<input type="hidden" name="nameContent" value="${selected}">` : "")
                    + `${makeXyRowsHtml(variables)}</div>`
                    + "<div class=\"fq-play-targets\"><div class=\"fq-play-prepared-targets\"></div></div>");
            }

            /**
             * Clique « Annuler la préparation » et attend que le dialogue ait levé
             * la préparation.
             *
             * @param {HTMLElement} root La racine du dialogue rendu.
             * @returns {Promise<void>}
             */
            async function cancelPreparation(root) {
                root.querySelector("button[data-action=\"unprepare\"]").click();
                await vi.waitFor(() => expect(root.classList.contains(ARMED_CLASS)).toBe(false));
            }

            let rollSpy;

            beforeEach(async () => {
                const RollService = (await import("../../src/domain/engine/roll/roll-service.js")).default;
                // Le Roll du harnais vaut toujours 10 : pour de vraies bornes de X,
                // une formule purement numérique est évaluée comme un nombre.
                rollSpy = vi.spyOn(RollService, "rollResultSync").mockImplementation((formula) => {
                    const value = Number(formula);
                    return Number.isFinite(value) ? value : 10;
                });
            });

            afterEach(() => {
                rollSpy.mockRestore();
            });

            test("« Annuler la préparation » rejoint les boutons de jeu, que la fenêtre masque", async () => {
                setTurn("someone-else");

                const {root} = await openArmedDialog(makeArmedCard());

                expect(actions()).toEqual(["ok", "unprepare"]);
                expect(configOf("unprepare").label).toBe("FQCARDENGINE.CancelPreparedCard");
                // La touche Entrée joue le bouton par défaut : il doit exister.
                expect(configOf("ok").default).toBe(true);
                // La classe qui masque les boutons de jeu (dialog-play.css).
                expect(root.classList.contains(ARMED_CLASS)).toBe(true);
            });

            test("la préparation annulée, le bouton de jeu porte le focus : Entrée joue la carte", async () => {
                setTurn("someone-else");
                const {root, button} = await openArmedDialog(makeArmedCard());
                button("unprepare").focus();

                await cancelPreparation(root);

                // Le bouton cliqué a quitté la page : le focus ne reste pas dans le vide.
                await vi.waitFor(() => expect(document.activeElement).toBe(button("ok")));
            });

            test("tant qu'elle est armée, la touche Entrée ne la joue pas", async () => {
                setTurn("someone-else");
                const {dialog, button} = await openArmedDialog(makeArmedCard());

                pressEnter(button("unprepare"));
                await settle();

                // Le refus est dit au joueur, et la fenêtre reste ouverte.
                expect(ui.notifications.error).toHaveBeenCalledExactlyOnceWith("FQCARDENGINE.DialogPlayFormErrorPrepared");
                expect(dialog.closeCalls).toEqual([]);
                expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
            });

            test("à son propre tour, la touche Entrée ne l'arme pas une seconde fois", async () => {
                const armedCard = makeArmedCard();
                armedCard.setFlag = vi.fn().mockResolvedValue(null);
                setTurn();
                const {button} = await openArmedDialog(armedCard);

                pressEnter(button("unprepare"));
                await settle();

                expect(ui.notifications.error).toHaveBeenCalledExactlyOnceWith("FQCARDENGINE.DialogPlayFormErrorPrepared");
                expect(armedCard.setFlag).not.toHaveBeenCalled();
            });

            test("annuler la préparation ne ferme pas la fenêtre", async () => {
                const armedCard = makeArmedCard();
                setTurn("someone-else");
                const {dialog, root} = await openArmedDialog(armedCard);

                await cancelPreparation(root);
                await settle();

                // Le bouton de Foundry fermerait le dialogue : le clic ne lui parvient pas.
                expect(dialog.submitted).toEqual([]);
                expect(dialog.closeCalls).toEqual([]);
                expect(armedCard.unsetFlag).toHaveBeenCalledExactlyOnceWith("fq-card-engine", "prepared");
                expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
            });

            test("la préparation annulée, la fenêtre retrouve ses boutons de jeu et la carte se joue", async () => {
                const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
                setTurn("someone-else");
                const {dialog, root, button} = await openArmedDialog(makeArmedCard());

                await cancelPreparation(root);

                expect(button("unprepare")).toBeNull();
                expect(button("ok")).not.toBeNull();
                // Comme à l'ouverture d'une carte ordinaire, Entrée joue : le bouton par défaut a le focus.
                expect(document.activeElement).toBe(button("ok"));
                pressEnter(document.activeElement);
                expect(playValidatedCard).toHaveBeenCalledTimes(1);
                await vi.waitFor(() => expect(dialog.closed).toBe(true));
                playValidatedCard.mockRestore();
            });

            test("à son propre tour, la préparation annulée, la carte peut être armée autrement", async () => {
                const armedCard = makeArmedCard();
                armedCard.setFlag = vi.fn().mockResolvedValue(null);
                setTurn();
                const {root, button} = await openArmedDialog(armedCard);

                await cancelPreparation(root);
                button("ok").click();

                await vi.waitFor(() => expect(armedCard.setFlag)
                    .toHaveBeenCalledWith("fq-card-engine", "prepared", expect.any(Object)));
            });

            test("deux clics coup sur coup n'annulent la préparation qu'une fois", async () => {
                const armedCard = makeArmedCard();
                setTurn("someone-else");
                const {root} = await openArmedDialog(armedCard);
                const unprepare = root.querySelector("button[data-action=\"unprepare\"]");

                unprepare.click();
                unprepare.click();
                await vi.waitFor(() => expect(root.classList.contains(ARMED_CLASS)).toBe(false));

                expect(armedCard.unsetFlag).toHaveBeenCalledTimes(1);
            });

            test("si l'annulation échoue, la carte reste armée et la fenêtre ne propose toujours pas de la jouer", async () => {
                const armedCard = makeArmedCard();
                armedCard.unsetFlag = vi.fn().mockRejectedValue(new Error("refusé"));
                const logged = vi.spyOn(console, "error").mockImplementation(() => {});
                setTurn("someone-else");
                const {dialog, root, button} = await openArmedDialog(armedCard);

                button("unprepare").click();
                await vi.waitFor(() => expect(logged).toHaveBeenCalled());

                expect(root.classList.contains(ARMED_CLASS)).toBe(true);
                expect(button("unprepare")).not.toBeNull();
                pressEnter(button("unprepare"));
                expect(ui.notifications.error).toHaveBeenCalledExactlyOnceWith("FQCARDENGINE.DialogPlayFormErrorPrepared");
                expect(dialog.closeCalls).toEqual([]);
                logged.mockRestore();
            });

            test("les valeurs X préparées sont affichées sans pastilles ; l'annulation ramène les pastilles sur la valeur préparée", async () => {
                const armedCard = makeArmedCard({XXX: 3}, {
                    face: 0, faces: [{text: "{0_damage}", img: "face.png"}],
                    choices: [makePlayableChoice({reactive: true, damage: "XXXd6", xmin: "1", xmax: "4"})]
                });
                setTurn("someone-else");
                const {root} = await openArmedDialog(armedCard, {variables: ["XXX"]});
                root.insertAdjacentHTML("beforeend",
                    "<div class=\"fq-card-description-box\"><span class=\"fq-card-description\"></span></div>");

                expect(root.querySelectorAll(".fq-play-xy-pill")).toHaveLength(0);
                expect(root.querySelector(".fq-play-xy-current").textContent).toBe("3");

                await cancelPreparation(root);

                const pills = [...root.querySelectorAll(".fq-play-xy-pill")];
                expect(pills.map(pill => pill.textContent)).toEqual(["1", "2", "3", "4"]);
                expect(root.querySelector(".fq-play-xy-pill--selected").textContent).toBe("3");
                expect(root.querySelector(".fq-play-xy-current").textContent).toBe("3");
                // La valeur préparée tient toujours : le bouton de jeu n'attend rien.
                expect(root.querySelector("button[data-action=\"ok\"]").classList.contains("fq-play-btn--waiting")).toBe(false);
                // Le texte de la carte se lit avec cette valeur.
                expect(root.querySelector(".fq-card-description").innerHTML).toContain("3d6");
            });

            test("carte à plusieurs choix : le dialogue montre le choix préparé, puis rend ses boutons de choix", async () => {
                const armedCard = makeArmedCard({nameContent: "FQCARDCHOICE.Second", XXX: 2}, {
                    choices: [
                        makePlayableChoice({name: "FQCARDCHOICE.First", damage: "XXXd6", xmin: "1", xmax: "4"}),
                        makePlayableChoice({name: "FQCARDCHOICE.Second", reactive: true, damage: "XXXd8", xmin: "1", xmax: "6"})
                    ]
                });
                setTurn("someone-else");
                // Le formulaire du harnais ne lit rien par défaut : ici, le choix que porte le champ caché.
                globalThis.foundry.applications.ux.FormDataExtended = vi.fn().mockImplementation(function (form) {
                    this.object = {nameContent: form?.querySelector("input[name=\"nameContent\"]")?.value};
                });

                const {root} = await openArmedDialog(armedCard,
                    {variables: ["XXX"], selected: "FQCARDCHOICE.Second"});

                expect(actions()).toEqual(["choice0", "choice1", "unprepare"]);
                expect(renderTemplateSpy).toHaveBeenCalledWith(
                    expect.stringContaining("dialog-play.hbs"),
                    // La bulle « réactif » est celle du second choix, pas du premier.
                    expect.objectContaining({selectedChoiceName: "FQCARDCHOICE.Second", reactive: true})
                );
                // La pile des choix est montée, mais masquée tant que la carte est armée.
                expect(root.classList.contains(ARMED_CLASS)).toBe(true);
                expect(root.querySelectorAll(".fq-play-xy-pill")).toHaveLength(0);
                expect(root.querySelector(".fq-play-xy-current").textContent).toBe("2");

                await cancelPreparation(root);

                // Le choix préparé reste entouré, ses pastilles sont celles de SES bornes.
                expect(root.querySelector("button[data-action=\"choice1\"]").classList.contains("fq-play-choice--selected")).toBe(true);
                expect(root.querySelectorAll(".fq-play-xy-pill")).toHaveLength(6);
                expect(root.querySelector(".fq-play-xy-pill--selected").textContent).toBe("2");
            });

            test("MJ : la défausse à la main reste proposée", async () => {
                globalThis.game.user.isGM = true;
                setTurn("someone-else");

                await openArmedDialog(makeArmedCard());

                expect(actions()).toEqual(["ok", "unprepare", "discard"]);
            });

            test("le panneau de ciblage cède la place à la phrase des cibles préparées, et revient à l'annulation", async () => {
                setTurn("someone-else");
                const {root} = await openArmedDialog(makeArmedCard());
                const panel = root.querySelector(".fq-play-targets");

                expect(panel.classList.contains("fq-play-targets--prepared")).toBe(true);
                expect(root.querySelector(".fq-play-prepared-targets").textContent).toMatch(/^FQCARDENGINE\.PreparedTargets/);

                await cancelPreparation(root);

                expect(panel.classList.contains("fq-play-targets--prepared")).toBe(false);
                expect(root.querySelector(".fq-play-prepared-targets").textContent).toBe("");
            });

            test("une carte réactive non armée n'a ni bouton d'annulation ni boutons masqués", async () => {
                setTurn("someone-else");

                const {root} = await openArmedDialog(makeReactiveCard());

                expect(actions()).toEqual(["ok"]);
                expect(root.classList.contains(ARMED_CLASS)).toBe(false);
            });
        });

        test("le bouton de préparation arme la carte au lieu de la jouer", async () => {
            const reactiveCard = makeReactiveCard();
            reactiveCard.setFlag = vi.fn().mockResolvedValue(null);
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn();

            const {dialog, button} = await openDialog(reactiveCard);
            button("ok").click();

            await vi.waitFor(() => expect(reactiveCard.setFlag).toHaveBeenCalledWith(
                "fq-card-engine", "prepared",
                expect.objectContaining({fd: expect.any(Object), toId: pile.id})
            ));
            expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
            // La carte armée, la fenêtre se ferme.
            await vi.waitFor(() => expect(dialog.closed).toBe(true));
        });

        test("la carte qu'on arme se fait entendre, une fois", async () => {
            const sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
            const reactiveCard = makeReactiveCard();
            reactiveCard.setFlag = vi.fn().mockResolvedValue(null);
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn();

            const {button} = await openDialog(reactiveCard);
            button("ok").click();
            await vi.waitFor(() => expect(reactiveCard.setFlag).toHaveBeenCalled());
            await settle();

            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.PREPARE);
            sound.mockRestore();
        });
    });

    describe("un jeu refusé s'entend", () => {
        let sound;

        beforeEach(() => {
            sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
        });

        afterEach(() => {
            sound.mockRestore();
        });

        test("une garde qui refuse le jeu fait entendre le refus, dit pourquoi, et laisse la fenêtre ouverte", async () => {
            const refusal = new FormError("cible hors de portée");
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard")
                .mockImplementation(() => {
                    throw refusal;
                });
            const {dialog, button} = await openDialog(card);

            button("ok").click();
            await settle();

            // Le message du refus est affiché au joueur : il ne doit pas être avalé.
            expect(ui.notifications.error).toHaveBeenCalledExactlyOnceWith("cible hors de portée");
            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.REFUSE);
            expect(dialog.submitted).toEqual(["ok"]);
            expect(dialog.closeCalls).toEqual([]);
            playValidatedCard.mockRestore();
        });

        test("le refus passé, la même fenêtre rejoue la carte", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard")
                .mockImplementationOnce(() => {
                    throw new FormError("cible hors de portée");
                })
                .mockReturnValue(null);
            const {dialog, button} = await openDialog(card);

            button("ok").click();
            await settle();
            button("ok").click();

            await vi.waitFor(() => expect(dialog.closed).toBe(true));
            expect(playValidatedCard).toHaveBeenCalledTimes(2);
            playValidatedCard.mockRestore();
        });

        test("une panne qui n'est pas un refus est dite et journalisée, sans le son du refus, fenêtre ouverte", async () => {
            const failure = new Error("panne");
            const logged = vi.spyOn(console, "error").mockImplementation(() => {});
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard")
                .mockImplementation(() => {
                    throw failure;
                });
            const {dialog, button} = await openDialog(card);

            button("ok").click();
            await settle();

            expect(ui.notifications.error).toHaveBeenCalledExactlyOnceWith("panne");
            expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("fq-card-engine"), failure);
            expect(sound).not.toHaveBeenCalled();
            expect(dialog.closeCalls).toEqual([]);
            playValidatedCard.mockRestore();
            logged.mockRestore();
        });

        test("un jeu accepté ne fait entendre aucun refus, et ferme la fenêtre", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {dialog, button} = await openDialog(card);

            button("ok").click();

            await vi.waitFor(() => expect(dialog.closed).toBe(true));
            expect(playValidatedCard).toHaveBeenCalledTimes(1);
            expect(sound).not.toHaveBeenCalled();
            expect(ui.notifications.error).not.toHaveBeenCalled();
            playValidatedCard.mockRestore();
        });
    });

    describe("carte à plusieurs choix", () => {
        const FIRE = "FQCARDCHOICE.Fire";
        const FROST = "FQCARDCHOICE.Frost";
        let choiceCard;

        beforeEach(() => {
            choiceCard = makePlayableCard({
                id: "choice-1", _id: "choice-1", sort: 1,
                face: 0, faces: [{text: "", img: "face.png"}],
                choices: [
                    makePlayableChoice({name: FIRE, action: "1"}),
                    // Le harnais chiffre toutes les bulles à la même valeur (Roll simulé) :
                    // la bulle « réactif », recopiée telle quelle, distingue les deux choix.
                    makePlayableChoice({name: FROST, action: "2", reactive: true})
                ]
            });
            currentCards = makeHand([choiceCard]);
            globalThis.game.cards = [currentCards, pile];
            globalThis.game.i18n.localize = (key) => ({[FIRE]: "Feu", [FROST]: "Givre"})[key] ?? key;
            // Comme le vrai formulaire : le choix sélectionné se lit dans son champ caché.
            globalThis.foundry.applications.ux.FormDataExtended = vi.fn().mockImplementation(function (form) {
                this.object = {
                    XXX: undefined, YYY: undefined,
                    nameContent: form?.querySelector("input[name=\"nameContent\"]")?.value
                };
            });
        });

        /**
         * Ouvre le dialogue de la carte à deux choix : le gabarit rend la face
         * de la carte et le champ caché du choix, Foundry un bouton par choix.
         *
         * @returns {Promise<{dialog: DialogV2Double, root: HTMLElement, choices: HTMLElement[]}>}
         *          Le dialogue rendu, et ses boutons de choix dans l'ordre.
         */
        async function openChoiceDialog() {
            const opened = await openDialog(choiceCard, `<div class="fq-play-card-img"><svg></svg></div>
                <div class="cards-dialog"><input type="hidden" name="nameContent" value="${FIRE}"/></div>`);
            return {...opened, choices: [opened.button("choice0"), opened.button("choice1")]};
        }

        test("à l'ouverture, le premier choix porte le focus, une fois les boutons rangés dans leur pile", async () => {
            const {choices} = await openChoiceDialog();

            // Ranger un bouton dans la pile le déplace dans la page : il y perd le
            // focus que Foundry lui avait donné au rendu.
            expect(choices[0].closest(".fq-play-choices")).not.toBeNull();
            expect(document.activeElement).toBe(choices[0]);
        });

        test("le nom d'un choix est affiché tel quel : jamais lu comme du HTML", async () => {
            const name = "Feu & <b>Glace</b>";
            globalThis.game.i18n.localize = key => ({[FIRE]: name, [FROST]: "Givre"})[key] ?? key;

            const {choices} = await openChoiceDialog();

            // Foundry reçoit un libellé échappé ; le bouton montre le nom en clair.
            expect(configOf("choice0").label).toBe("Feu &amp; &lt;b&gt;Glace&lt;/b&gt;");
            expect(choices[0].textContent).toBe(` ${name}`);
            expect(choices[0].querySelector("b")).toBeNull();
        });

        test("un bouton par choix remplace le bouton « Jouer », au nom traduit du choix", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, choiceCard);

            expect(actions()).toEqual(["choice0", "choice1"]);
            expect(configOf("choice0").label).toBe("Feu");
            expect(configOf("choice1").label).toBe("Givre");
            // Le bouton par défaut, celui de la touche Entrée : le premier, et lui seul.
            expect([configOf("choice0").default, configOf("choice1").default]).toEqual([true, false]);
            expect(renderTemplateSpy).toHaveBeenCalledWith(
                expect.stringContaining("dialog-play.hbs"),
                expect.objectContaining({severalChoices: true, selectedChoiceName: FIRE})
            );
        });

        test("le nom d'un choix est échappé avant d'être remis à Foundry, et se lit tel quel sur le bouton", async () => {
            globalThis.game.i18n.localize = (key) => (key === FIRE ? "1 mana -> <b>4</b>" : key);

            const {choices} = await openChoiceDialog();

            expect(configOf("choice0").label).toBe("1 mana -&gt; &lt;b&gt;4&lt;/b&gt;");
            // Le module dessine lui-même le libellé, comme du texte.
            expect(choices[0].textContent.trim()).toBe("1 mana -> <b>4</b>");
            expect(choices[0].querySelector("b")).toBeNull();
        });

        test("une carte à un seul choix garde son bouton « Jouer » et aucun bouton de choix", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(actions()).toEqual(["ok"]);
            expect(renderTemplateSpy).toHaveBeenCalledWith(
                expect.stringContaining("dialog-play.hbs"),
                expect.objectContaining({severalChoices: false})
            );
        });

        test("au rendu, le premier choix est entouré et lui seul annonce l'action", async () => {
            const {choices: [first, second]} = await openChoiceDialog();

            expect(first.classList.contains("fq-play-choice--selected")).toBe(true);
            expect(second.classList.contains("fq-play-choice--selected")).toBe(false);
            expect(first.title).toBe("FQCARDENGINE.PlayCard");
            expect(second.hasAttribute("title")).toBe(false);
            expect(first.textContent).toContain("Feu");
            expect(second.textContent).toContain("Givre");
        });

        test("cliquer un autre choix l'entoure et redessine la carte pour ce choix, sans la jouer", async () => {
            const {dialog, root, choices: [first, second]} = await openChoiceDialog();

            second.click();
            await settle();

            // Foundry soumettrait le dialogue : le clic ne lui parvient pas.
            expect(dialog.submitted).toEqual([]);
            expect(dialog.closeCalls).toEqual([]);
            expect(root.querySelector("input[name=\"nameContent\"]").value).toBe(FROST);
            expect(second.classList.contains("fq-play-choice--selected")).toBe(true);
            expect(first.classList.contains("fq-play-choice--selected")).toBe(false);
            expect(second.title).toBe("FQCARDENGINE.PlayCard");
            expect(first.hasAttribute("title")).toBe(false);
            // La face est redessinée avec les bulles du choix sélectionné.
            await vi.waitFor(() => expect(root.querySelector(".fq-play-card-img").textContent).toContain("card-svg.hbs"));
            expect(renderTemplateSpy).toHaveBeenLastCalledWith(
                expect.stringContaining("card-svg.hbs"),
                expect.objectContaining({reactive: true, img: "face.png", name: "Card"})
            );
        });

        test("le clic sur le choix entouré joue la carte avec CE choix", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {dialog, choices: [, second]} = await openChoiceDialog();
            second.click();

            second.click();

            expect(playValidatedCard).toHaveBeenCalledExactlyOnceWith(
                pile,
                expect.objectContaining({nameContent: FROST}),
                expect.objectContaining({name: FROST, action: "2"}),
                expect.objectContaining({card: choiceCard, currentCards})
            );
            expect(dialog.submitted).toEqual(["choice1"]);
            await vi.waitFor(() => expect(dialog.closed).toBe(true));
            playValidatedCard.mockRestore();
        });

        test("la touche Entrée joue le choix entouré, jamais le premier de la carte", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {choices: [first, second]} = await openChoiceDialog();
            second.click();

            // Le focus est resté sur le bouton par défaut, celui du premier choix.
            pressEnter(first);

            expect(playValidatedCard).toHaveBeenCalledExactlyOnceWith(
                pile,
                expect.objectContaining({nameContent: FROST}),
                expect.objectContaining({name: FROST, action: "2"}),
                expect.any(Object)
            );
            playValidatedCard.mockRestore();
        });

        test("à son tour, le bouton d'un choix réactif porte le sablier : il arme la carte", async () => {
            globalThis.game.combat = {combatant: {actor: {id: ACTOR_ID}}};

            const {choices: [first, second]} = await openChoiceDialog();

            expect(configOf("choice0").icon).toBe("fas fa-bolt");
            expect(configOf("choice1").icon).toBe("fas fa-hourglass-start");
            expect(first.querySelector("i").className).toBe("fas fa-bolt");
            expect(second.querySelector("i").className).toBe("fas fa-hourglass-start");
            second.click();
            expect(second.title).toBe("FQCARDENGINE.PrepareCard");
        });
    });

    describe("variables X / Y : pastilles", () => {
        let RollService;
        let ResourceHandler;
        let rollSpy;

        beforeEach(async () => {
            RollService = (await import("../../src/domain/engine/roll/roll-service.js")).default;
            ResourceHandler = (await import("../../src/domain/engine/shared/resource-handler.js")).default;
            // Le Roll du harnais vaut toujours 10 : pour de vraies bornes et de vrais
            // coûts, une formule purement numérique est évaluée comme un nombre.
            rollSpy = vi.spyOn(RollService, "rollResultSync").mockImplementation((formula) => {
                const value = Number(formula);
                return Number.isFinite(value) ? value : 10;
            });
        });

        afterEach(() => {
            rollSpy.mockRestore();
        });

        /**
         * Ouvre le dialogue d'une carte à variables : le gabarit rend les
         * rangées de pastilles, Foundry les boutons du dialogue.
         *
         * @param {object}   variableCard        La carte à ouvrir.
         * @param {object}   [options]
         * @param {string[]} [options.variables] Les variables demandées par son premier choix.
         * @returns {Promise<{dialog: DialogV2Double, root: HTMLElement, button: function(string): HTMLElement}>}
         *          Le dialogue rendu.
         */
        async function openVariableDialog(variableCard, {variables = ["XXX"]} = {}) {
            currentCards = makeHand([variableCard]);
            globalThis.game.cards = [currentCards, pile];
            const several = variableCard.system.fq.choices.length > 1;
            return openDialog(variableCard, `<div class="cards-dialog">${several
                ? `<input type="hidden" name="nameContent" value="${variableCard.system.fq.choices[0].name}"/>` : ""}${
                makeXyRowsHtml(variables)}</div>`);
        }

        /**
         * @param {HTMLElement} root       La racine du dialogue rendu.
         * @param {string}      [variable] La variable de la rangée.
         * @returns {HTMLElement[]} Les pastilles de la rangée.
         */
        function pills(root, variable = "XXX") {
            return [...root.querySelectorAll(`.fq-play-xy-row[data-variable="${variable}"] .fq-play-xy-pill`)];
        }

        /**
         * @param {HTMLElement} root       La racine du dialogue rendu.
         * @param {number}      value      La valeur de la pastille.
         * @param {string}      [variable] La variable de la rangée.
         * @returns {HTMLElement} La pastille de cette valeur.
         */
        function pill(root, value, variable = "XXX") {
            return pills(root, variable).find(candidate => candidate.dataset.value === String(value));
        }

        const makeVariableCard = (...choices) => makePlayableCard({id: "var-1", _id: "var-1", sort: 1, choices});

        test("une pastille par valeur, de xmin à xmax, et aucune choisie à l'ouverture", async () => {
            const {root} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));

            expect(pills(root).map(p => p.textContent)).toEqual(["1", "2", "3", "4"]);
            expect(pills(root).some(p => p.classList.contains("fq-play-xy-pill--selected"))).toBe(false);
            expect(root.querySelector(".fq-play-xy-current").textContent).toBe("?");
        });

        test("sans xmin, la plage part de 0", async () => {
            const {root} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmax: "3"})));

            expect(pills(root).map(p => p.textContent)).toEqual(["0", "1", "2", "3"]);
        });

        test("plafond absolu : une carte sans xmax ne propose pas plus de 20", async () => {
            const {root} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1"})));

            expect(pills(root)).toHaveLength(20);
            expect(pills(root).at(-1).textContent).toBe("20");
        });

        test("plafond absolu : un xmax plus haut est ramené à 20", async () => {
            const {root} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "9999"})));

            expect(pills(root).at(-1).textContent).toBe("20");
        });

        test("X et Y ont chacun leur rangée et leurs bornes", async () => {
            const {root} = await openVariableDialog(
                makeVariableCard(makePlayableChoice({damage: "XXXd6+YYY", xmax: "6", ymax: "4"})),
                {variables: ["XXX", "YYY"]}
            );

            expect(pills(root, "XXX")).toHaveLength(7);
            expect(pills(root, "YYY").map(p => p.textContent)).toEqual(["0", "1", "2", "3", "4"]);
        });

        test("tant que X attend sa valeur, le bouton « Jouer » est inactif et dit quoi choisir", async () => {
            const {dialog, root, button} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));
            const ok = button("ok");

            expect(ok.classList.contains("fq-play-btn--waiting")).toBe(true);
            expect(ok.getAttribute("aria-disabled")).toBe("true");
            expect(ok.title).toBe("FQCARDENGINE.DialogPlayFormErrorXXX");

            ok.click();
            await settle();

            // Foundry soumettrait le dialogue : le clic ne lui parvient pas.
            expect(dialog.submitted).toEqual([]);
            expect(root.querySelector(".fq-play-xy-row").classList.contains("fq-play-xy-row--nudge")).toBe(true);
        });

        test("choisir une pastille rend le bouton « Jouer » actif", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {dialog, root, button} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));
            const ok = button("ok");

            pill(root, 3).click();

            expect(pill(root, 3).classList.contains("fq-play-xy-pill--selected")).toBe(true);
            expect(ok.classList.contains("fq-play-btn--waiting")).toBe(false);
            expect(ok.hasAttribute("aria-disabled")).toBe(false);
            expect(ok.hasAttribute("title")).toBe(false);
            ok.click();
            // Le clic parvient cette fois à Foundry, qui soumet le dialogue.
            expect(dialog.submitted).toEqual(["ok"]);
            expect(playValidatedCard).toHaveBeenCalledTimes(1);
            playValidatedCard.mockRestore();
        });

        test("choisir une pastille ne soumet pas le dialogue", async () => {
            const {dialog, root} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));

            pill(root, 3).click();
            await settle();

            // Une pastille est un bouton du formulaire de Foundry : elle n'en est pas un bouton de soumission.
            expect(pill(root, 3).type).toBe("button");
            expect(dialog.submitted).toEqual([]);
            expect(dialog.closeCalls).toEqual([]);
        });

        test("la carte est jouée avec la valeur de la pastille choisie", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {root, button} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));
            pill(root, 3).click();

            button("ok").click();

            expect(playValidatedCard).toHaveBeenCalledExactlyOnceWith(
                pile, expect.objectContaining({XXX: 3}), expect.any(Object), expect.any(Object)
            );
            playValidatedCard.mockRestore();
        });

        test("la touche Entrée sans valeur choisie est refusée par la garde du formulaire", async () => {
            const {dialog, button} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));

            // Entrée joue le bouton par défaut sans passer par son clic.
            pressEnter(button("ok"));
            await settle();

            expect(ui.notifications.error).toHaveBeenCalledExactlyOnceWith("FQCARDENGINE.DialogPlayFormErrorXXX");
            expect(dialog.closeCalls).toEqual([]);
            expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
        });

        test("ce refus de la garde du formulaire s'entend", async () => {
            const sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
            const {button} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));

            pressEnter(button("ok"));

            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.REFUSE);
            sound.mockRestore();
        });

        test("une pastille est grisée quand le personnage ne peut pas payer cette valeur, et reste cliquable", async () => {
            // Le personnage du harnais a 2 points de mana.
            const {root} = await openVariableDialog(makeVariableCard(makePlayableChoice({mana: "-XXX", xmin: "1", xmax: "4"})));

            expect(pills(root).map(p => p.classList.contains("fq-play-xy-pill--unaffordable"))).toEqual([false, false, true, true]);
            expect(pill(root, 3).title).toBe("FQCARDENGINE.DialogPlayXYUnaffordable");

            pill(root, 4).click();

            expect(pill(root, 4).classList.contains("fq-play-xy-pill--selected")).toBe(true);
            expect(root.querySelector("button[data-action=\"ok\"]").classList.contains("fq-play-btn--waiting")).toBe(false);
        });

        test("le grisé ne publie aucun avertissement de ressources", async () => {
            const warning = vi.spyOn(ResourceHandler, "createUserWarningMessage");

            await openVariableDialog(makeVariableCard(makePlayableChoice({mana: "-XXX", xmin: "1", xmax: "4"})));

            expect(warning).not.toHaveBeenCalled();
            warning.mockRestore();
        });

        test("à son tour, une carte réactive s'arme : rien n'est grisé, les ressources seront jugées au déclenchement", async () => {
            globalThis.game.combat = {combatant: {actor: {id: ACTOR_ID}}};

            const {root} = await openVariableDialog(
                makeVariableCard(makePlayableChoice({mana: "-XXX", xmin: "1", xmax: "4", reactive: true})));

            expect(pills(root).some(p => p.classList.contains("fq-play-xy-pill--unaffordable"))).toBe(false);
        });

        describe("carte à plusieurs choix", () => {
            const STRENGTH = "FQCARDCHOICE.Strength";
            const DEXTERITY = "FQCARDCHOICE.Dexterity";
            let twoChoices;

            beforeEach(() => {
                twoChoices = makeVariableCard(
                    makePlayableChoice({name: STRENGTH, damage: "XXXd6", xmin: "1", xmax: "5"}),
                    makePlayableChoice({name: DEXTERITY, damage: "XXXd4", xmin: "1", xmax: "3"})
                );
                // Comme le vrai formulaire : le choix sélectionné se lit dans son champ caché.
                globalThis.foundry.applications.ux.FormDataExtended = vi.fn().mockImplementation(function (form) {
                    this.object = {nameContent: form?.querySelector("input[name=\"nameContent\"]")?.value};
                });
            });

            test("les bornes sont celles du choix sélectionné", async () => {
                const {root} = await openVariableDialog(twoChoices);
                expect(pills(root)).toHaveLength(5);

                root.querySelector("button[data-action=\"choice1\"]").click();

                expect(pills(root).map(p => p.textContent)).toEqual(["1", "2", "3"]);
            });

            test("changer de choix garde la valeur si elle tient dans ses bornes, l'abandonne sinon", async () => {
                const {root} = await openVariableDialog(twoChoices);
                const [strength, dexterity] = root.querySelectorAll("button[data-action^=\"choice\"]");

                pill(root, 2).click();
                dexterity.click();
                expect(pill(root, 2).classList.contains("fq-play-xy-pill--selected")).toBe(true);

                strength.click();
                pill(root, 5).click();
                dexterity.click();

                expect(pills(root).some(p => p.classList.contains("fq-play-xy-pill--selected"))).toBe(false);
                expect(dexterity.classList.contains("fq-play-btn--waiting")).toBe(true);
            });

            test("seul le choix entouré est inactif : les autres restent sélectionnables", async () => {
                const {dialog, root} = await openVariableDialog(twoChoices);
                const [strength, dexterity] = root.querySelectorAll("button[data-action^=\"choice\"]");

                expect(strength.classList.contains("fq-play-btn--waiting")).toBe(true);
                expect(dexterity.classList.contains("fq-play-btn--waiting")).toBe(false);
                expect(strength.title).toBe("FQCARDENGINE.DialogPlayFormErrorXXX");

                // Le clic sur le choix entouré jouerait la carte : il est arrêté.
                strength.click();
                expect(dialog.submitted).toEqual([]);

                // Le clic sur un autre choix ne fait que le sélectionner : il passe.
                dexterity.click();
                expect(dexterity.classList.contains("fq-play-choice--selected")).toBe(true);
                expect(dexterity.classList.contains("fq-play-btn--waiting")).toBe(true);
                expect(strength.classList.contains("fq-play-btn--waiting")).toBe(false);
                expect(dialog.submitted).toEqual([]);
            });

            test("une fois X choisi, le clic sur le choix entouré joue la carte avec ce choix et cette valeur", async () => {
                const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
                const {root, button} = await openVariableDialog(twoChoices);
                const dexterity = button("choice1");

                dexterity.click();
                pill(root, 2).click();
                dexterity.click();

                expect(playValidatedCard).toHaveBeenCalledExactlyOnceWith(
                    pile,
                    expect.objectContaining({XXX: 2, nameContent: DEXTERITY}),
                    expect.objectContaining({name: DEXTERITY}),
                    expect.any(Object)
                );
                playValidatedCard.mockRestore();
            });
        });
    });
});
