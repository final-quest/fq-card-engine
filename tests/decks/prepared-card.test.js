import {beforeEach, describe, expect, test, vi} from "vitest";
import fs from "fs";
import path from "path";

// ─── Mocks requis par tests/decks/play-harness.js (vi.mock est hissé PAR FICHIER,
// voir le commentaire JSDoc en tête de play-harness.js pour la liste canonique) ──
vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));
vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({socket: {executeAsGM: vi.fn()}}));

globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};

const {mountWorld, ensureEngineLoaded, connectHarnessUser} = await import("./play-harness.js");
const {installDeterministicRoll} = await import("./deterministic-roll.js");
const {default: PreparedCard} = await import("../../src/domain/engine/prepared-card.js");
const {default: Constants, PREPARED_FLAG} = await import("../../src/domain/constants.js");
const {default: TradingCards, HAND_TYPE} = await import("../../src/domain/trading/trading-cards.js");

/**
 * CARTE RÉACTIVE PRÉPARÉE — à son propre tour, un joueur ne peut pas jouer une
 * carte réactive : il l'ARME. Le moteur la joue ensuite seul, hors de son tour,
 * au moment même où le halo orange de la main se serait allumé.
 *
 * Le déclenchement est piloté directement sur `PreparedCard.triggerPreparedCards`,
 * la façade de jeu étant espionnée pour caractériser la décision (déclencher /
 * attendre / désarmer) sans rejouer tout le pipeline — le JEU lui-même est déjà
 * couvert par les tests de deck qui passent par le vrai `playValidatedCard`.
 */

const DECKS_DIR = path.join(process.cwd(), "packs", "_source", "decks-pattern-fq8");
const worldFixture = JSON.parse(fs.readFileSync(path.join(process.cwd(), "tests", "decks", "world-fixture.json"), "utf-8"));

/**
 * Tous les choix réactifs livrés par les decks du dépôt, découverts par balayage.
 *
 * Jamais par nom de carte : les classes livrées par ce module changent selon le
 * découpage public/étendu, et un nom en dur casse à chaque déplacement de contenu.
 *
 * @returns {Array<{deckFile: string, cardName: string, choice: object}>} Les choix réactifs.
 */
function reactiveChoicesFromDecks() {
    const out = [];
    for (const deckFile of fs.readdirSync(DECKS_DIR).filter(name => name.endsWith(".json"))) {
        const deck = JSON.parse(fs.readFileSync(path.join(DECKS_DIR, deckFile), "utf-8"));
        for (const card of deck.cards ?? []) {
            for (const choice of card.system?.fq?.choices ?? []) {
                if (choice.reactive) {
                    out.push({deckFile, cardName: card.name, choice});
                }
            }
        }
    }
    return out;
}

/**
 * Surcharges de monde plaçant le combat sur le tour de QUELQU'UN D'AUTRE : la
 * seule situation où une carte préparée peut se déclencher.
 *
 * @param {object} [overrides] - Surcharges du combat (round, combattant, logs).
 *
 * @returns {object} Les surcharges `world` de combat.
 */
function otherTurnWorld(overrides = {}) {
    return {
        combat: {
            round: 2,
            combatant: {actor: {id: worldFixture.target.actorId}},
            combatants: [],
            flags: {fq: {logs: []}},
            ...overrides
        }
    };
}

/**
 * Carte réactive synthétique, armée ou non : un unique choix réactif au coût de
 * mana demandé, sans portée ni effet — le déclenchement n'a besoin que de la
 * réactivité, des conditions et du coût.
 *
 * @param {object}  [options] - La forme de la carte.
 * @param {string}  [options.mana="-1"] - Le coût en mana du choix.
 * @param {object[]} [options.customEvals=[]] - Les conditions du choix.
 * @param {boolean} [options.prepared=true] - Si la carte porte une préparation.
 * @param {object}  [options.fd] - L'instantané de formulaire de la préparation.
 *
 * @returns {object} La carte, sous la forme attendue par `triggerPreparedCards`.
 */
function fakeReactiveCard({mana = "-1", customEvals = [], prepared = true, fd = {}} = {}) {
    const preparation = {fd: {nameContent: "", XXX: 1, YYY: 1, ...fd}, toId: worldFixture.discardPile.id};
    return {
        id: "prepared-card",
        name: "FQCARDTITLE.Riposte",
        flags: prepared ? {"fq-card-engine": {[PREPARED_FLAG]: preparation}} : {},
        system: {fq: {choices: [{name: "", mana, reactive: true, replayable: "", customEvals}]}},
        setFlag: vi.fn().mockResolvedValue(null),
        unsetFlag: vi.fn().mockResolvedValue(null)
    };
}

/**
 * Monte un monde de combat hors du tour du joueur et branche sa main et sa pile
 * de défausse sur les cartes fournies, comme les résoudrait `TradingCards.getFirstDeck`.
 *
 * @param {object[]} handCards  - Les cartes de la main du porteur.
 * @param {object}   [overrides] - Surcharges de monde supplémentaires.
 *
 * @returns {{hand: object, pile: object, playSpy: import("vitest").Mock}} La main, la pile et l'espion de jeu.
 */
function mountPreparedTurn(handCards, overrides = {}) {
    mountWorld({...otherTurnWorld(), ...overrides});
    installDeterministicRoll();

    // La main appartient au PERSONNAGE : c'est elle qui le rend jouable, donc
    // candidat au déclenchement de ses cartes armées.
    connectHarnessUser();
    const actor = globalThis.game.user.character;
    const hand = {
        id: "prepared-hand", cards: handCards, pass: vi.fn().mockResolvedValue([]),
        system: {fq: {type: HAND_TYPE, owner: actor.id}}
    };
    const pile = {id: worldFixture.discardPile.id};
    globalThis.game.cards = [...globalThis.game.cards, hand];
    vi.spyOn(TradingCards, "getFirstDeck").mockImplementation((_actorId, type) => type === HAND_TYPE ? hand : pile);
    globalThis.game.cards.get = vi.fn(id => id === pile.id ? pile : undefined);

    const playSpy = vi.fn().mockResolvedValue(null);
    globalThis.FqCardEngineModule.playValidatedCard = playSpy;

    return {hand, pile, playSpy};
}

describe("Carte réactive préparée — ce qui peut être armé", () => {
    beforeEach(async () => {
        await ensureEngineLoaded();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    test("au moins un choix réactif du dépôt est préparable", () => {
        // Le dépôt doit livrer de quoi armer une réaction : sans cela la
        // fonctionnalité serait morte pour le joueur, quel que soit le découpage.
        const reactive = reactiveChoicesFromDecks();
        expect(reactive.length).toBeGreaterThan(0);

        const preparable = reactive.filter(entry => PreparedCard.isPreparable(entry.choice));

        expect(preparable.length).toBeGreaterThan(0);
    });

    test("le message de préparation dit sur qui la carte se jouera", async () => {
        const card = fakeReactiveCard({prepared: false});
        Object.assign(card.system.fq.choices[0], {name: "contre", minReach: "1", maxReach: "8", damage: "2"});
        mountPreparedTurn([card]);
        const messages = [];
        globalThis.ChatMessage.create = vi.fn(message => messages.push(message));

        await PreparedCard.prepare(card, {nameContent: "contre"}, {id: worldFixture.discardPile.id});

        expect(card.setFlag).toHaveBeenCalledWith("fq-card-engine", PREPARED_FLAG,
            {fd: {nameContent: "contre"}, toId: worldFixture.discardPile.id});
        expect(messages).toHaveLength(1);
        expect(messages[0].content).toContain("FQCARDENGINE.InfoMsgCardPrepared");
        expect(messages[0].content).toContain("FQCARDENGINE.PreparedTargetsEnemies");
    });

    test("un choix non réactif ne l'est pas", () => {
        expect(PreparedCard.isPreparable({reactive: false})).toBe(false);
    });

    test("un choix réactif à ciblage acquis au jeu (zone, adjacent, combat) ne l'est pas", () => {
        expect(PreparedCard.isPreparable({reactive: true, targetType: "Zone"})).toBe(false);
        expect(PreparedCard.isPreparable({reactive: true, targetType: "Adjacent"})).toBe(false);
        expect(PreparedCard.isPreparable({reactive: true, targetType: "CombatEnemies"})).toBe(false);
    });
});

describe("Carte réactive préparée — déclenchement automatique", () => {
    beforeEach(async () => {
        await ensureEngineLoaded();
        vi.restoreAllMocks();
        vi.clearAllMocks();
    });

    test("joue la carte armée dès que ses conditions sont réunies, avec le choix et les variables préparés", async () => {
        const card = fakeReactiveCard({fd: {XXX: 3}});
        const {hand, pile, playSpy} = mountPreparedTurn([card]);

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).toHaveBeenCalledTimes(1);
        const [to, fd, cardContent, ctx] = playSpy.mock.calls[0];
        expect(to).toBe(pile);
        expect(ctx.currentCards).toBe(hand);
        expect(fd.XXX).toBe(3);
        expect(cardContent.reactive).toBe(true);
        expect(ctx.card).toBe(card);
        // La carte est désarmée AVANT le jeu : elle ne se déclenche qu'une fois.
        expect(card.unsetFlag).toHaveBeenCalledWith("fq-card-engine", PREPARED_FLAG);
    });

    test("entre dans le jeu marquée comme déclenchée, sans toucher à l'instantané de sa préparation", async () => {
        const card = fakeReactiveCard({fd: {XXX: 3}});
        const {pile, playSpy} = mountPreparedTurn([card]);
        const snapshot = PreparedCard.getPreparation(card).fd;

        await PreparedCard.triggerPreparedCards();

        // C'est cette marque qui fait révéler la carte à la table au lieu de l'envoyer de la main.
        expect(playSpy.mock.calls[0][1]).toEqual({...snapshot, to: pile.id, triggered: true});
        expect(snapshot.triggered).toBeUndefined();
    });

    test("ne fait rien pendant le tour du porteur — aucune condition n'y est évaluée", async () => {
        const card = fakeReactiveCard();
        const {playSpy} = mountPreparedTurn([card], {
            combat: {
                round: 2,
                combatant: {actor: {id: worldFixture.character.id}},
                combatants: [],
                flags: {fq: {logs: []}}
            }
        });

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).not.toHaveBeenCalled();
        expect(card.unsetFlag).not.toHaveBeenCalled();
    });

    test("laisse la carte armée tant que ses conditions ne sont pas réunies", async () => {
        const card = fakeReactiveCard({customEvals: [{script: "false", errorMessages: []}]});
        const {playSpy} = mountPreparedTurn([card]);

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).not.toHaveBeenCalled();
        expect(card.unsetFlag).not.toHaveBeenCalled();
    });

    describe("une carte qui répond à des dégâts subis", () => {
        const TOOK_DAMAGE = [{script: "FqCardEngineModule.cond.tookDamageThisRound()", errorMessages: []}];

        /**
         * Combat au round 2, dans l'ordre : l'ennemi (tour 0), le porteur (tour 1),
         * un troisième combattant (tour 2). C'est le tour du troisième — le porteur
         * vient de jouer le sien —, et l'ennemi a blessé le porteur au tour donné.
         *
         * @param {number} hitTurn - Le tour du round 2 où le porteur a été blessé.
         *
         * @returns {object} Les surcharges `world` de combat.
         */
        function woundedAt(hitTurn) {
            return otherTurnWorld({
                round: 2,
                turn: 2,
                combatant: {actor: {id: "third-actor"}},
                turns: [
                    {actorId: worldFixture.target.actorId},
                    {actorId: worldFixture.character.id},
                    {actorId: "third-actor"}
                ],
                flags: {fq: {logs: [{
                    actorId: worldFixture.target.actorId,
                    targetsId: [worldFixture.character.id],
                    round: 2,
                    turn: hitTurn,
                    resultArray: {0: {type: "damageFQ", value: 5, targetTokenId: worldFixture.myToken.tokenId}},
                    cardContent: {}
                }]}}
            });
        }

        test("reste armée après le tour du porteur si la blessure date d'AVANT ce tour", async () => {
            const card = fakeReactiveCard({customEvals: TOOK_DAMAGE});
            const {playSpy} = mountPreparedTurn([card], woundedAt(0));

            await PreparedCard.triggerPreparedCards();

            expect(playSpy).not.toHaveBeenCalled();
            expect(card.unsetFlag).not.toHaveBeenCalled();
        });

        test("part dès qu'une blessure arrive APRÈS le tour du porteur", async () => {
            const card = fakeReactiveCard({customEvals: TOOK_DAMAGE});
            const {playSpy} = mountPreparedTurn([card], woundedAt(2));

            await PreparedCard.triggerPreparedCards();

            expect(playSpy).toHaveBeenCalledTimes(1);
        });
    });

    test("laisse la carte armée quand le coût n'est pas payable, sans rien publier", async () => {
        const card = fakeReactiveCard({mana: "-99"});
        const {playSpy} = mountPreparedTurn([card]);
        const messages = [];
        globalThis.ChatMessage.create = vi.fn(message => messages.push(message));

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).not.toHaveBeenCalled();
        expect(card.unsetFlag).not.toHaveBeenCalled();
        expect(messages).toHaveLength(0);
    });

    test("ignore les cartes non armées", async () => {
        const card = fakeReactiveCard({prepared: false});
        const {playSpy} = mountPreparedTurn([card]);

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).not.toHaveBeenCalled();
    });

    test("désarme une carte dont le choix n'est plus préparable", async () => {
        const card = fakeReactiveCard();
        card.system.fq.choices[0].reactive = false;
        const {playSpy} = mountPreparedTurn([card]);

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).not.toHaveBeenCalled();
        expect(card.unsetFlag).toHaveBeenCalledWith("fq-card-engine", PREPARED_FLAG);
    });

    /**
     * Place le porteur et un ennemi dans le combat du monde monté, sur la même
     * ligne, à `cells` cases l'un de l'autre.
     *
     * @param {number} cells - La distance entre eux, en cases.
     *
     * @returns {object} Le placeable de l'ennemi.
     */
    function addEnemyAt(cells) {
        const me = globalThis.game.canvas.scene.tokens.find(t => t.id === worldFixture.myToken.tokenId);
        me.disposition = 1;
        const document = {
            id: "enemy-token", disposition: -1, hidden: false,
            x: me.x + cells * worldFixture.gridSize, y: me.y, width: 1, height: 1
        };
        const enemy = {id: document.id, document, actor: {system: {attributes: {hp: {value: 5, max: 5}}}}};
        document.object = enemy;
        globalThis.game.combat.combatants = [{token: me}, {token: document}];
        return enemy;
    }

    test("une carte à portée se joue sur l'ennemi que le moteur choisit, sans toucher à la sélection du joueur", async () => {
        const card = fakeReactiveCard();
        Object.assign(card.system.fq.choices[0], {minReach: "1", maxReach: "8", damage: "2"});
        const {playSpy} = mountPreparedTurn([card]);
        const enemy = addEnemyAt(3);
        const selection = [...globalThis.game.user.targets];
        let seen;
        playSpy.mockImplementation(async () => {
            seen = Constants.currentTargets;
        });

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).toHaveBeenCalledTimes(1);
        expect(seen).toEqual([enemy]);
        expect([...globalThis.game.user.targets]).toEqual(selection);
        expect(Constants.currentTargets).toEqual(selection);
    });

    test("une carte à portée sans ennemi à portée reste armée, quelle que soit la sélection du joueur", async () => {
        const card = fakeReactiveCard();
        Object.assign(card.system.fq.choices[0], {minReach: "1", maxReach: "2", damage: "2"});
        const {playSpy} = mountPreparedTurn([card]);
        addEnemyAt(6);

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).not.toHaveBeenCalled();
        expect(card.unsetFlag).not.toHaveBeenCalled();
    });

    describe("plusieurs cartes armées prêtes au même instant", () => {

        /**
         * Deux cartes armées distinctes, de même forme.
         *
         * @param {object} [shape] - La forme commune (cf. `fakeReactiveCard`).
         *
         * @returns {object[]} Les deux cartes.
         */
        function twoCards(shape) {
            return ["first", "second"].map(id => Object.assign(fakeReactiveCard(shape), {id}));
        }

        test("partent toutes, dans l'ordre de la main, même si le tour revient au porteur pendant le premier jeu", async () => {
            const [first, second] = twoCards();
            const {playSpy} = mountPreparedTurn([first, second]);
            // Le premier jeu dure : le combattant en cours finit son tour avant la fin.
            playSpy.mockImplementationOnce(async () => {
                globalThis.game.combat.combatant = {actor: {id: worldFixture.character.id}};
            });

            await PreparedCard.triggerPreparedCards();

            expect(playSpy.mock.calls.map(([, fd, , ctx]) => [ctx.card.id, fd.triggered]))
                .toEqual([["first", true], ["second", true]]);
            expect(second.unsetFlag).toHaveBeenCalledWith("fq-card-engine", PREPARED_FLAG);
        });

        test("la suivante reste armée, sans un mot, si le premier jeu a vidé la réserve qui la paie", async () => {
            const [first, second] = twoCards();
            const {playSpy} = mountPreparedTurn([first, second]);
            const messages = [];
            globalThis.ChatMessage.create = vi.fn(message => messages.push(message));
            playSpy.mockImplementationOnce(async () => {
                globalThis.game.user.character.system.fq.mana.value = 0;
            });

            await PreparedCard.triggerPreparedCards();

            expect(playSpy).toHaveBeenCalledTimes(1);
            expect(second.unsetFlag).not.toHaveBeenCalled();
            expect(messages).toHaveLength(0);
        });

        test("la suivante reste armée si l'ennemi qu'elle visait est tombé au premier jeu", async () => {
            const [first, second] = twoCards();
            for (const card of [first, second]) {
                Object.assign(card.system.fq.choices[0], {minReach: "1", maxReach: "8", damage: "2"});
            }
            const {playSpy} = mountPreparedTurn([first, second]);
            const enemy = addEnemyAt(3);
            playSpy.mockImplementationOnce(async () => {
                enemy.actor.system.attributes.hp.value = 0;
            });

            await PreparedCard.triggerPreparedCards();

            expect(playSpy).toHaveBeenCalledTimes(1);
            expect(second.unsetFlag).not.toHaveBeenCalled();
        });

        test("une carte désarmée pendant le premier jeu n'est pas jouée", async () => {
            const [first, second] = twoCards();
            const {playSpy} = mountPreparedTurn([first, second]);
            playSpy.mockImplementationOnce(async () => {
                second.flags = {};
            });

            await PreparedCard.triggerPreparedCards();

            expect(playSpy).toHaveBeenCalledTimes(1);
        });

        test("une carte sortie de la main pendant le premier jeu n'est pas jouée", async () => {
            const [first, second] = twoCards();
            const {hand, playSpy} = mountPreparedTurn([first, second]);
            playSpy.mockImplementationOnce(async () => {
                hand.cards = [first];
            });

            await PreparedCard.triggerPreparedCards();

            expect(playSpy).toHaveBeenCalledTimes(1);
        });
    });

    test("ne déclenche rien hors combat", async () => {
        const card = fakeReactiveCard();
        const {playSpy} = mountPreparedTurn([card], {combat: null});

        await PreparedCard.triggerPreparedCards();

        expect(playSpy).not.toHaveBeenCalled();
    });
});
