import {beforeEach, describe, expect, it, vi} from "vitest";
import PlayerActions from "../../src/domain/interface/player-actions.js";
import WeaponDamage from "../../src/domain/engine/roll/weapon-damage.js";
import ActorContext from "../../src/domain/actor-context.js";
import SpellbookWindow from "../../src/domain/interface/window/spellbook-window.js";

/**
 * Gestes de jeu partagés par les macros de joueur et par la barre d'actions
 * (`src/domain/interface/player-actions.js`).
 *
 * Ce que ces tests verrouillent, et pourquoi :
 *
 * — Chaque geste qui peut être refusé rend son MOTIF en silence, et le geste
 *   lui-même publie ce même motif : un bouton grisé et la macro qui refuse ne
 *   peuvent pas se contredire.
 * — L'attaque à l'arme se grise dans l'ordre où le moteur la refuserait : pas de
 *   personnage, pas d'arme du type, hors de son tour, réserve insuffisante.
 */

/**
 * Une arme équipée, pourvue d'une activité et d'un coût FQ.
 *
 * @param {string} category - La catégorie dnd5e (`simpleM`, `simpleR`…).
 * @param {object} [fq]     - Ses coûts FQ.
 *
 * @returns {object} L'arme.
 */
function weapon(category, fq = {action: -10, mana: 0, zeal: 0, hp: 0}) {
    return {
        type: "weapon", name: "Rapière", img: "rapier.webp",
        system: {equipped: true, type: {value: category}, fq, activities: {size: 1}}
    };
}

/**
 * Un personnage que l'utilisateur possède.
 *
 * @param {object} [options]        - Ce qui le distingue.
 * @param {object[]} [options.items] - Ses objets.
 * @param {number} [options.action]  - Ses points d'action.
 *
 * @returns {object} L'acteur.
 */
function makeActor({items = [], action = 10} = {}) {
    return {
        id: "hero", name: "Ayla", isOwner: true, items,
        system: {
            attributes: {hp: {value: 10}},
            fq: {action: {value: action, max: 12}, mana: {value: 0}, zeal: {value: 0}}
        },
        update: vi.fn(),
        sheet: {render: vi.fn()}
    };
}

beforeEach(() => {
    game.i18n.localize = vi.fn(key => key);
    game.i18n.format = vi.fn(key => key);
    game.combat = undefined;
    game.combats = [];
    game.user = {isGM: false, character: undefined};
    ActorContext.focus(null);
    globalThis.ChatMessage = {create: vi.fn(), getSpeaker: vi.fn(() => ({}))};
});

describe("actor — le personnage visé par un geste", () => {
    it("en combat, rend le combattant courant s'il appartient à l'utilisateur", () => {
        const actor = makeActor();
        game.combat = {started: true, combatant: {actor}};

        expect(PlayerActions.actor()).toBe(actor);
        expect(ui.notifications.warn).not.toHaveBeenCalled();
    });

    it("en combat, avertit quand le tour n'est pas celui d'un de ses personnages", () => {
        game.combat = {started: true, combatant: {actor: {isOwner: false}}};

        expect(PlayerActions.actor()).toBeUndefined();
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningNoOwnedActorInTurn");
    });

    it("hors combat, rend le personnage attitré, faute de barre pour en désigner un", () => {
        const actor = makeActor();
        game.user.character = actor;

        expect(PlayerActions.actor()).toBe(actor);
    });

    it("n'avertit pas quand on le lui demande : la barre d'actions interroge sans bruit", () => {
        expect(PlayerActions.actor({silent: true})).toBeUndefined();
        expect(ui.notifications.warn).not.toHaveBeenCalled();
    });
});

describe("weaponAttack — ce que vaut l'attaque à l'arme", () => {
    it("sans personnage, dit qu'il en faut un", () => {
        expect(PlayerActions.weaponAttack(null, "@wpnM"))
            .toEqual({weapon: null, costs: [], refusal: "FQCARDENGINE.WarningNoPlayableActor"});
    });

    it("sans arme du type équipée, le dit avec les mots du bouton de jeton", () => {
        const actor = makeActor({items: [weapon("simpleR")]});
        game.combat = {combatant: {actor}};

        expect(PlayerActions.weaponAttack(actor, "@wpnM").refusal)
            .toBe("FQCARDENGINE.TokenDamageNoMeleeWeaponWarningMsg");
    });

    it("hors de son tour, montre l'arme et son coût mais refuse", () => {
        const sword = weapon("martialM");
        const actor = makeActor({items: [sword]});

        const state = PlayerActions.weaponAttack(actor, "@wpnM");

        expect(state.weapon).toBe(sword);
        expect(state.costs.map(cost => cost.value)).toEqual(["10"]);
        expect(state.refusal).toBe("FQCARDENGINE.WarningMsgPlayOutOfHisRound");
    });

    it("à son tour, nomme la réserve qui manque", () => {
        const actor = makeActor({items: [weapon("martialM")], action: 7});
        game.combat = {combatant: {actor}};

        expect(PlayerActions.weaponAttack(actor, "@wpnM").refusal).toBe("FQCARDENGINE.CardUnplayableAction");
    });

    it("à son tour et payable, ne refuse rien", () => {
        const actor = makeActor({items: [weapon("simpleR")]});
        game.combat = {combatant: {actor}};

        expect(PlayerActions.weaponAttack(actor, "@wpnR").refusal).toBeNull();
    });
});

describe("attack — l'attaque à l'arme", () => {
    it("frappe avec l'acteur donné plutôt qu'avec le combattant courant", () => {
        const actor = makeActor();
        const use = vi.spyOn(WeaponDamage, "useFirstEquippedWeapon").mockImplementation(() => {});

        PlayerActions.attack("@wpnR", actor);

        expect(use).toHaveBeenCalledWith(actor, "@wpnR");
        use.mockRestore();
    });
});

describe("catchBreath — reprendre son souffle", () => {
    it("hors combat, remet les points d'action au maximum et l'annonce", () => {
        const actor = makeActor({action: 3});

        expect(PlayerActions.catchBreathRefusal()).toBeNull();
        PlayerActions.catchBreath(actor);

        expect(actor.update).toHaveBeenCalledWith({"system.fq.action.value": 12});
        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    });

    it("en combat, refuse dans le chat sans toucher aux points d'action", () => {
        const actor = makeActor({action: 3});
        game.combats = [{isActive: true}];

        expect(PlayerActions.catchBreathRefusal()).toBe("FQCARDENGINE.WarningMsgSpellUseOutCombat");
        PlayerActions.catchBreath(actor);

        expect(actor.update).not.toHaveBeenCalled();
        expect(ChatMessage.create.mock.calls[0][0].content).toContain("FQCARDENGINE.WarningMsgSpellUseOutCombat");
    });
});

describe("endTurn — terminer son tour", () => {
    it("refuse hors d'un combat démarré", async () => {
        expect(PlayerActions.endTurnRefusal()).toBe("FQCARDENGINE.MacroErrorMsgEndTurnOutOfCombat");

        await PlayerActions.endTurn();

        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.MacroErrorMsgEndTurnOutOfCombat");
    });

    it("refuse à un joueur le tour d'un personnage qu'il ne possède pas", async () => {
        const nextTurn = vi.fn();
        game.combats = [{isActive: true, started: true, combatant: {actor: {isOwner: false}}, nextTurn}];

        await PlayerActions.endTurn();

        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.MacroErrorMsgEndTurnNotYourTurn");
        expect(nextTurn).not.toHaveBeenCalled();
    });

    it("passe au combattant suivant quand le tour est celui d'un de ses personnages", async () => {
        const nextTurn = vi.fn();
        game.combats = [{isActive: true, started: true, combatant: {actor: makeActor()}, nextTurn}];

        expect(PlayerActions.endTurnRefusal()).toBeNull();
        await PlayerActions.endTurn();

        expect(nextTurn).toHaveBeenCalledTimes(1);
        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
    });

    it("laisse le MJ passer le tour de n'importe qui", () => {
        game.user.isGM = true;
        game.combats = [{isActive: true, started: true, combatant: {actor: {isOwner: false}}}];

        expect(PlayerActions.endTurnRefusal()).toBeNull();
    });
});

describe("openLibrary — ouvrir sa bibliothèque", () => {
    it("ouvre le grimoire du personnage donné", () => {
        const open = vi.spyOn(SpellbookWindow, "openForActor").mockImplementation(() => null);

        PlayerActions.openLibrary(makeActor());

        expect(open).toHaveBeenCalledWith("hero");
        open.mockRestore();
    });

    it("n'ouvre rien faute de personnage", () => {
        const open = vi.spyOn(SpellbookWindow, "openForActor").mockImplementation(() => null);

        PlayerActions.openLibrary(undefined);

        expect(open).not.toHaveBeenCalled();
        expect(ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.WarningNoPlayableActor");
        open.mockRestore();
    });
});

describe("openSheet — ouvrir sa fiche", () => {
    it("force l'affichage de la feuille du personnage donné", () => {
        const actor = makeActor();

        PlayerActions.openSheet(actor);

        expect(actor.sheet.render).toHaveBeenCalledWith(true);
    });
});
