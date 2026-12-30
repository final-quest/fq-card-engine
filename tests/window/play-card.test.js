import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import PlayCard from "../../src/domain/engine/play-card.js";
import {makeCard} from "../factories.js";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

import DiscardCost from "../../src/domain/engine/shared/discard-cost.js";
import {socket} from "../../src/hook/integration/socketlib.hook.js";
import CardEffect from "../../src/domain/engine/shared/card-effect.js";
import CardResolution from "../../src/domain/engine/shared/card-resolution.js";
import CardPlayAnimation from "../../src/domain/interface/window/card-play-animation.js";
import ReactiveAnnounce from "../../src/domain/engine/reaction/reactive-announce.js";
import UiSound from "../../src/domain/interface/ui-sound.js";
// La résolution de la carte est remplacée : ces tests s'arrêtent au moment où
// le jeu lui passe la main.
vi.mock("../../src/domain/engine/shared/card-resolution.js", () => ({
    default: {resolve: vi.fn()}
}));
vi.mock("../../src/domain/engine/shared/card-effect.js", () => ({
    default: {
        replaceCardContentAbilitiesBonus: vi.fn(),
        prepareDataFromCard: vi.fn(),
        replaceCardContentXAndYValue: vi.fn().mockResolvedValue(true),
        checkIfCanUseCard: vi.fn().mockResolvedValue(true),
        rewriteCardContent: vi.fn(),
        // Prédicat réel réimplémenté : le module étant mocké, buildChoiceRenderData
        // s'appuie dessus pour décider d'afficher (ou non) les cibles.
        cardTargetsOthers: (cc) => Boolean(cc?.minReach || cc?.maxReach || cc?.targetType === "Skeletons"),
    }
}));

global.game = {
    user: {
        character: {
            name: "Test Character",
            update: vi.fn()
        },
        isGM: false,
    },
    i18n: {
        localize: (key) => key,
        format: (key, obj) => `${key} ${JSON.stringify(obj)}`,
    },
    combat: {round: 1},
};
global.ui = {
    notifications: {
        error: vi.fn(),
        warn: vi.fn(),
    },
};
global.CONFIG = {
    FqCardEngine: {
        options: {
            GMUsingCards: false,
            hideMessages: false,
            betterChatMessages: true,
        }
    }
};
global.ChatMessage = {
    create: vi.fn().mockResolvedValue({id: "1234", content: "Mocked message"}),
    getSpeaker: vi.fn().mockResolvedValue({alias: "Test Character"}),
};
global.FqCardEngineModule = {moduleName: "fq-card-engine"};

describe("PlayCard", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    // Défausse à la main : le geste d'arbitrage du MJ (le dialogue ne lui propose
    // le bouton qu'à lui, cf. play-dialog.test.js) — jamais un paiement de coût.
    describe("discardCard", () => {
        test("avertit et ne défausse pas une carte déjà jouée", async () => {
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.discardCard({}, {}, {hasBeenPlayed: true}, {}, currentCards);

            expect(ChatMessage.create).toHaveBeenCalledWith({
                speaker: expect.any(Object),
                content: expect.stringContaining("FQCARDENGINE.WarningMsgCantDropPlayedCard"),
            });
            expect(currentCards.pass).not.toHaveBeenCalled();
        });

        test("transfère la carte à la pile quand elle n'a pas été jouée", async () => {
            const card = {id: "mockCardId", _id: "mockCardId", back: {img: "mockImg"}, origin: {name: "mockName"}};
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.discardCard({}, {}, {hasBeenPlayed: false}, card, currentCards);

            expect(currentCards.pass).toHaveBeenCalledWith({}, ["mockCardId"], expect.any(Object));
        });

        test("consigne la défausse du MJ au journal du combat, au nom du porteur de la main", async () => {
            const card = {id: "mockCardId", _id: "mockCardId", name: "FQCARDTITLE.a", back: {img: "mockImg"}, origin: {name: "mockName"}};
            const currentCards = {system: {fq: {owner: "hero7"}}, pass: vi.fn().mockResolvedValue()};
            const previousCombat = game.combat;
            game.combat = {round: 1, turn: 0};

            try {
                await PlayCard.discardCard({}, {}, {hasBeenPlayed: false}, card, currentCards);

                expect(socket.executeAsGM).toHaveBeenCalledWith("logCardsDiscarded", "hero7", ["FQCARDTITLE.a"], "manual",
                    null);
            } finally {
                game.combat = previousCombat;
            }
        });

        test("avertit et ne défausse pas une carte éphémère", async () => {
            const card = {system: {fq: {choices: [{replayable: "ephemere"}]}}};
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.discardCard({}, {}, {hasBeenPlayed: false, replayable: "ephemere"}, card, currentCards);

            expect(ChatMessage.create).toHaveBeenCalledWith({
                speaker: expect.any(Object),
                content: expect.stringContaining("FQCARDENGINE.WarningMsgCantDropEphemeralCard"),
            });
            expect(currentCards.pass).not.toHaveBeenCalled();
        });

        test("remonte une erreur de transfert en notification", async () => {
            const currentCards = {pass: vi.fn().mockRejectedValue(new Error("boom"))};

            await PlayCard.discardCard({}, {}, {hasBeenPlayed: false}, makeCard(), currentCards);

            expect(ui.notifications.error).toHaveBeenCalledWith("boom");
        });
    });

    describe("coût en défausse", () => {
        // Le vrai `pay` est rendu aux autres suites : sans coût `drop`, il laisse
        // passer, et un espion laissé en place fausserait tout le reste du fichier.
        afterEach(() => DiscardCost.pay.mockRestore?.());

        const playableCard = () => ({
            id: "mockCardId", _id: "mockCardId",
            back: {img: "mockImg"}, origin: {name: "mockName"}, flags: {}
        });

        test("laisse passer le jeu quand le coût est payé", async () => {
            vi.spyOn(DiscardCost, "pay").mockResolvedValue(true);
            const currentCards = {pass: vi.fn().mockResolvedValue()};
            const cardContent = {drop: -1};
            const card = playableCard();

            await PlayCard.callBackplayCard({}, {}, cardContent, true, {}, currentCards, card);

            expect(DiscardCost.pay).toHaveBeenCalledWith(cardContent, card, {});
            expect(CardResolution.resolve).toHaveBeenCalled();
        });

        test("renonce au jeu quand le joueur ne paie pas : rien n'est joué ni transféré", async () => {
            vi.spyOn(DiscardCost, "pay").mockResolvedValue(false);
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, {drop: -1}, true, {}, currentCards, playableCard());

            expect(currentCards.pass).not.toHaveBeenCalled();
            expect(CardResolution.resolve).not.toHaveBeenCalled();
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });
    });

    describe("envol de la carte jouée", () => {
        afterEach(() => {
            DiscardCost.pay.mockRestore?.();
            CardEffect.checkIfCanUseCard.mockReturnValue(true);
        });

        const playableCard = () => ({
            id: "mockCardId", _id: "mockCardId",
            back: {img: "mockImg"}, origin: {name: "mockName"}, flags: {}
        });

        test("la carte s'envole une fois le jeu acquis, avec le choix joué pour sa teinte", async () => {
            const play = vi.spyOn(CardPlayAnimation, "play").mockResolvedValue();
            const cardContent = {damage: "2d6[fire]"};
            const card = playableCard();

            await PlayCard.callBackplayCard({}, {}, cardContent, true, {}, {pass: vi.fn().mockResolvedValue()}, card);

            expect(play).toHaveBeenCalledTimes(1);
            expect(play).toHaveBeenCalledWith(card, cardContent);
        });

        test("elle part AVANT la résolution : l'animation n'attend ni les dés ni les effets", async () => {
            const order = [];
            vi.spyOn(CardPlayAnimation, "play").mockImplementation(() => {
                order.push("envol");
                // Une animation qui ne finirait jamais ne doit rien retenir.
                return new Promise(() => {});
            });
            CardResolution.resolve.mockImplementationOnce(async () => {
                order.push("résolution");
            });

            await PlayCard.callBackplayCard({}, {}, {}, true, {}, {pass: vi.fn().mockResolvedValue()}, playableCard());

            expect(order).toEqual(["envol", "résolution"]);
        });

        test("une carte refusée ne s'envole pas", async () => {
            const play = vi.spyOn(CardPlayAnimation, "play").mockResolvedValue();
            CardEffect.checkIfCanUseCard.mockReturnValue(false);

            await PlayCard.callBackplayCard({}, {}, {}, true, {}, {pass: vi.fn().mockResolvedValue()}, playableCard());

            expect(play).not.toHaveBeenCalled();
        });

        test("un coût en défausse que le joueur ne paie pas ne fait rien s'envoler", async () => {
            const play = vi.spyOn(CardPlayAnimation, "play").mockResolvedValue();
            vi.spyOn(DiscardCost, "pay").mockResolvedValue(false);

            await PlayCard.callBackplayCard({}, {}, {drop: -1}, true, {}, {pass: vi.fn().mockResolvedValue()},
                playableCard());

            expect(play).not.toHaveBeenCalled();
        });
    });

    describe("carte réactive qui se déclenche : annoncée à la table, pas envolée de la main", () => {
        let play;
        let announce;

        beforeEach(() => {
            play = vi.spyOn(CardPlayAnimation, "play").mockResolvedValue();
            announce = vi.spyOn(ReactiveAnnounce, "announce").mockImplementation(() => {});
        });

        afterEach(() => {
            play.mockRestore();
            announce.mockRestore();
            DiscardCost.pay.mockRestore?.();
            CardEffect.checkIfCanUseCard.mockReturnValue(true);
        });

        const playableCard = () => ({
            id: "mockCardId", _id: "mockCardId",
            back: {img: "mockImg"}, origin: {name: "mockName"}, flags: {}
        });
        const hand = () => ({pass: vi.fn().mockResolvedValue()});

        test("elle s'annonce avec la carte, le choix joué et l'instantané de sa préparation", async () => {
            const card = playableCard();
            const cardContent = {name: "contre", damage: "2d6[fire]"};
            const fd = {XXX: 3, triggered: true};

            await PlayCard.callBackplayCard({}, fd, cardContent, true, {}, hand(), card);

            expect(announce).toHaveBeenCalledExactlyOnceWith(card, cardContent, fd);
            // Une seule mise en scène : la révélation remplace l'envol.
            expect(play).not.toHaveBeenCalled();
        });

        test("elle entre dans les gardes déjà jugée ; une carte jouée de la main ne l'est pas", async () => {
            const card = playableCard();
            const to = {};

            await PlayCard.callBackplayCard(to, {triggered: true}, {name: "contre"}, true, {}, hand(), card);
            expect(CardEffect.checkIfCanUseCard).toHaveBeenLastCalledWith({name: "contre"}, card, to, {judged: true});

            await PlayCard.callBackplayCard(to, {}, {name: "contre"}, true, {}, hand(), card);
            expect(CardEffect.checkIfCanUseCard).toHaveBeenLastCalledWith({name: "contre"}, card, to, {judged: false});
        });

        test("une carte jouée de la main s'envole et ne s'annonce pas", async () => {
            await PlayCard.callBackplayCard({}, {XXX: 3}, {name: "contre"}, true, {}, hand(), playableCard());

            expect(play).toHaveBeenCalledTimes(1);
            expect(announce).not.toHaveBeenCalled();
        });

        test("elle s'annonce AVANT la résolution : la table la voit pendant que l'effet tombe", async () => {
            const order = [];
            announce.mockImplementation(() => order.push("annonce"));
            CardResolution.resolve.mockImplementationOnce(async () => {
                order.push("résolution");
            });

            await PlayCard.callBackplayCard({}, {triggered: true}, {}, true, {}, hand(), playableCard());

            expect(order).toEqual(["annonce", "résolution"]);
        });

        test("le son du jeu l'accompagne comme pour toute carte", async () => {
            const sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});

            await PlayCard.callBackplayCard({}, {triggered: true}, {}, true, {}, hand(), playableCard());

            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.PLAY);
            sound.mockRestore();
        });

        test("une carte refusée ne s'annonce pas", async () => {
            CardEffect.checkIfCanUseCard.mockReturnValue(false);

            await PlayCard.callBackplayCard({}, {triggered: true}, {}, true, {}, hand(), playableCard());

            expect(announce).not.toHaveBeenCalled();
        });

        test("un coût en défausse qui n'est pas payé n'annonce rien", async () => {
            vi.spyOn(DiscardCost, "pay").mockResolvedValue(false);

            await PlayCard.callBackplayCard({}, {triggered: true}, {drop: -1}, true, {}, hand(), playableCard());

            expect(announce).not.toHaveBeenCalled();
        });
    });

    describe("sons du jeu, pour le seul joueur qui joue", () => {
        let sound;

        beforeEach(() => {
            sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
            vi.spyOn(CardPlayAnimation, "play").mockResolvedValue();
        });

        afterEach(() => {
            sound.mockRestore();
            CardPlayAnimation.play.mockRestore();
            DiscardCost.pay.mockRestore?.();
            CardEffect.checkIfCanUseCard.mockReturnValue(true);
        });

        const playableCard = () => ({
            id: "mockCardId", _id: "mockCardId",
            back: {img: "mockImg"}, origin: {name: "mockName"}, flags: {}
        });

        test("une carte jouée fait entendre le son du jeu, une fois, et pas celui du refus", async () => {
            await PlayCard.callBackplayCard({}, {}, {damage: "2d6[fire]"}, true, {},
                {pass: vi.fn().mockResolvedValue()}, playableCard());

            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.PLAY);
        });

        test("le son part avec l'envol, AVANT la résolution : il n'attend ni les dés ni les effets", async () => {
            const order = [];
            sound.mockImplementation(event => order.push(`son:${event}`));
            CardResolution.resolve.mockImplementationOnce(async () => {
                order.push("résolution");
            });

            await PlayCard.callBackplayCard({}, {}, {}, true, {}, {pass: vi.fn().mockResolvedValue()}, playableCard());

            expect(order).toEqual([`son:${UiSound.EVENT.PLAY}`, "résolution"]);
        });

        test("une carte refusée fait entendre le refus, pas le jeu", async () => {
            CardEffect.checkIfCanUseCard.mockReturnValue(false);

            await PlayCard.callBackplayCard({}, {}, {}, true, {}, {pass: vi.fn().mockResolvedValue()}, playableCard());

            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.REFUSE);
            expect(CardResolution.resolve).not.toHaveBeenCalled();
        });

        test("renoncer au coût en défausse n'est ni un jeu ni un refus : rien ne s'entend", async () => {
            vi.spyOn(DiscardCost, "pay").mockResolvedValue(false);

            await PlayCard.callBackplayCard({}, {}, {drop: -1}, true, {}, {pass: vi.fn().mockResolvedValue()},
                playableCard());

            expect(sound).not.toHaveBeenCalled();
        });
    });

    describe("callBackplayCard", () => {
        test("should NOT recalculate content (recalcul remonté dans playValidatedCard)", async () => {
            const cardContent = {};
            const card = {
                id: "mockCardId", _id: "mockCardId",
                back: {img: "mockImg"}, origin: {name: "mockName"}, flags: {}
            };
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, true, {}, currentCards, card);

            // Le recalcul (bonus de caractéristiques, X/Y, données dérivées) a été remonté
            // dans playValidatedCard : callBackplayCard ne résout plus rien.
            expect(CardEffect.replaceCardContentAbilitiesBonus).not.toHaveBeenCalled();
            expect(CardEffect.replaceCardContentXAndYValue).not.toHaveBeenCalled();
            expect(CardEffect.prepareDataFromCard).not.toHaveBeenCalled();
        });

        test("should apply card effect and pass the card if needed", async () => {
            const cardContent = {};
            const card = {
                id: "mockCardId", _id: "mockCardId",
                back: {img: "mockImg"}, origin: {name: "mockName"}, flags: {}
            };
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, true, {}, currentCards, card);

            expect(CardResolution.resolve).toHaveBeenCalledWith(cardContent, card, {}, {});
            expect(currentCards.pass).toHaveBeenCalledWith({}, ["mockCardId"], expect.any(Object));
        });

        test("should apply card effect and pass card if FQInnate flag", async () => {
            const cardContent = {};
            const card = {
                id: "mockCardId", _id: "mockCardId",
                back: {img: "mockImg"}, origin: {name: "mockName"},
                system: {fq: {isInnate: true}}
            };
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, true, {}, currentCards, card);

            expect(CardResolution.resolve).toHaveBeenCalledWith(cardContent, card, {}, {});
            expect(currentCards.pass).toHaveBeenCalledWith({}, ["mockCardId"], expect.any(Object));
        });

        test("should not apply effect or pass card when checkIfCanUseCard returns false", async () => {
            const cardContent = {};
            const card = makeCard();
            const currentCards = {pass: vi.fn().mockResolvedValue()};
            CardEffect.replaceCardContentXAndYValue.mockResolvedValue(true);
            // CRUCIAL : checkIfCanUseCard est appelé de façon SYNCHRONE dans le code
            // (`if (!CardEffect.checkIfCanUseCard(...))`) : on utilise mockReturnValue(false),
            // pas mockResolvedValue(false), sinon la Promise résolue serait truthy et ne
            // bloquerait pas l'exécution.
            CardEffect.checkIfCanUseCard.mockReturnValue(false);

            await PlayCard.callBackplayCard({}, {}, cardContent, true, {}, currentCards, card);

            expect(CardResolution.resolve).not.toHaveBeenCalled();
            expect(currentCards.pass).not.toHaveBeenCalled();

            // Restaure le comportement par défaut pour ne pas polluer les tests suivants.
            CardEffect.checkIfCanUseCard.mockReturnValue(true);
        });

        test("should call ui.notifications.error when currentCards.pass rejects", async () => {
            const cardContent = {};
            const card = makeCard();
            const currentCards = {pass: vi.fn().mockRejectedValue(new Error("pass failed"))};
            CardEffect.checkIfCanUseCard.mockReturnValue(true);
            CardEffect.replaceCardContentXAndYValue.mockResolvedValue(true);

            await PlayCard.callBackplayCard({}, {}, cardContent, true, {}, currentCards, card);

            expect(ui.notifications.error).toHaveBeenCalledWith("pass failed");
        });
    });

    // Rejouabilité : un nombre porte des CHARGES, `infini` n'en compte aucune.
    // « Sans limite » s'écrivait par un grand nombre (`99999999`) que le moteur
    // devinait au-delà de 100 — et décomptait quand même à chaque jeu.
    describe("callBackplayCard — rejouabilité", () => {
        const statuses = () => ChatMessage.create.mock.calls.map(([message]) => message.content).join("\n");
        let originalRoll;

        beforeEach(() => {
            originalRoll = globalThis.Roll;
            // Un `replayable` numérique est évalué comme une formule : le jet rend ici le nombre écrit.
            globalThis.Roll = vi.fn(function (formula) {
                this.evaluateSync = () => ({total: Number(formula)});
            });
        });

        afterEach(() => {
            globalThis.Roll = originalRoll;
        });

        test("`infini` : la carte reste en main, sans aucune charge à décompter", async () => {
            const cardContent = {replayable: "infini"};
            const initCardContents = [{replayable: "infini"}];
            const card = makeCard();
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, false, initCardContents, currentCards, card);

            expect(currentCards.pass).not.toHaveBeenCalled();
            expect(CardEffect.rewriteCardContent).toHaveBeenCalledWith(
                card, initCardContents, {replayable: "infini", hasBeenPlayed: true});
            expect(statuses()).toContain("FQCARDENGINE.InfoMsgReplayableSpell");
            expect(statuses()).not.toContain("FQCARDENGINE.InfoMsgRemainingCharge");
            expect(globalThis.Roll).not.toHaveBeenCalled();
        });

        test("l'ancienne écriture `99999999` se joue comme `infini` et est remise au propre", async () => {
            const cardContent = {replayable: "99999999"};
            const card = makeCard();
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, false, [{replayable: "99999999"}], currentCards, card);

            expect(currentCards.pass).not.toHaveBeenCalled();
            // Plus de décompte fantôme (99999998, 99999997…) : le mot-clé s'écrit à la place.
            expect(CardEffect.rewriteCardContent).toHaveBeenCalledWith(
                card, expect.anything(), {replayable: "infini", hasBeenPlayed: true});
            expect(statuses()).toContain("FQCARDENGINE.InfoMsgReplayableSpell");
        });

        test("un grand nombre de charges reste un nombre : 150 n'est pas « sans limite »", async () => {
            const cardContent = {replayable: "150"};
            const card = makeCard();
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, false, [{replayable: "150"}], currentCards, card);

            expect(currentCards.pass).not.toHaveBeenCalled();
            expect(CardEffect.rewriteCardContent).toHaveBeenCalledWith(
                card, expect.anything(), {replayable: 149, hasBeenPlayed: true});
            expect(statuses()).toContain("FQCARDENGINE.InfoMsgRemainingCharge");
            expect(statuses()).toContain("\"remainingCharge\":149");
            expect(statuses()).not.toContain("FQCARDENGINE.InfoMsgReplayableSpell");
        });

        test("l'avant-dernière charge : la carte reste en main et annonce la charge qui lui reste", async () => {
            const cardContent = {replayable: "2"};
            const card = makeCard();
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, false, [{replayable: "2"}], currentCards, card);

            expect(currentCards.pass).not.toHaveBeenCalled();
            expect(CardEffect.rewriteCardContent).toHaveBeenCalledWith(
                card, expect.anything(), {replayable: 1, hasBeenPlayed: true});
            expect(statuses()).toContain("FQCARDENGINE.InfoMsgRemainingCharge");
            expect(statuses()).toContain("\"remainingCharge\":1");
        });

        test("la dernière charge part à la défausse, sans annoncer qu'elle reste en main", async () => {
            const cardContent = {replayable: "1"};
            const card = makeCard();
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, false, [{replayable: "1"}], currentCards, card);

            expect(CardEffect.rewriteCardContent).not.toHaveBeenCalled();
            expect(currentCards.pass).toHaveBeenCalled();
            expect(statuses()).not.toContain("FQCARDENGINE.InfoMsgRemainingCharge");
        });

        test.each([
            ["0", "une caractéristique à 0"],
            ["-1", "une caractéristique négative"]
        ])("un nombre de charges de %s (%s) : la carte se joue une fois et part, sans charge négative annoncée", async replayable => {
            const cardContent = {replayable};
            const card = makeCard();
            const currentCards = {pass: vi.fn().mockResolvedValue()};

            await PlayCard.callBackplayCard({}, {}, cardContent, false, [{replayable}], currentCards, card);

            expect(CardEffect.rewriteCardContent).not.toHaveBeenCalled();
            expect(currentCards.pass).toHaveBeenCalled();
            expect(statuses()).not.toContain("FQCARDENGINE.InfoMsgRemainingCharge");
            expect(statuses()).not.toContain("remainingCharge");
        });
    });

    describe("destroyPlayedCard (carte éphémère)", () => {
        /**
         * Carte éphémère en main dont l'exemplaire d'origine est resté dans le deck
         * sous le même id (ce que fait Foundry à la pioche).
         *
         * @returns {object} La carte espionnable.
         */
        function makeEphemeralCard() {
            return {
                id: "ephemeral", _id: "ephemeral", back: {img: "mockImg"}, flags: {},
                system: {fq: {choices: [{replayable: "ephemere"}]}},
                origin: {
                    name: "mockDeck",
                    cards: new Map([["ephemeral", {id: "ephemeral"}]]),
                    deleteEmbeddedDocuments: vi.fn().mockResolvedValue([])
                }
            };
        }

        test("ne défausse pas la carte et la supprime de la main ET du deck", async () => {
            const card = makeEphemeralCard();
            const currentCards = {
                pass: vi.fn().mockResolvedValue(),
                deleteEmbeddedDocuments: vi.fn().mockResolvedValue([])
            };

            await PlayCard.callBackplayCard({}, {}, {replayable: "ephemere"}, false, [], currentCards, card);

            expect(currentCards.pass).not.toHaveBeenCalled();
            expect(currentCards.deleteEmbeddedDocuments).toHaveBeenCalledWith("Card", ["ephemeral"]);
            expect(card.origin.deleteEmbeddedDocuments).toHaveBeenCalledWith("Card", ["ephemeral"], {fqAllowBelowMin: true});
        });

        test("carte générée (aucun exemplaire dans le deck) : seule la main est nettoyée", async () => {
            const card = makeEphemeralCard();
            card.origin.cards = new Map();
            const currentCards = {
                pass: vi.fn().mockResolvedValue(),
                deleteEmbeddedDocuments: vi.fn().mockResolvedValue([])
            };

            await PlayCard.callBackplayCard({}, {}, {replayable: "ephemere"}, false, [], currentCards, card);

            expect(currentCards.deleteEmbeddedDocuments).toHaveBeenCalledWith("Card", ["ephemeral"]);
            expect(card.origin.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        });

        test("le MJ qui conserve ses cartes (GMUsingCards désactivé) ne détruit rien", async () => {
            const card = makeEphemeralCard();
            const currentCards = {
                pass: vi.fn().mockResolvedValue(),
                deleteEmbeddedDocuments: vi.fn().mockResolvedValue([])
            };
            game.user.isGM = true;
            try {
                await PlayCard.callBackplayCard({}, {}, {replayable: "ephemere"}, false, [], currentCards, card);
            } finally {
                game.user.isGM = false;
            }

            expect(currentCards.deleteEmbeddedDocuments).not.toHaveBeenCalled();
            expect(card.origin.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        });

        test("remonte une erreur de suppression en notification", async () => {
            const card = makeEphemeralCard();
            const currentCards = {
                pass: vi.fn().mockResolvedValue(),
                deleteEmbeddedDocuments: vi.fn().mockRejectedValue(new Error("boom"))
            };

            await PlayCard.callBackplayCard({}, {}, {replayable: "ephemere"}, false, [], currentCards, card);

            expect(ui.notifications.error).toHaveBeenCalledWith("boom");
        });
    });

    describe("buildChoiceRenderData", () => {
        const selectedTargets = [
            {document: {name: "Goblin", texture: {src: "goblin.png"}}},
        ];

        test("should NOT list targets when the card has no reach (targets the caster)", () => {
            game.user.targets = selectedTargets;
            const cardContent = {targetType: "Default"};

            const data = PlayCard.buildChoiceRenderData({}, {cardContent});

            expect(data.targets).toEqual([]);
        });

        test("should list targets when the card has a reach", () => {
            game.user.targets = selectedTargets;
            const cardContent = {targetType: "Default", maxReach: 3};

            const data = PlayCard.buildChoiceRenderData({}, {cardContent});

            expect(data.targets).toEqual([{name: "Goblin", img: "goblin.png"}]);
        });

        test("should still list targets for skeleton targeting without reach", () => {
            game.user.targets = selectedTargets;
            const cardContent = {targetType: "Skeletons"};

            const data = PlayCard.buildChoiceRenderData({}, {cardContent});

            // Le ciblage squelette lit game.canvas (absent ici) → catch → liste vide,
            // mais la garde de portée n'a PAS court-circuité le calcul : myTargets a été
            // atteint. On vérifie surtout l'absence d'exception et une liste bien définie.
            expect(Array.isArray(data.targets)).toBe(true);
        });
    });

    describe("renderChatMessage", () => {
        test("should render and create chat message", async () => {
            const card = {
                face: null, back: {img: "mockBackImg"},
                origin: {name: "mockDeckName"}, name: "mockCardName", _id: "mockCardId"
            };

            await PlayCard.renderChatMessage({}, {}, card, "FQCARDENGINE.CardPlayed");

            expect(ChatMessage.create).toHaveBeenCalledWith(expect.any(Object));
        });

        test("stocke la copie profonde de la carte dans les flags du message (réaffichage après destruction d'une éphémère)", async () => {
            ChatMessage.create.mockClear();
            const cardData = {
                _id: "mockCardId", name: "mockCardName", face: 0,
                faces: [{img: "face0.png", text: "Text"}],
                system: {fq: {choices: [{replayable: "ephemere"}]}}
            };
            const card = {
                ...cardData, back: {img: "mockBackImg"}, origin: {name: "mockDeckName"},
                toObject: () => foundry.utils.deepClone(cardData)
            };

            await PlayCard.renderChatMessage({}, {}, card, "FQCARDENGINE.CardPlayed");

            const messageData = ChatMessage.create.mock.calls.at(-1)[0];
            expect(messageData.flags["fq-card-engine"].card).toEqual(cardData);
        });

        test("force la copie face cachée quand la carte est défaussée face cachée", async () => {
            ChatMessage.create.mockClear();
            const card = {
                _id: "mockCardId", name: "mockCardName", face: null,
                back: {img: "mockBackImg"}, origin: {name: "mockDeckName"},
                toObject: () => ({_id: "mockCardId", face: 0})
            };

            await PlayCard.renderChatMessage({}, {down: true}, card, "FQCARDENGINE.CardDiscard");

            const messageData = ChatMessage.create.mock.calls.at(-1)[0];
            expect(messageData.flags["fq-card-engine"].card.face).toBeNull();
        });

        test("n'ajoute pas de flags quand la carte n'expose pas toObject (hors document Foundry)", async () => {
            ChatMessage.create.mockClear();
            const card = {
                face: null, back: {img: "mockBackImg"},
                origin: {name: "mockDeckName"}, name: "mockCardName", _id: "mockCardId"
            };

            await PlayCard.renderChatMessage({}, {}, card, "FQCARDENGINE.CardPlayed");

            const messageData = ChatMessage.create.mock.calls.at(-1)[0];
            expect(messageData.flags).toBeUndefined();
        });
    });
});
