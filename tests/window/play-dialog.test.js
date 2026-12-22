import {beforeEach, describe, expect, test, vi} from "vitest";
import {makeCard, makeChoice} from "../factories.js";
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
// dépendre du rendu DOM réel (Handlebars/Dialog restent mockés ci-dessous).
await import("../../src/init-engine.js");
const PlayCard = (await import("../../src/domain/engine/play-card.js")).default;

// CONST.DOCUMENT_OWNERSHIP_LEVELS n'est pas fourni par tests/setup.js (zone 1,
// jamais réinitialisée entre les tests) : on l'étend une seule fois ici.
globalThis.CONST.DOCUMENT_OWNERSHIP_LEVELS = {NONE: 0, LIMITED: 1, OBSERVER: 2, OWNER: 3};

// Espion sur le renderTemplate réel fourni par tests/setup.js (zone 1) : on ne
// remplace pas son implémentation, on observe juste les appels/arguments.
const renderTemplateSpy = vi.spyOn(foundry.applications.handlebars, "renderTemplate");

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

        globalThis.Dialog = {wait: vi.fn()};
        globalThis.ui = {
            notifications: {
                warn: vi.fn(),
                error: vi.fn()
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

    describe("cas nominal", () => {
        test("renderTemplate reçoit charStats/panel/cardContents/discards/hasVariables et Dialog.wait reçoit ok", async () => {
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
            // `default` désigne le bouton soumis à la touche Entrée : sans lui,
            // Foundry soumet `undefined` et lève une TypeError.
            expect(Dialog.wait).toHaveBeenCalledWith(expect.objectContaining({
                buttons: expect.objectContaining({ok: expect.any(Object)}),
                default: "ok"
            }));
        });

        // La défausse à la main est un outil d'arbitrage : le joueur ne sort une
        // carte de sa main qu'en la jouant, ou en la payant comme coût d'une autre.
        test("joueur : aucun bouton de défausse, pas même pour une carte innée", async () => {
            const innateCard = makePlayableCard({id: "innate-1", _id: "innate-1", sort: 1, isInnate: true});
            currentCards = makeHand([innateCard]);
            globalThis.game.cards = [currentCards, pile];

            await window.FqCardEngineModule.playDialog(currentCards, innateCard);

            const callArgs = Dialog.wait.mock.calls[0][0];
            expect(callArgs.buttons.ok).toBeDefined();
            expect(callArgs.buttons.discard).toBeUndefined();
        });

        test("MJ : le bouton de défausse est proposé, y compris sur une carte innée", async () => {
            globalThis.game.user.isGM = true;
            const innateCard = makePlayableCard({id: "innate-1", _id: "innate-1", sort: 1, isInnate: true});
            currentCards = makeHand([innateCard]);
            globalThis.game.cards = [currentCards, pile];

            await window.FqCardEngineModule.playDialog(currentCards, innateCard);

            const callArgs = Dialog.wait.mock.calls[0][0];
            expect(callArgs.buttons.ok).toBeDefined();
            expect(callArgs.buttons.discard).toBeDefined();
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

            expect(Dialog.wait.mock.calls[0][0].buttons.discard).toBeUndefined();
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
            expect(Dialog.wait).not.toHaveBeenCalled();
        });

        test("permission insuffisante sur la main : avertit et n'ouvre pas le dialogue", async () => {
            currentCards.permission = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;

            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoPermission");
            expect(Dialog.wait).not.toHaveBeenCalled();
        });

        test("carte non implémentée (aucun choix) : avertit et n'ouvre pas le dialogue", async () => {
            const emptyCard = makePlayableCard({id: "empty-1", _id: "empty-1", sort: 1, choices: []});
            currentCards = makeHand([emptyCard]);
            globalThis.game.cards = [currentCards, pile];

            await window.FqCardEngineModule.playDialog(currentCards, emptyCard);

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningMsgCardNotImplemented");
            expect(Dialog.wait).not.toHaveBeenCalled();
        });

        test("aucun personnage possédé : avertit et n'ouvre pas le dialogue", async () => {
            globalThis.game.user.character = null;

            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.NoOwnedCharacter");
            expect(Dialog.wait).not.toHaveBeenCalled();
        });
    });

    describe("navigation renderDialog (prev/next)", () => {
        let card2;

        beforeEach(() => {
            card2 = makePlayableCard({id: "card-2", _id: "card-2", sort: 2});
            currentCards = makeHand([card, card2]);
            globalThis.game.cards = [currentCards, pile];
        });

        /**
         * Récupère le callback passé au dernier appel `Hooks.once("renderDialog", cb)`.
         *
         * @returns {Function} Le callback de navigation capturé.
         */
        function lastRenderDialogCallback() {
            const calls = Hooks.once.mock.calls.filter(call => call[0] === "renderDialog");
            return calls[calls.length - 1][1];
        }

        /**
         * Construit une racine jsdom minimale portant les boutons de navigation
         * attendus par le callback `renderDialog`.
         *
         * @returns {HTMLElement} La racine avec `.fq-play-nav--prev`/`--next`.
         */
        function makeNavRoot() {
            const root = document.createElement("div");
            root.innerHTML = "<button class='fq-play-nav--prev'></button><button class='fq-play-nav--next'></button>";
            return root;
        }

        test("désactive le bouton précédent au premier index de la main", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, card);
            const cb = lastRenderDialogCallback();
            const root = makeNavRoot();

            cb({element: root, close: vi.fn().mockResolvedValue(null)}, null);

            expect(root.querySelector(".fq-play-nav--prev").disabled).toBe(true);
            expect(root.querySelector(".fq-play-nav--next").disabled).toBe(false);
        });

        test("désactive le bouton suivant au dernier index de la main", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, card2);
            const cb = lastRenderDialogCallback();
            const root = makeNavRoot();

            cb({element: root, close: vi.fn().mockResolvedValue(null)}, null);

            expect(root.querySelector(".fq-play-nav--next").disabled).toBe(true);
            expect(root.querySelector(".fq-play-nav--prev").disabled).toBe(false);
        });

        test("un clic de navigation valide ferme le dialogue courant", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, card);
            const cb = lastRenderDialogCallback();
            const root = makeNavRoot();
            const app = {element: root, close: vi.fn().mockResolvedValue(null)};

            cb(app, null);
            root.querySelector(".fq-play-nav--next").click();
            await Promise.resolve();

            expect(app.close).toHaveBeenCalled();
        });
    });

    describe("instance unique (fermeture du dialogue précédent)", () => {
        let card2;

        beforeEach(() => {
            card2 = makePlayableCard({id: "card-2", _id: "card-2", sort: 2});
            currentCards = makeHand([card, card2]);
            globalThis.game.cards = [currentCards, pile];
        });

        /**
         * Récupère le callback passé au dernier appel `Hooks.once("renderDialog", cb)`.
         *
         * @returns {Function} Le dernier callback `renderDialog` capturé.
         */
        function lastRenderDialogCallback() {
            const calls = Hooks.once.mock.calls.filter(call => call[0] === "renderDialog");
            return calls[calls.length - 1][1];
        }

        test("ouvrir un second dialogue ferme le premier", async () => {
            // 1er dialogue : on simule son rendu pour enregistrer l'instance ouverte.
            await window.FqCardEngineModule.playDialog(currentCards, card);
            const firstRoot = document.createElement("div");
            const firstApp = {element: firstRoot, close: vi.fn().mockResolvedValue(null)};
            lastRenderDialogCallback()(firstApp, null);

            // 2nd dialogue (autre carte) : doit fermer le premier avant de s'ouvrir.
            await window.FqCardEngineModule.playDialog(currentCards, card2);

            expect(firstApp.close).toHaveBeenCalled();
        });
    });

    describe("callback du bouton discard (MJ)", () => {
        /**
         * Construit une racine jsdom minimale portant le formulaire attendu par
         * `getCardContent` (`form.cards-dialog`).
         *
         * @returns {HTMLElement} La racine avec le formulaire.
         */
        function makeDiscardRoot() {
            const root = document.createElement("div");
            root.innerHTML = "<form class='cards-dialog'></form>";
            return root;
        }

        test("délègue à PlayCard.discardCard avec (to, fd, cardContent, card, currentCards)", async () => {
            globalThis.game.user.isGM = true;
            await window.FqCardEngineModule.playDialog(currentCards, card);
            const discardCallback = Dialog.wait.mock.calls[0][0].buttons.discard.callback;

            discardCallback([makeDiscardRoot()]);

            expect(PlayCard.discardCard).toHaveBeenCalledWith(
                pile,
                {XXX: undefined, YYY: undefined},
                expect.any(Object),
                card,
                currentCards
            );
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

        /**
         * Construit une racine jsdom minimale portant le formulaire attendu par
         * `getCardContent` (`form.cards-dialog`).
         *
         * @returns {HTMLElement} La racine avec le formulaire.
         */
        function makePlayRoot() {
            const root = document.createElement("div");
            root.innerHTML = "<form class='cards-dialog'></form>";
            return root;
        }

        test("à son tour, le bouton principal propose de préparer la carte", async () => {
            const reactiveCard = makeReactiveCard();
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn();

            await window.FqCardEngineModule.playDialog(currentCards, reactiveCard);

            expect(Dialog.wait.mock.calls[0][0].buttons.ok.label).toBe("FQCARDENGINE.PrepareCard");
        });

        test("hors de son tour, la même carte se joue normalement", async () => {
            const reactiveCard = makeReactiveCard();
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn("someone-else");

            await window.FqCardEngineModule.playDialog(currentCards, reactiveCard);

            expect(Dialog.wait.mock.calls[0][0].buttons.ok.label).toBe("FQCARDENGINE.PlayCard");
        });

        test("à son tour, une carte non réactive se joue normalement", async () => {
            setTurn();

            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(Dialog.wait.mock.calls[0][0].buttons.ok.label).toBe("FQCARDENGINE.PlayCard");
        });

        test("une carte déjà armée offre le désarmement, en plus du jeu", async () => {
            const reactiveCard = makeReactiveCard({flags: {"fq-card-engine": {prepared: {fd: {}, toId: "pile-1"}}}});
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn("someone-else");

            await window.FqCardEngineModule.playDialog(currentCards, reactiveCard);

            const buttons = Dialog.wait.mock.calls[0][0].buttons;
            expect(buttons.ok.label).toBe("FQCARDENGINE.PlayCard");
            expect(buttons.unprepare).toBeDefined();
        });

        test("le bouton de préparation arme la carte au lieu de la jouer", async () => {
            const reactiveCard = makeReactiveCard();
            reactiveCard.setFlag = vi.fn().mockResolvedValue(null);
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn();

            await window.FqCardEngineModule.playDialog(currentCards, reactiveCard);
            await Dialog.wait.mock.calls[0][0].buttons.ok.callback([makePlayRoot()]);

            expect(reactiveCard.setFlag).toHaveBeenCalledWith(
                "fq-card-engine", "prepared",
                expect.objectContaining({fd: expect.any(Object), toId: pile.id})
            );
            expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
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
         * Récupère le callback passé au dernier appel `Hooks.once("renderDialog", cb)`.
         *
         * @returns {Function} Le dernier callback `renderDialog` capturé.
         */
        function lastRenderDialogCallback() {
            const calls = Hooks.once.mock.calls.filter(call => call[0] === "renderDialog");
            return calls[calls.length - 1][1];
        }

        /**
         * Construit la racine jsdom d'un dialogue à deux choix : la face de la
         * carte, le formulaire et son champ caché, et un bouton Foundry par choix.
         *
         * @returns {HTMLElement} La racine du dialogue.
         */
        function makeChoiceRoot() {
            const root = document.createElement("div");
            root.innerHTML = `<div class="fq-play-card-img"><svg></svg></div>
                <form class="cards-dialog"><input type="hidden" name="nameContent" value="${FIRE}"/></form>
                <button data-button="choice0"></button><button data-button="choice1"></button>`;
            return root;
        }

        /**
         * Ouvre le dialogue de la carte à deux choix et simule son rendu.
         *
         * @returns {Promise<{root: HTMLElement, buttons: object}>} La racine rendue et les boutons du dialogue.
         */
        async function openChoiceDialog() {
            await window.FqCardEngineModule.playDialog(currentCards, choiceCard);
            const root = makeChoiceRoot();
            lastRenderDialogCallback()({element: root, close: vi.fn().mockResolvedValue(null)}, null);
            return {root, buttons: Dialog.wait.mock.calls[0][0].buttons};
        }

        test("un bouton par choix remplace le bouton « Jouer », au nom traduit du choix", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, choiceCard);

            const callArgs = Dialog.wait.mock.calls[0][0];
            expect(Object.keys(callArgs.buttons)).toEqual(["choice0", "choice1"]);
            expect(callArgs.buttons.choice0.label).toBe("Feu");
            expect(callArgs.buttons.choice1.label).toBe("Givre");
            // La touche Entrée soumet le bouton par défaut : il doit exister.
            expect(callArgs.default).toBe("choice0");
            expect(renderTemplateSpy).toHaveBeenCalledWith(
                expect.stringContaining("dialog-play.hbs"),
                expect.objectContaining({severalChoices: true, selectedChoiceName: FIRE})
            );
        });

        test("le nom d'un choix est échappé avant d'être posé dans le bouton", async () => {
            globalThis.game.i18n.localize = (key) => (key === FIRE ? "1 mana -> <b>4</b>" : key);

            await window.FqCardEngineModule.playDialog(currentCards, choiceCard);

            expect(Dialog.wait.mock.calls[0][0].buttons.choice0.label).toBe("1 mana -&gt; &lt;b&gt;4&lt;/b&gt;");
        });

        test("une carte à un seul choix garde son bouton « Jouer » et aucun bouton de choix", async () => {
            await window.FqCardEngineModule.playDialog(currentCards, card);

            expect(Object.keys(Dialog.wait.mock.calls[0][0].buttons)).toEqual(["ok"]);
            expect(renderTemplateSpy).toHaveBeenCalledWith(
                expect.stringContaining("dialog-play.hbs"),
                expect.objectContaining({severalChoices: false})
            );
        });

        test("au rendu, le premier choix est entouré et lui seul annonce l'action", async () => {
            const {root} = await openChoiceDialog();

            const [first, second] = root.querySelectorAll("button");
            expect(first.classList.contains("fq-play-choice--selected")).toBe(true);
            expect(second.classList.contains("fq-play-choice--selected")).toBe(false);
            expect(first.title).toBe("FQCARDENGINE.PlayCard");
            expect(second.hasAttribute("title")).toBe(false);
            expect(first.textContent).toContain("Feu");
            expect(second.textContent).toContain("Givre");
        });

        test("cliquer un autre choix l'entoure et redessine la carte pour ce choix, sans la jouer", async () => {
            const {root} = await openChoiceDialog();
            const [first, second] = root.querySelectorAll("button");
            // L'écouteur de Foundry sur le bouton : il soumettrait le dialogue.
            const foundryClick = vi.fn();
            second.addEventListener("click", foundryClick);

            second.click();

            expect(foundryClick).not.toHaveBeenCalled();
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
            const {root, buttons} = await openChoiceDialog();
            root.querySelectorAll("button")[1].click();

            // Tous les boutons partagent le callback « jouer le choix sélectionné » :
            // celui du premier bouton (soumis par la touche Entrée) joue donc le second choix.
            buttons.choice0.callback([root]);

            expect(playValidatedCard).toHaveBeenCalledExactlyOnceWith(
                pile,
                expect.objectContaining({nameContent: FROST}),
                expect.objectContaining({name: FROST, action: "2"}),
                expect.objectContaining({card: choiceCard, currentCards})
            );
            playValidatedCard.mockRestore();
        });

        test("à son tour, le bouton d'un choix réactif porte le sablier : il arme la carte", async () => {
            globalThis.game.combat = {combatant: {actor: {id: ACTOR_ID}}};

            const {root, buttons} = await openChoiceDialog();

            expect(buttons.choice0.icon).toContain("fa-bolt");
            expect(buttons.choice1.icon).toContain("fa-hourglass-start");
            root.querySelectorAll("button")[1].click();
            expect(root.querySelectorAll("button")[1].title).toBe("FQCARDENGINE.PrepareCard");
        });
    });
});
