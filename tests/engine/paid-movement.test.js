import {beforeEach, describe, expect, it, vi} from "vitest";
import PaidMovement, {EVALUATE_HOOK, PAID_MOVEMENT_SETTING} from "../../src/domain/engine/paid-movement.js";
import ResourceHandler from "../../src/domain/engine/shared/resource-handler.js";

const MODULE = "fq-card-engine";
const USER_ID = "mover";

/**
 * Déplacement payant : quand le moteur rachète un blocage de vitesse de
 * fq-restrain-movement, ce qu'il facture au fil d'un tour, et quand les points
 * d'action sont réellement prélevés.
 */

/**
 * Monte le monde du test : un jeton et son acteur au tour de combat en cours,
 * sur une scène dont la case vaut 5 pieds, réglage actif.
 *
 * @param {object}  [options]              - Les variations du monde.
 * @param {number}  [options.action=3]     - Les points d'action courants de l'acteur.
 * @param {?object} [options.ledger=null]  - Le compte déjà tenu sur le jeton.
 * @param {boolean} [options.enabled=true] - L'état du réglage de monde.
 *
 * @returns {object} Les pièces du monde (acteur, jeton).
 */
function mountWorld({action = 3, ledger = null, enabled = true} = {}) {
    const actor = {
        id: "hero", _id: "hero", name: "Héros",
        system: {fq: {action: {value: action, max: 3}}},
        update: vi.fn()
    };
    const token = {
        id: "token1", actor,
        getFlag: vi.fn((mod, key) => mod === MODULE && key === "paidMovement" ? ledger : undefined)
    };

    globalThis.game.canvas = {scene: {grid: {distance: 5}}};
    globalThis.game.user.id = USER_ID;
    globalThis.game.combat = {id: "combat1", round: 2, turn: 1, combatant: {actor}};
    globalThis.game.settings.get = vi.fn((mod, key) =>
        mod === MODULE && key === PAID_MOVEMENT_SETTING ? enabled : undefined);

    return {actor, token};
}

/**
 * Une décision de fq-restrain-movement bloquée pour dépassement de vitesse.
 *
 * @param {object} token       - Le jeton déplacé.
 * @param {number} travelled   - La distance cumulée du tour, en pieds.
 * @param {object} [overrides] - Les champs de la décision à remplacer.
 *
 * @returns {object} La décision.
 */
function blocked(token, travelled, overrides = {}) {
    return {
        allowed: false,
        rule: "distance",
        reason: {key: "FQRESTRAIN.notifications.distanceBlocked", data: {speed: "30 ft"}},
        overrun: {action: "walk", limit: 30, travelled, units: "ft"},
        tokenDocument: token,
        ...overrides
    };
}

describe("PaidMovement", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: MODULE};
    });

    it("écoute le hook de décision de fq-restrain-movement sous son nom publié", () => {
        expect(EVALUATE_HOOK).toBe("fq-restrain-movement.evaluate");
    });

    describe("isEnabled", () => {
        it("reflète le réglage de monde", () => {
            mountWorld({enabled: true});
            expect(PaidMovement.isEnabled).toBe(true);
            mountWorld({enabled: false});
            expect(PaidMovement.isEnabled).toBe(false);
        });
    });

    describe("onEvaluate", () => {
        it("lève le blocage et inscrit 1 point d'action par case au-delà de la vitesse", () => {
            const {token} = mountWorld({action: 3});
            const decision = blocked(token, 40);
            const changes = {x: 100};
            const options = {};

            PaidMovement.onEvaluate(decision, changes, options);

            expect(decision.allowed).toBe(true);
            expect(decision.reason).toBeUndefined();
            expect(options[MODULE].paidMovement).toBe(2);
            expect(changes.flags[MODULE].paidMovement).toEqual({
                combat: "combat1", round: 2, turn: 1, paid: 2
            });
        });

        it("ne prélève rien avant que le déplacement soit écrit", () => {
            const {actor, token} = mountWorld();

            PaidMovement.onEvaluate(blocked(token, 40), {}, {});

            expect(actor.update).not.toHaveBeenCalled();
        });

        it("compte toute case entamée", () => {
            const {token} = mountWorld();
            const options = {};

            PaidMovement.onEvaluate(blocked(token, 37.5), {}, options);

            expect(options[MODULE].paidMovement).toBe(2);
        });

        it("ne facture pas une case de plus pour un écart d'arrondi", () => {
            const {token} = mountWorld();
            const options = {};

            PaidMovement.onEvaluate(blocked(token, 40.0000000001), {}, options);

            expect(options[MODULE].paidMovement).toBe(2);
        });

        it("ouvre jusqu'au double de la vitesse, borne comprise", () => {
            const {token} = mountWorld({action: 6});
            const decision = blocked(token, 60);
            const options = {};

            PaidMovement.onEvaluate(decision, {}, options);

            expect(decision.allowed).toBe(true);
            expect(options[MODULE].paidMovement).toBe(6);
        });

        it("laisse bloqué au-delà du double, avec le motif de fq-restrain-movement", () => {
            const {token} = mountWorld({action: 99});
            const decision = blocked(token, 65);
            const options = {};

            PaidMovement.onEvaluate(decision, {}, options);

            expect(decision.allowed).toBe(false);
            expect(decision.reason.key).toBe("FQRESTRAIN.notifications.distanceBlocked");
            expect(options).toEqual({});
        });

        it("ne facture que les cases que le jeton n'a pas déjà payées ce tour", () => {
            const {token} = mountWorld({
                action: 1, ledger: {combat: "combat1", round: 2, turn: 1, paid: 2}
            });
            const changes = {};
            const options = {};

            PaidMovement.onEvaluate(blocked(token, 45), changes, options);

            expect(options[MODULE].paidMovement).toBe(1);
            expect(changes.flags[MODULE].paidMovement.paid).toBe(3);
        });

        it("laisse passer sans rien inscrire un trajet déjà payé", () => {
            const {token} = mountWorld({
                action: 0, ledger: {combat: "combat1", round: 2, turn: 1, paid: 3}
            });
            const decision = blocked(token, 40);
            const changes = {};
            const options = {};

            PaidMovement.onEvaluate(decision, changes, options);

            expect(decision.allowed).toBe(true);
            expect(changes).toEqual({});
            expect(options).toEqual({});
        });

        it.each([
            ["d'un autre round", {combat: "combat1", round: 1, turn: 1, paid: 2}],
            ["d'un autre tour", {combat: "combat1", round: 2, turn: 0, paid: 2}],
            ["d'un autre combat", {combat: "ancien", round: 2, turn: 1, paid: 2}],
        ])("ignore un compte %s", (_label, ledger) => {
            const {token} = mountWorld({ledger});
            const options = {};

            PaidMovement.onEvaluate(blocked(token, 40), {}, options);

            expect(options[MODULE].paidMovement).toBe(2);
        });

        it("laisse bloqué, avec son propre motif, l'acteur qui ne peut pas payer", () => {
            const {actor, token} = mountWorld({action: 1});
            const decision = blocked(token, 40);
            const changes = {};
            const options = {};

            PaidMovement.onEvaluate(decision, changes, options);

            expect(decision.allowed).toBe(false);
            expect(decision.reason).toEqual({
                key: "FQCARDENGINE.WarningMsgNotEnoughActionToMove",
                data: {count: 2, current: 1}
            });
            expect(Hooks.callAll).toHaveBeenCalledWith(ResourceHandler.COST_REFUSED_HOOK, actor, "action");
            expect(changes).toEqual({});
            expect(options).toEqual({});
        });

        it("garde les drapeaux et les options que la mise à jour portait déjà", () => {
            const {token} = mountWorld();
            const changes = {flags: {autre: {a: 1}, [MODULE]: {gardé: true}}};
            const options = {[MODULE]: {play: "p1"}};

            PaidMovement.onEvaluate(blocked(token, 35), changes, options);

            expect(changes.flags.autre).toEqual({a: 1});
            expect(changes.flags[MODULE].gardé).toBe(true);
            expect(options[MODULE].play).toBe("p1");
            expect(options[MODULE].paidMovement).toBe(1);
        });

        it.each([
            ["le réglage est éteint", {enabled: false}, {}],
            ["le déplacement est autorisé", {}, {allowed: true}],
            ["une autre règle a bloqué", {}, {rule: "turn"}],
            ["la décision ne porte aucun relevé", {}, {overrun: undefined}],
            ["l'acteur est immobile dans ce mode", {},
                {overrun: {action: "burrow", limit: 0, travelled: 5, units: "ft"}}],
        ])("ne touche à rien quand %s", (_label, world, overrides) => {
            const {token} = mountWorld(world);
            const decision = blocked(token, 40, overrides);
            const before = {...decision};
            const changes = {};
            const options = {};

            PaidMovement.onEvaluate(decision, changes, options);

            expect(decision).toEqual(before);
            expect(changes).toEqual({});
            expect(options).toEqual({});
        });

        it("ne touche à rien pour un acteur sans réserve de points d'action", () => {
            const {actor, token} = mountWorld();
            actor.system = {};
            const decision = blocked(token, 40);

            PaidMovement.onEvaluate(decision, {}, {});

            expect(decision.allowed).toBe(false);
            expect(decision.reason.key).toBe("FQRESTRAIN.notifications.distanceBlocked");
        });

        it("ne touche à rien sur une scène sans taille de case", () => {
            const {token} = mountWorld();
            globalThis.game.canvas.scene = null;
            const decision = blocked(token, 40);

            PaidMovement.onEvaluate(decision, {}, {});

            expect(decision.allowed).toBe(false);
        });
    });

    describe("onUpdateToken", () => {
        it("prélève la somme inscrite et l'annonce au fil", () => {
            const {actor, token} = mountWorld({action: 3});

            PaidMovement.onUpdateToken(token, {[MODULE]: {paidMovement: 2}}, USER_ID);

            expect(actor.update).toHaveBeenCalledWith({"system.fq.action.value": 1});
            expect(game.i18n.format).toHaveBeenCalledWith("FQCARDENGINE.InfoMsgPaidMovement", {count: 2});
            expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        });

        it("ne prélève que chez celui qui a déplacé le jeton", () => {
            const {actor, token} = mountWorld();

            PaidMovement.onUpdateToken(token, {[MODULE]: {paidMovement: 2}}, "quelquUnDAutre");

            expect(actor.update).not.toHaveBeenCalled();
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });

        it("ignore une mise à jour de jeton qui ne porte aucune somme", () => {
            const {actor, token} = mountWorld();

            PaidMovement.onUpdateToken(token, {}, USER_ID);
            PaidMovement.onUpdateToken(token, {[MODULE]: {play: "p1"}}, USER_ID);

            expect(actor.update).not.toHaveBeenCalled();
        });
    });

    it("enchaîne décision puis écriture : deux cases payées, deux points d'action en moins", () => {
        const {actor, token} = mountWorld({action: 3});
        const decision = blocked(token, 40);
        const options = {};

        PaidMovement.onEvaluate(decision, {}, options);
        PaidMovement.onUpdateToken(token, options, USER_ID);

        expect(decision.allowed).toBe(true);
        expect(actor.update).toHaveBeenCalledWith({"system.fq.action.value": 1});
    });
});
