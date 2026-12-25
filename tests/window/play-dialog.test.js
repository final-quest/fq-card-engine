import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import {makeCard, makeChoice, makeXyRowsHtml} from "../factories.js";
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
const UiSound = (await import("../../src/domain/interface/ui-sound.js")).default;
const FormError = (await import("../../src/core/error/form-error.model.js")).default;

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
             * Ouvre le dialogue d'une carte, puis le « rend » : une racine jsdom
             * porte le formulaire et les boutons tels que Foundry les monte, et le
             * hook `renderDialog` du dialogue y est joué.
             *
             * @param {object}   shownCard            La carte à ouvrir.
             * @param {object}   [options]            Les options du rendu.
             * @param {string[]} [options.variables]  Les variables X/Y qui ont une rangée de pastilles.
             * @param {string}   [options.selected]   Le nom du choix que porte le champ caché.
             * @returns {Promise<{root: HTMLElement, buttons: object, defaultButton: string}>} Le dialogue rendu.
             */
            async function openArmedDialog(shownCard, {variables = [], selected} = {}) {
                currentCards = makeHand([shownCard]);
                globalThis.game.cards = [currentCards, pile];
                await window.FqCardEngineModule.playDialog(currentCards, shownCard);
                const {buttons, default: defaultButton} = Dialog.wait.mock.calls[0][0];
                const root = document.createElement("div");
                root.innerHTML = "<form class=\"cards-dialog\">"
                    + (selected ? `<input type="hidden" name="nameContent" value="${selected}">` : "")
                    + `${makeXyRowsHtml(variables)}</form>`
                    + "<div class=\"fq-play-targets\"><div class=\"fq-play-prepared-targets\"></div></div>"
                    + "<div class=\"dialog-buttons\">"
                    + Object.keys(buttons).map(id => `<button class="dialog-button ${id}${id === defaultButton ? " default" : ""}"`
                        + ` data-button="${id}"></button>`).join("")
                    + "</div>";
                document.body.append(root);
                const calls = Hooks.once.mock.calls.filter(call => call[0] === "renderDialog");
                calls[calls.length - 1][1]({element: root, close: vi.fn().mockResolvedValue(null)}, null);
                return {root, buttons, defaultButton};
            }

            /**
             * Clique « Annuler la préparation » et attend que le dialogue ait levé
             * la préparation.
             *
             * @param {HTMLElement} root La racine du dialogue rendu.
             * @returns {Promise<void>}
             */
            async function cancelPreparation(root) {
                root.querySelector("button[data-button=\"unprepare\"]").click();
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
                document.body.replaceChildren();
            });

            test("« Annuler la préparation » rejoint les boutons de jeu, que la fenêtre masque", async () => {
                setTurn("someone-else");

                const {root, buttons, defaultButton} = await openArmedDialog(makeArmedCard());

                expect(Object.keys(buttons)).toEqual(["ok", "unprepare"]);
                expect(buttons.unprepare.label).toBe("FQCARDENGINE.CancelPreparedCard");
                // La touche Entrée soumet le bouton par défaut : il doit exister.
                expect(defaultButton).toBe("ok");
                // La classe qui masque les boutons de jeu (dialog-play.css).
                expect(root.classList.contains(ARMED_CLASS)).toBe(true);
            });

            test("tant qu'elle est armée, la touche Entrée ne la joue pas", async () => {
                setTurn("someone-else");
                const {root, buttons} = await openArmedDialog(makeArmedCard());

                // Entrée soumet le bouton par défaut sans passer par son clic.
                expect(() => buttons.ok.callback([root])).toThrow("FQCARDENGINE.DialogPlayFormErrorPrepared");
                expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
            });

            test("à son propre tour, la touche Entrée ne l'arme pas une seconde fois", async () => {
                const armedCard = makeArmedCard();
                armedCard.setFlag = vi.fn().mockResolvedValue(null);
                setTurn();
                const {root, buttons} = await openArmedDialog(armedCard);

                expect(() => buttons.ok.callback([root])).toThrow("FQCARDENGINE.DialogPlayFormErrorPrepared");
                expect(armedCard.setFlag).not.toHaveBeenCalled();
            });

            test("annuler la préparation ne ferme pas la fenêtre", async () => {
                const armedCard = makeArmedCard();
                setTurn("someone-else");
                const {root} = await openArmedDialog(armedCard);
                // Le bouton de Foundry fermerait le dialogue : son clic ne doit pas lui parvenir.
                const foundryClick = vi.fn();
                root.querySelector("button[data-button=\"unprepare\"]").addEventListener("click", foundryClick);

                await cancelPreparation(root);

                expect(foundryClick).not.toHaveBeenCalled();
                expect(armedCard.unsetFlag).toHaveBeenCalledExactlyOnceWith("fq-card-engine", "prepared");
                expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
            });

            test("la préparation annulée, la fenêtre retrouve ses boutons de jeu et la carte se joue", async () => {
                const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
                setTurn("someone-else");
                const {root, buttons} = await openArmedDialog(makeArmedCard());

                await cancelPreparation(root);

                expect(root.querySelector("button[data-button=\"unprepare\"]")).toBeNull();
                expect(root.querySelector("button[data-button=\"ok\"]")).not.toBeNull();
                // Comme à l'ouverture d'une carte ordinaire, Entrée joue : le bouton par défaut a le focus.
                expect(document.activeElement).toBe(root.querySelector("button[data-button=\"ok\"]"));
                buttons.ok.callback([root]);
                expect(playValidatedCard).toHaveBeenCalledTimes(1);
                playValidatedCard.mockRestore();
            });

            test("à son propre tour, la préparation annulée, la carte peut être armée autrement", async () => {
                const armedCard = makeArmedCard();
                armedCard.setFlag = vi.fn().mockResolvedValue(null);
                setTurn();
                const {root, buttons} = await openArmedDialog(armedCard);

                await cancelPreparation(root);
                await buttons.ok.callback([root]);

                expect(armedCard.setFlag).toHaveBeenCalledWith("fq-card-engine", "prepared", expect.any(Object));
            });

            test("deux clics coup sur coup n'annulent la préparation qu'une fois", async () => {
                const armedCard = makeArmedCard();
                setTurn("someone-else");
                const {root} = await openArmedDialog(armedCard);
                const unprepare = root.querySelector("button[data-button=\"unprepare\"]");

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
                const {root, buttons} = await openArmedDialog(armedCard);

                root.querySelector("button[data-button=\"unprepare\"]").click();
                await vi.waitFor(() => expect(logged).toHaveBeenCalled());

                expect(root.classList.contains(ARMED_CLASS)).toBe(true);
                expect(root.querySelector("button[data-button=\"unprepare\"]")).not.toBeNull();
                expect(() => buttons.ok.callback([root])).toThrow("FQCARDENGINE.DialogPlayFormErrorPrepared");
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
                expect(root.querySelector("button[data-button=\"ok\"]").classList.contains("fq-play-btn--waiting")).toBe(false);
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

                const {root, buttons} = await openArmedDialog(armedCard,
                    {variables: ["XXX"], selected: "FQCARDCHOICE.Second"});

                expect(Object.keys(buttons)).toEqual(["choice0", "choice1", "unprepare"]);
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
                expect(root.querySelector("button[data-button=\"choice1\"]").classList.contains("fq-play-choice--selected")).toBe(true);
                expect(root.querySelectorAll(".fq-play-xy-pill")).toHaveLength(6);
                expect(root.querySelector(".fq-play-xy-pill--selected").textContent).toBe("2");
            });

            test("MJ : la défausse à la main reste proposée", async () => {
                globalThis.game.user.isGM = true;
                setTurn("someone-else");

                const {buttons} = await openArmedDialog(makeArmedCard());

                expect(Object.keys(buttons)).toEqual(["ok", "unprepare", "discard"]);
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

                const {root, buttons} = await openArmedDialog(makeReactiveCard());

                expect(Object.keys(buttons)).toEqual(["ok"]);
                expect(root.classList.contains(ARMED_CLASS)).toBe(false);
            });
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

        test("la carte qu'on arme se fait entendre, une fois", async () => {
            const sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
            const reactiveCard = makeReactiveCard();
            reactiveCard.setFlag = vi.fn().mockResolvedValue(null);
            currentCards = makeHand([reactiveCard]);
            globalThis.game.cards = [currentCards, pile];
            setTurn();

            await window.FqCardEngineModule.playDialog(currentCards, reactiveCard);
            await Dialog.wait.mock.calls[0][0].buttons.ok.callback([makePlayRoot()]);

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

        /**
         * @returns {HTMLElement} Une racine portant le formulaire du dialogue.
         */
        function makePlayRoot() {
            const root = document.createElement("div");
            root.innerHTML = "<form class='cards-dialog'></form>";
            return root;
        }

        test("une garde qui refuse le jeu fait entendre le refus, et son erreur atteint le dialogue", async () => {
            const refusal = new FormError("cible hors de portée");
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard")
                .mockImplementation(() => {
                    throw refusal;
                });
            await window.FqCardEngineModule.playDialog(currentCards, card);
            const {ok} = Dialog.wait.mock.calls[0][0].buttons;

            // Foundry affiche le message de l'erreur qui lui parvient : elle ne doit pas être avalée.
            expect(() => ok.callback([makePlayRoot()])).toThrow(refusal);
            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.REFUSE);
            playValidatedCard.mockRestore();
        });

        test("une panne qui n'est pas un refus atteint le dialogue sans le son du refus", async () => {
            const failure = new Error("panne");
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard")
                .mockImplementation(() => {
                    throw failure;
                });
            await window.FqCardEngineModule.playDialog(currentCards, card);
            const {ok} = Dialog.wait.mock.calls[0][0].buttons;

            expect(() => ok.callback([makePlayRoot()])).toThrow(failure);
            expect(sound).not.toHaveBeenCalled();
            playValidatedCard.mockRestore();
        });

        test("un jeu accepté ne fait entendre aucun refus", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            await window.FqCardEngineModule.playDialog(currentCards, card);

            Dialog.wait.mock.calls[0][0].buttons.ok.callback([makePlayRoot()]);

            expect(playValidatedCard).toHaveBeenCalledTimes(1);
            expect(sound).not.toHaveBeenCalled();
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
         * Récupère le callback passé au dernier appel `Hooks.once("renderDialog", cb)`.
         *
         * @returns {Function} Le dernier callback `renderDialog` capturé.
         */
        function lastRenderDialogCallback() {
            const calls = Hooks.once.mock.calls.filter(call => call[0] === "renderDialog");
            return calls[calls.length - 1][1];
        }

        /**
         * Ouvre le dialogue d'une carte à variables et simule son rendu : les
         * rangées de pastilles du gabarit, et les boutons Foundry du dialogue.
         *
         * @param {object}   variableCard        La carte à ouvrir.
         * @param {object}   [options]
         * @param {string[]} [options.variables] Les variables demandées par son premier choix.
         * @returns {Promise<{root: HTMLElement, buttons: object}>} La racine rendue et les boutons du dialogue.
         */
        async function openVariableDialog(variableCard, {variables = ["XXX"]} = {}) {
            currentCards = makeHand([variableCard]);
            globalThis.game.cards = [currentCards, pile];
            await window.FqCardEngineModule.playDialog(currentCards, variableCard);
            const buttons = Dialog.wait.mock.calls[0][0].buttons;
            const several = variableCard.system.fq.choices.length > 1;
            const root = document.createElement("div");
            root.innerHTML = `<form class="cards-dialog">${several
                ? `<input type="hidden" name="nameContent" value="${variableCard.system.fq.choices[0].name}"/>` : ""}${
                makeXyRowsHtml(variables)}</form>`
                + Object.keys(buttons).map(id => `<button data-button="${id}"></button>`).join("");
            lastRenderDialogCallback()({element: root, close: vi.fn().mockResolvedValue(null)}, null);
            return {root, buttons};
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
            const {root} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));
            const ok = root.querySelector("button[data-button=\"ok\"]");
            // L'écouteur de Foundry sur le bouton : il soumettrait le dialogue.
            const foundryClick = vi.fn();
            ok.addEventListener("click", foundryClick);

            expect(ok.classList.contains("fq-play-btn--waiting")).toBe(true);
            expect(ok.getAttribute("aria-disabled")).toBe("true");
            expect(ok.title).toBe("FQCARDENGINE.DialogPlayFormErrorXXX");

            ok.click();

            expect(foundryClick).not.toHaveBeenCalled();
            expect(root.querySelector(".fq-play-xy-row").classList.contains("fq-play-xy-row--nudge")).toBe(true);
        });

        test("choisir une pastille rend le bouton « Jouer » actif", async () => {
            const {root} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));
            const ok = root.querySelector("button[data-button=\"ok\"]");
            const foundryClick = vi.fn();
            ok.addEventListener("click", foundryClick);

            pill(root, 3).click();

            expect(pill(root, 3).classList.contains("fq-play-xy-pill--selected")).toBe(true);
            expect(ok.classList.contains("fq-play-btn--waiting")).toBe(false);
            expect(ok.hasAttribute("aria-disabled")).toBe(false);
            expect(ok.hasAttribute("title")).toBe(false);
            ok.click();
            expect(foundryClick).toHaveBeenCalledTimes(1);
        });

        test("la carte est jouée avec la valeur de la pastille choisie", async () => {
            const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
            const {root, buttons} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));
            pill(root, 3).click();

            buttons.ok.callback([root]);

            expect(playValidatedCard).toHaveBeenCalledExactlyOnceWith(
                pile, expect.objectContaining({XXX: 3}), expect.any(Object), expect.any(Object)
            );
            playValidatedCard.mockRestore();
        });

        test("la touche Entrée sans valeur choisie est refusée par la garde du formulaire", async () => {
            const {root, buttons} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));

            // Entrée soumet le bouton par défaut sans passer par son clic.
            expect(() => buttons.ok.callback([root])).toThrow("FQCARDENGINE.DialogPlayFormErrorXXX");
            expect(PlayCard.callBackplayCard).not.toHaveBeenCalled();
        });

        test("ce refus de la garde du formulaire s'entend", async () => {
            const sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
            const {root, buttons} = await openVariableDialog(makeVariableCard(makePlayableChoice({damage: "XXXd6", xmin: "1", xmax: "4"})));

            expect(() => buttons.ok.callback([root])).toThrow("FQCARDENGINE.DialogPlayFormErrorXXX");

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
            expect(root.querySelector("button[data-button=\"ok\"]").classList.contains("fq-play-btn--waiting")).toBe(false);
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

                root.querySelector("button[data-button=\"choice1\"]").click();

                expect(pills(root).map(p => p.textContent)).toEqual(["1", "2", "3"]);
            });

            test("changer de choix garde la valeur si elle tient dans ses bornes, l'abandonne sinon", async () => {
                const {root} = await openVariableDialog(twoChoices);
                const [strength, dexterity] = root.querySelectorAll("button[data-button]");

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
                const {root} = await openVariableDialog(twoChoices);
                const [strength, dexterity] = root.querySelectorAll("button[data-button]");
                const foundryClick = vi.fn();
                strength.addEventListener("click", foundryClick);

                expect(strength.classList.contains("fq-play-btn--waiting")).toBe(true);
                expect(dexterity.classList.contains("fq-play-btn--waiting")).toBe(false);
                expect(strength.title).toBe("FQCARDENGINE.DialogPlayFormErrorXXX");

                // Le clic sur le choix entouré jouerait la carte : il est arrêté.
                strength.click();
                expect(foundryClick).not.toHaveBeenCalled();

                // Le clic sur un autre choix ne fait que le sélectionner : il passe.
                dexterity.click();
                expect(dexterity.classList.contains("fq-play-choice--selected")).toBe(true);
                expect(dexterity.classList.contains("fq-play-btn--waiting")).toBe(true);
                expect(strength.classList.contains("fq-play-btn--waiting")).toBe(false);
            });

            test("une fois X choisi, le clic sur le choix entouré joue la carte avec ce choix et cette valeur", async () => {
                const playValidatedCard = vi.spyOn(window.FqCardEngineModule, "playValidatedCard").mockReturnValue(null);
                const {root, buttons} = await openVariableDialog(twoChoices);
                const dexterity = root.querySelector("button[data-button=\"choice1\"]");
                const foundryClick = vi.fn(() => buttons.choice1.callback([root]));
                dexterity.addEventListener("click", foundryClick);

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
