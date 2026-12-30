import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {makeActor} from "../factories.js";
import ResourceHandler from "../../src/domain/engine/shared/resource-handler.js";
import Constants from "../../src/domain/constants.js";
import Damage from "../../src/domain/engine/roll/damage.js";
import ResultChatLog from "../../src/domain/engine/roll/result-chat-log.js";
import {registerResultPresenter} from "../../src/domain/engine/roll/result-presenter.js";
import RollReport from "../../src/domain/engine/roll/roll-report.js";
import Fx from "../../src/domain/engine/shared/fx.js";
import OpportunityAttack from "../../src/domain/engine/reaction/opportunity-attack.js";
import TargetingPredicates from "../../src/domain/engine/shared/targeting-predicates.js";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

import {socket} from "../../src/hook/integration/socketlib.hook.js";
import "../../src/hook/integration/dnd5e.hook.js";

function getHook(name) {
    const call = Hooks.on.mock.calls.find(c => c[0] === name);
    return call ? call[1] : undefined;
}

/**
 * Construit un acteur minimal pour les tests de repos (shortRest/longRest),
 * en réutilisant les défauts de fabrique (action/zeal) et en surchargeant
 * uniquement mana/abilities selon les besoins du test.
 */
function buildActorForRest({wisMod = 0, intMod = 0, mana = {value: 5, max: 5}} = {}) {
    const fq = makeActor().system.fq;
    return {
        system: {
            fq: {...fq, mana: {...mana}},
            abilities: {wis: {mod: wisMod}, int: {mod: intMod}}
        },
        update: vi.fn()
    };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe("integration/dnd5e", () => {

    describe("dnd5e.shortRest", () => {
        it("restaure action et zeal, et ajoute le mana avec un plancher de 1", () => {
            const hook = getHook("dnd5e.shortRest");
            const actor = buildActorForRest({wisMod: -2, intMod: -1, mana: {value: 1, max: 10}});

            hook(actor, {});

            expect(actor.update).toHaveBeenCalledWith({"system.fq.action.value": 10});
            expect(actor.update).toHaveBeenCalledWith({"system.fq.zeal.value": 0});
            // max(-2, -1) = -1 < 1 -> plancher à 1 -> mana 1 + 1 = 2
            expect(actor.update).toHaveBeenCalledWith({"system.fq.mana.value": 2});
        });

        it("plafonne le mana ajouté au maximum de l'acteur", () => {
            const hook = getHook("dnd5e.shortRest");
            const actor = buildActorForRest({wisMod: 10, intMod: 3, mana: {value: 4, max: 5}});

            hook(actor, {});

            // max(10, 3) = 10 -> 4 + 10 = 14 > 5 -> plafonné à 5
            expect(actor.update).toHaveBeenCalledWith({"system.fq.mana.value": 5});
        });
    });

    describe("dnd5e.longRest", () => {
        it("restaure action, zeal et mana à leur maximum", () => {
            const hook = getHook("dnd5e.longRest");
            const actor = buildActorForRest({mana: {value: 1, max: 8}});

            hook(actor, {});

            expect(actor.update).toHaveBeenCalledWith({"system.fq.action.value": 10});
            expect(actor.update).toHaveBeenCalledWith({"system.fq.zeal.value": 0});
            expect(actor.update).toHaveBeenCalledWith({"system.fq.mana.value": 8});
        });
    });

    describe("dnd5e.preUseActivity", () => {
        beforeEach(() => {
            game.system = {grid: {distance: 5}};
        });

        it("ignore une activité sans acteur hors soin/attaque/dégâts (filtre notApplyFQOnActivity)", () => {
            const hook = getHook("dnd5e.preUseActivity");
            const activity = {actor: undefined, type: "utility"};

            const result = hook(activity, {}, {}, {});

            expect(result).toBe(true);
        });

        it("retourne false si les ressources sont insuffisantes", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(false);
            const activity = {actor: {}, item: {system: {fq: {mana: -3}}}, type: "attack"};

            const result = hook(activity, {}, {}, {});

            expect(ResourceHandler.checkResources).toHaveBeenCalledWith(activity.item.system.fq, activity.actor);
            expect(result).toBe(false);
        });

        it("retourne true en auto-cible (aucune cible sélectionnée et portée minimale nulle)", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([]);
            const activity = {
                actor: {}, item: {system: {fq: {}}}, type: "attack",
                range: {value: 0, reach: 0}, target: {}
            };

            const result = hook(activity, {}, {}, {});

            expect(result).toBe(true);
        });

        it("le bonus de portée de l'acteur qui agit étend la portée maximale, jamais la minimale", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OK, targets: [{id: "t1"}], outOfReach: []});
            const actor = {system: {fq: {bonus: {range: 2}}}};
            const activity = {
                actor, item: {system: {fq: {}}}, type: "attack",
                range: {value: 10, reach: 0}, target: {}
            };

            hook(activity, {}, {}, {});

            // Sans bonus : min 1, max 2. Le bonus de deux cases porte le max à 4
            // et laisse le min intact — un coup pré-validé grâce au bonus était
            // sinon refusé par cette garde, ce qui termine le tour d'un PNJ.
            expect(ResourceHandler.evaluateTargeting).toHaveBeenCalledWith(actor, 1, 1, 4);
        });

        it("le bonus lu est celui de l'acteur qui agit, pas celui du personnage de l'utilisateur", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OK, targets: [{id: "t1"}], outOfReach: []});
            // Le personnage de l'utilisateur a un gros bonus ; le PNJ qui agit,
            // aucun. Lire le premier donnerait au PNJ une portée qu'il n'a pas.
            vi.spyOn(Constants, "rangeBonus", "get").mockReturnValue(9);
            const actor = {system: {fq: {bonus: {range: 0}}}};
            const activity = {actor, item: {system: {fq: {}}}, type: "attack", range: {value: 10, reach: 0}, target: {}};

            hook(activity, {}, {}, {});

            expect(ResourceHandler.evaluateTargeting).toHaveBeenCalledWith(actor, 1, 1, 2);
        });

        it("délègue à evaluateTargeting : verdict non-OK → avertit (warnTargeting) et retourne false", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OUT_OF_REACH, targets: [], outOfReach: []
            });
            const warnSpy = vi.spyOn(ResourceHandler, "warnTargeting").mockImplementation(() => {});
            const activity = {
                actor: {}, item: {system: {fq: {}}}, type: "attack",
                range: {value: 10, reach: 0}, target: {}
            };

            const result = hook(activity, {}, {}, {});

            // squareDistance=5 ; minRange = trunc(5)/5 = 1 ; maxRange = trunc(10)/5 = 2
            expect(ResourceHandler.evaluateTargeting).toHaveBeenCalledWith(activity.actor, 1, 1, 2);
            expect(warnSpy).toHaveBeenCalled();
            expect(result).toBe(false);
        });

        it("délègue à evaluateTargeting : verdict OK → retourne true sans avertir", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OK, targets: [{id: "t1"}], outOfReach: []
            });
            const warnSpy = vi.spyOn(ResourceHandler, "warnTargeting").mockImplementation(() => {});
            const activity = {
                actor: {}, item: {system: {fq: {}}}, type: "attack",
                range: {value: 10, reach: 0}, target: {}
            };

            const result = hook(activity, {}, {}, {});

            expect(result).toBe(true);
            expect(warnSpy).not.toHaveBeenCalled();
        });

        it("consomme le coût FQ d'une activité hors soin/attaque/dégâts, qu'aucun jet ne viendrait facturer", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OK, targets: [{id: "t1"}], outOfReach: []
            });
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            const fq = {action: -3};
            const activity = {
                actor: {}, item: {system: {fq}}, type: "utility",
                range: {value: 10, reach: 0}, target: {}
            };

            const result = hook(activity, {}, {}, {});

            expect(result).toBe(true);
            expect(ResourceHandler.consumeResources).toHaveBeenCalledWith(fq, activity.actor);
        });

        it("consomme aussi sur le chemin d'auto-cible", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([]);
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            const fq = {mana: -2};
            const activity = {
                actor: {}, item: {system: {fq}}, type: "utility",
                range: {value: 0, reach: 0}, target: {}
            };

            const result = hook(activity, {}, {}, {});

            expect(result).toBe(true);
            expect(ResourceHandler.consumeResources).toHaveBeenCalledWith(fq, activity.actor);
        });

        it("ne consomme PAS un soin, une attaque ou des dégâts : leur coût reste prélevé après le jet de dés", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OK, targets: [{id: "t1"}], outOfReach: []
            });
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});

            for (const type of ["heal", "attack", "damage"]) {
                const activity = {
                    actor: {}, item: {system: {fq: {action: -3}}}, type,
                    range: {value: 10, reach: 0}, target: {}
                };

                expect(hook(activity, {}, {}, {})).toBe(true);
            }

            expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
        });

        it("ne consomme rien quand le ciblage est refusé : une activité écartée ne coûte pas", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OUT_OF_REACH, targets: [], outOfReach: []
            });
            vi.spyOn(ResourceHandler, "warnTargeting").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            const activity = {
                actor: {}, item: {system: {fq: {action: -3}}}, type: "utility",
                range: {value: 10, reach: 0}, target: {}
            };

            const result = hook(activity, {}, {}, {});

            expect(result).toBe(false);
            expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
        });
    });

    describe("dnd5e.rollDamageV2", () => {
        beforeEach(() => {
            game.system = {grid: {distance: 5}};
            game.canvas = {scene: {tokens: [{actorId: "actor-1", id: "token-1"}]}};
        });

        it("ne fait rien si subject.item est absent (garde de retour anticipé)", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(Damage, "addCriticalToHeal");
            const subject = {
                item: undefined,
                actor: {id: "actor-1"},
                range: {value: 0, reach: 0},
                type: "heal"
            };

            await hook([], {subject});

            expect(Damage.addCriticalToHeal).not.toHaveBeenCalled();
            expect(socket.executeAsGM).not.toHaveBeenCalled();
        });

        it("applique un soin : addCriticalToHeal puis applyActorHpModification et logCardPlayed via socket", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(Damage, "addCriticalToHeal").mockResolvedValue([
                {targetTokenId: "token-1", value: 5, type: "healFQ"}
            ]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            const actor = {id: "actor-1", system: {fq: {bonus: {heal: ""}}}};
            const item = {actor};
            const subject = {
                item, actor, type: "heal",
                range: {value: 0, reach: 0}
            };
            const roll = {formula: "1d8", total: 8, options: {type: "fire"}};

            await hook([roll], {subject});

            expect(Damage.addCriticalToHeal)
                .toHaveBeenCalledWith(actor, roll.total, expect.objectContaining({heal: "1d8"}), expect.any(RollReport));
            expect(Fx.handleSpecialEffect).toHaveBeenCalled();
            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification", "token-1", 5, "healFQ");
            expect(ResultChatLog.publish).toHaveBeenCalledWith(actor, expect.any(RollReport));
            // Le jeton de l'acteur est journalisé à côté de son id ; l'objet n'a
            // aucun coût FQ, et le journal n'en reçoit donc pas.
            expect(socket.executeAsGM)
                .toHaveBeenCalledWith("logCardPlayed", expect.any(Array), expect.objectContaining({heal: "1d8"}),
                    expect.any(String), expect.any(Array), null, "token-1", null, null);
        });

        it("journalise le coût FQ de l'activité à part de son contenu, une seule fois pour tous ses jets", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "applyHpModification").mockImplementation(() => {});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const item = {actor, system: {fq: {action: -1, mana: -2, zeal: 0, hp: -3}}};
            const subject = {item, actor, type: "attack", range: {value: 0, reach: 5}};
            socket.executeAsGM.mockClear();

            // Une arme enflammée : deux jets de dégâts pour une seule attaque payée.
            await hook([
                {formula: "2d6", total: 7, options: {type: "slashing"}},
                {formula: "1d4", total: 2, options: {type: "fire"}}
            ], {subject});

            const logCalls = socket.executeAsGM.mock.calls.filter(call => call[0] === "logCardPlayed");
            expect(logCalls).toHaveLength(2);
            // Les réserves seules, sans les points de vie — et sur la première
            // entrée uniquement : relu deux fois, le coût serait compté double.
            expect(logCalls[0][7]).toEqual({action: -1, mana: -2, zeal: 0});
            expect(logCalls[1][7]).toBeNull();
            // Le contenu journalisé, lui, ne porte aucun coût : c'est lui que lit
            // `lastPlayedCardCostMana`, et une attaque d'arme n'est pas un sort.
            for (const [, , logged] of logCalls) {
                expect(logged).not.toHaveProperty("action");
                expect(logged).not.toHaveProperty("mana");
                expect(logged).not.toHaveProperty("zeal");
            }
        });

        it("annonce l'activité résolue une seule fois, tous jets confondus, avec le jeton de celui qui l'a jouée", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();
            const token = {id: "own-token"};
            const actor = {id: "actor-1", token, system: {fq: {bonus: {damage: ""}}}};
            const subject = {item: {actor}, actor, type: "attack", range: {value: 0, reach: 5}};
            Hooks.callAll.mockClear();

            // Une attaque manquée compte aussi : c'est d'avoir attaqué qui est annoncé.
            await hook([
                {formula: "2d6", total: 7, options: {type: "slashing"}},
                {formula: "1d4", total: 2, options: {type: "fire"}}
            ], {subject});

            const announced = Hooks.callAll.mock.calls
                .filter(call => call[0] === TargetingPredicates.ACTIVITY_RESOLVED_HOOK);
            expect(announced).toEqual([[TargetingPredicates.ACTIVITY_RESOLVED_HOOK,
                {activity: subject, token, damaging: true, opportunity: false}]]);
        });

        it("un soin sur soi retombe sur celui qui agit, quoi qu'il reste de sélectionné", async () => {
            const preUse = getHook("dnd5e.preUseActivity");
            const hook = getHook("dnd5e.rollDamageV2");
            const own = {id: "token-1", name: "Troll"};
            const leftover = {id: "token-loin", name: "Héros resté ciblé"};
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "applyHpModification").mockImplementation(() => {});
            vi.spyOn(Constants, "myTargets").mockReturnValue([leftover]);
            vi.spyOn(Damage, "addCriticalToHeal").mockResolvedValue([{targetTokenId: "token-1", value: 5, type: "healFQ"}]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();
            // Un bonus de portée de deux cases : il allonge une portée, il n'en
            // donne pas à une compétence qui n'en a aucune.
            const actor = {id: "actor-1", token: {id: "token-1", object: own},
                system: {fq: {bonus: {heal: "", range: 2}}}};
            const subject = {
                item: {type: "feat", actor, system: {fq: {action: -4}}}, actor, type: "heal",
                range: {units: "self"}, target: {affects: {type: "self"}, template: {type: ""}}
            };

            expect(preUse(subject, {}, {}, {})).toBe(true);
            await hook([{formula: "2d8", total: 9, options: {type: "healing"}}], {subject});

            // Le contenu résolu ne vise que celui qui agit : aucune portée, et
            // son propre jeton pour seule cible.
            expect(Damage.addCriticalToHeal).toHaveBeenCalledWith(actor, 9,
                expect.objectContaining({minReach: 0, maxReach: 0, forcedTargets: [own]}), expect.any(RollReport));
            // Ni l'effet visuel ni l'orientation du jeton ne suivent la cible restée là.
            expect(Fx.handleSpecialEffect).toHaveBeenCalledWith(
                expect.anything(), expect.any(Array), expect.anything(), "healing", [own]);
            expect(socket.executeAsGM).toHaveBeenCalledWith("logCardPlayed", expect.any(Array),
                expect.objectContaining({minReach: 0, maxReach: 0}), "actor-1", expect.any(Array), null, "token-1",
                expect.objectContaining({action: -4}), null);
        });

        it("annonce un soin comme une activité qui n'inflige pas de dégâts", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(Damage, "addCriticalToHeal").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();
            const actor = {id: "actor-1", system: {fq: {bonus: {heal: ""}}}};
            const subject = {item: {actor}, actor, type: "heal", range: {value: 0, reach: 0}};
            Hooks.callAll.mockClear();

            await hook([{formula: "1d8", total: 8, options: {type: "healing"}}], {subject});

            expect(Hooks.callAll).toHaveBeenCalledWith(TargetingPredicates.ACTIVITY_RESOLVED_HOOK,
                expect.objectContaining({activity: subject, damaging: false, opportunity: false}));
        });

        it("n'annonce rien pour une activité sans objet", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            Hooks.callAll.mockClear();

            await hook([], {subject: {item: undefined, actor: {id: "actor-1"}, range: {value: 0, reach: 0}, type: "attack"}});

            expect(Hooks.callAll).not.toHaveBeenCalledWith(TargetingPredicates.ACTIVITY_RESOLVED_HOOK, expect.anything());
        });

        it("journalise le jeton propre d'un PNJ non lié, pas celui d'un jumeau du même acteur", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(Damage, "addCriticalToHeal").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();
            // Deux jetons du même acteur sur la scène ; celui qui agit est le second.
            game.canvas.scene.tokens = [{id: "tok-1", actorId: "spider"}, {id: "tok-2", actorId: "spider"}];
            const actor = {id: "spider", token: game.canvas.scene.tokens[1], system: {fq: {bonus: {heal: ""}}}};
            const subject = {item: {actor}, actor, type: "heal", range: {value: 0, reach: 0}};
            socket.executeAsGM.mockClear();

            await hook([{formula: "1d8", total: 8, options: {type: "fire"}}], {subject});

            const logCall = socket.executeAsGM.mock.calls.find(call => call[0] === "logCardPlayed");
            expect(logCall[3]).toBe("spider");
            expect(logCall[6]).toBe("tok-2");
        });

        it("consomme les ressources FQ au jet pour une activité de dégâts (consommation différée)", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const fq = {action: -1, mana: -2};
            const item = {actor, system: {fq}};
            const subject = {
                item, actor, type: "damage",
                range: {value: 0, reach: 0}
            };
            const roll = {formula: "2d6", total: 7, options: {type: "fire"}};

            await hook([roll], {subject});

            expect(ResourceHandler.consumeResources).toHaveBeenCalledWith(fq, actor);
        });

        it("consomme les ressources FQ au jet pour une activité d'attaque (armes, avec ou sans bypass)", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const fq = {action: -1};
            const item = {actor, system: {fq}};
            const subject = {
                item, actor, type: "attack",
                range: {value: 0, reach: 0}
            };
            const roll = {formula: "2d6", total: 7, options: {type: "fire"}};

            await hook([roll], {subject});

            expect(ResourceHandler.consumeResources).toHaveBeenCalledWith(fq, actor);
        });

        it("la résolution frappe les cibles de l'usage, pas celles que la sélection est devenue depuis", async () => {
            const preUse = getHook("dnd5e.preUseActivity");
            const rollDamage = getHook("dnd5e.rollDamageV2");
            game.system = {grid: {distance: 5}};
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OK, targets: [], outOfReach: []});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            const ennemi = {id: "token-lyrkhan"};
            const alliee = {id: "token-momie-alliee"};
            const selection = new Set([ennemi]);
            vi.spyOn(Constants, "myTargets").mockImplementation(() => [...selection]);
            vi.spyOn(Constants, "currentTargets", "get").mockImplementation(() => [...selection]);

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const item = {actor, system: {fq: {action: -1}}};
            const subject = {item, actor, type: "attack", range: {value: 0, reach: 5}, target: {}};

            preUse(subject, {}, {}, {});
            // Les dés roulent ; la sélection du MJ est rendue entre-temps et
            // désigne maintenant une alliée. C'est la course exacte relevée en jeu.
            selection.clear();
            selection.add(alliee);

            await rollDamage([{formula: "2d6", total: 7, options: {type: "slashing"}}], {subject});

            // Le 5e argument : l'élément du jet dnd5e — le sien.
            expect(Damage.addCriticalEvasionToDamage).toHaveBeenCalledWith(
                actor, expect.any(Number), expect.objectContaining({forcedTargets: [ennemi]}), expect.any(RollReport),
                expect.objectContaining({types: ["slashing"]}));
        });

        it("le journal ne reçoit pas les cibles imposées : un Token est un graphe circulaire", async () => {
            const preUse = getHook("dnd5e.preUseActivity");
            const rollDamage = getHook("dnd5e.rollDamageV2");
            game.system = {grid: {distance: 5}};
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OK, targets: [], outOfReach: []});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            // Un Token de Foundry est un objet PIXI qui se référence lui-même par sa
            // scène et son calque : c'est CE graphe qui faisait déborder la pile dans
            // la sérialisation socketlib, chez un joueur uniquement.
            const cible = {id: "token-cible"};
            cible.scene = {tokens: [cible]};
            vi.spyOn(Constants, "myTargets").mockReturnValue([cible]);
            vi.spyOn(Constants, "currentTargets", "get").mockReturnValue([cible]);

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const item = {actor, system: {fq: {action: -1}}};
            const subject = {item, actor, type: "attack", range: {value: 0, reach: 5}, target: {}};

            preUse(subject, {}, {}, {});
            // Le mock socketlib du fichier est partagé et jamais vidé entre les tests :
            // sans ce nettoyage, la recherche ci-dessous retomberait sur le journal
            // d'un test précédent, et l'assertion ne prouverait rien.
            socket.executeAsGM.mockClear();
            await rollDamage([{formula: "2d6", total: 7, options: {type: "slashing"}}], {subject});

            // La résolution locale, elle, garde bien les cibles figées.
            expect(Damage.addCriticalEvasionToDamage).toHaveBeenCalledWith(
                actor, expect.any(Number), expect.objectContaining({forcedTargets: [cible]}), expect.any(RollReport),
                expect.any(Object));

            const logged = socket.executeAsGM.mock.calls.find(call => call[0] === "logCardPlayed")?.[2];
            expect(logged).toBeDefined();
            expect(logged).not.toHaveProperty("forcedTargets");
            // La charge du journal doit rester sérialisable de bout en bout : socketlib
            // la transporte, puis Foundry l'écrit dans les flags du combat.
            expect(() => JSON.stringify(logged)).not.toThrow();
        });

        it("attaque d'opportunité : FX joués depuis le token réactant, vers la cible imposée", async () => {
            // Deux jetons pour un même acteur (une horde) : la recherche par acteur
            // rendrait `token-1`, alors que c'est `token-2` qui a réagi.
            const reactant = {actorId: "actor-1", id: "token-2"};
            const fuyard = {actorId: "actor-2", id: "token-fuyard"};
            game.canvas = {scene: {tokens: [{actorId: "actor-1", id: "token-1"}, reactant, fuyard]}};

            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            const published = vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const item = {actor, system: {fq: {action: -1}}};
            const subject = {item, actor, type: "attack", range: {value: 0, reach: 5}};

            // Ce que fait `strike` puis `preUseActivity`, dans cet ordre.
            OpportunityAttack.pending = {
                actorId: "actor-1", sourceTokenId: "token-2", targetTokenId: "token-fuyard"};
            OpportunityAttack.rememberContextFor(subject);
            OpportunityAttack.pending = null;

            await hook([{formula: "2d6", total: 7, options: {type: "slashing"}}], {subject});

            expect(Fx.handleSpecialEffect).toHaveBeenCalledWith(
                expect.objectContaining({forcedTargets: [fuyard]}), expect.any(Array), reactant, "slashing",
                [fuyard]);
            // Une attaque d'opportunité est gratuite.
            expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
            // …et le rapport porte la mention : sans elle, une AO serait
            // indiscernable d'une attaque ordinaire, dans la fenêtre comme dans le
            // message de chat, qui la rendent tous deux depuis ce seul champ.
            const report = published.mock.calls[0][1];
            expect(report.header.tag).toContain("FQCARDENGINE.ChatMessagePartOpportunityAttack");
            // Le journal retient le jeton qui a réagi : c'est vers lui, et non vers
            // son jumeau, qu'une contre-attaque mesurera sa portée.
            const logCall = socket.executeAsGM.mock.calls.findLast(call => call[0] === "logCardPlayed");
            expect(logCall[6]).toBe("token-2");
            // Gratuite, donc sans coût au journal — l'objet en porte pourtant un.
            expect(logCall[7]).toBeNull();
        });

        it("attaque d'opportunité : gratuite même quand dnd5e change d'instance d'activité entre l'usage et le jet", async () => {
            // dnd5e ne livre pas la même instance aux deux bouts de la chaîne :
            // `Activity#use` travaille sur une activité d'un CLONE de l'objet — c'est
            // elle que reçoit `preUseActivity` — alors que le jet qui suit repart de
            // l'activité embarquée. Les deux ne partagent que leur UUID.
            const reactant = {actorId: "actor-1", id: "token-2"};
            const fuyard = {actorId: "actor-2", id: "token-fuyard"};
            game.canvas = {scene: {tokens: [reactant, fuyard]}};
            game.system = {grid: {distance: 5}};

            const preUse = getHook("dnd5e.preUseActivity");
            const rollDamage = getHook("dnd5e.rollDamageV2");
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "applyHpModification").mockImplementation(() => {});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const uuid = "Actor.actor-1.Item.arme.Activity.atk";
            const activityOf = () => ({
                uuid, actor, type: "attack", range: {value: 0, reach: 5}, target: {},
                item: {actor, name: "Épée", system: {fq: {action: -10}}}
            });
            const used = activityOf();
            const rolled = activityOf();

            // Ce que fait `strike`, puis l'usage de dnd5e.
            OpportunityAttack.pending = {
                actorId: "actor-1", sourceTokenId: "token-2", targetTokenId: "token-fuyard"};
            preUse(used, {}, {}, {});
            OpportunityAttack.pending = null;

            await rollDamage([{formula: "2d6", total: 7, options: {type: "slashing"}}], {subject: rolled});

            expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
            expect(ResourceHandler.applyHpModification).not.toHaveBeenCalled();
            expect(Fx.handleSpecialEffect).toHaveBeenCalledWith(
                expect.objectContaining({forcedTargets: [fuyard]}), expect.any(Array), reactant, "slashing",
                [fuyard]);
        });

        it("garde le type de dégâts pour les FX même quand l'acteur a un bonus", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();

            // Le bonus fait repartir un second jet, reconstruit à partir du seul
            // total : il a perdu les options de dnd5e, dont le type de dégâts.
            const actor = {id: "actor-1", system: {fq: {bonus: {damage: "+2"}}}};
            const item = {actor, system: {fq: {}}};
            const subject = {item, actor, type: "damage", range: {value: 0, reach: 0}};

            await hook([{formula: "2d6", total: 7, options: {type: "fire"}}], {subject});

            expect(Fx.handleSpecialEffect).toHaveBeenCalledWith(
                expect.anything(), expect.any(Array), expect.anything(), "fire", expect.anything());
        });

        // Le MJ écrit les points de vie et le journal, et il n'affiche pas
        // forcément la scène du combat : la cible lui est désignée scène
        // comprise, et le combat par son id.
        it("désigne la cible et le combat au MJ sans dépendre de ce qu'il affiche", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            const tokens = [{id: "token-1", uuid: "Scene.salle.Token.token-1"}];
            tokens.get = id => tokens.find(token => token.id === id);
            game.canvas.scene = {id: "salle", dimensions: {size: 5}, tokens};
            game.combat.id = "combat-des-joueurs";
            vi.spyOn(Damage, "addCriticalToHeal").mockResolvedValue([
                {targetTokenId: "token-1", value: 5, type: "healFQ"}
            ]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();
            // La scène affichée change PENDANT l'animation : la cible reste
            // celle de la scène où le jet a eu lieu.
            registerResultPresenter(async () => {
                game.canvas.scene = {id: "salle-suivante", dimensions: {size: 5}, tokens: []};
            });

            const actor = {id: "actor-1", system: {fq: {bonus: {heal: ""}}}};
            const subject = {item: {actor}, actor, type: "heal", range: {value: 0, reach: 0}};

            await hook([{formula: "1d8", total: 8, options: {type: "fire"}}], {subject});

            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification",
                "Scene.salle.Token.token-1", 5, "healFQ");
            const logCall = socket.executeAsGM.mock.calls.findLast(call => call[0] === "logCardPlayed");
            expect(logCall.at(-1)).toBe("combat-des-joueurs");
            registerResultPresenter(null);
        });

        it("vise les cibles figées avant l'animation, pas celles d'après", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            const visee = {id: "token-vise"};
            const survenue = {id: "token-survenu"};
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();
            vi.spyOn(Constants, "myTargets").mockReturnValue([visee]);
            // La sélection change PENDANT que la fenêtre déroule son animation.
            registerResultPresenter(async () => {
                Constants.myTargets.mockReturnValue([survenue]);
            });

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const item = {actor, system: {fq: {}}};
            const subject = {item, actor, type: "damage", range: {value: 0, reach: 0}};

            await hook([{formula: "2d6", total: 7, options: {type: "fire"}}], {subject});

            expect(Fx.handleSpecialEffect).toHaveBeenCalledWith(
                expect.anything(), expect.any(Array), expect.anything(), expect.anything(), [visee]);
            registerResultPresenter(null);
        });

        it("joue les FX seulement une fois l'affichage du résultat terminé", async () => {
            const hook = getHook("dnd5e.rollDamageV2");
            let presented = false;
            let presentedWhenFxPlayed;
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            // L'affichage se termine de façon asynchrone, après tout code
            // synchrone : les FX ne doivent pas partir avant lui.
            registerResultPresenter(async () => {
                await new Promise(resolve => setTimeout(resolve, 5));
                presented = true;
            });
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(Fx, "handleSpecialEffect").mockImplementation(async () => {
                presentedWhenFxPlayed = presented;
            });

            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const item = {actor, system: {fq: {}}};
            const subject = {
                item, actor, type: "damage",
                range: {value: 0, reach: 0}
            };
            const roll = {formula: "2d6", total: 7, options: {type: "fire"}};

            await hook([roll], {subject});

            expect(Fx.handleSpecialEffect).toHaveBeenCalled();
            expect(presentedWhenFxPlayed).toBe(true);
            registerResultPresenter(null);
        });

    });

    describe("dnd5e.preUseActivity — carte d'usage", () => {
        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            game.system = {grid: {distance: 5}};
        });

        it("supprime la carte de dnd5e quand le moteur résout l'activité", () => {
            const hook = getHook("dnd5e.preUseActivity");
            const actor = {id: "actor-1"};
            const activity = {
                type: "save", actor, item: {type: "spell", actor, system: {fq: {}}},
                range: {value: 30}, target: {}
            };
            const messageConfig = {create: true};

            hook(activity, {}, {}, messageConfig);

            // Ses boutons rejoueraient à la main des dés déjà lancés.
            expect(messageConfig.create).toBe(false);
        });

        it("laisse la carte des activités que le moteur ne résout pas", () => {
            const hook = getHook("dnd5e.preUseActivity");
            const actor = {id: "actor-1"};
            const activity = {
                type: "utility", actor, item: {type: "spell", actor: null, system: {fq: {}}},
                range: {value: 30}, target: {}
            };
            const messageConfig = {create: true};

            hook(activity, {}, {}, messageConfig);

            expect(messageConfig.create).toBe(true);
        });

        /**
         * Un utilitaire de PNJ qui désigne un effet de son objet.
         *
         * @param {boolean} self - Réglage DAE « s'applique à soi » de l'effet.
         *
         * @returns {object} L'activité.
         */
        function utilityWith(self) {
            const actor = {id: "actor-1"};
            const effect = {_id: "effect-1", flags: {dae: {selfTarget: self}}};
            return {
                type: "utility", actor, effects: [{_id: "effect-1"}],
                item: {type: "feat", actor, system: {fq: {}}, effects: {get: () => effect}},
                range: {}, target: {}
            };
        }

        it("supprime la carte d'un utilitaire qui pose un effet sur autrui : le moteur le résout", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(Constants, "myTargets").mockReturnValue([]);
            const messageConfig = {create: true};

            hook(utilityWith(false), {}, {}, messageConfig);

            // Son bouton d'effet reposerait à la main un effet déjà posé.
            expect(messageConfig.create).toBe(false);
        });

        it("laisse la carte d'un utilitaire dont l'effet ne va qu'à celui qui agit", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(Constants, "myTargets").mockReturnValue([]);
            const messageConfig = {create: true};

            hook(utilityWith(true), {}, {}, messageConfig);

            expect(messageConfig.create).toBe(true);
        });
    });

    describe("dnd5e.preUseActivity — invocation", () => {
        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            game.system = {grid: {distance: 5}};
        });

        /**
         * Une invocation à distance : ses créatures se posent jusqu'à 12 cases.
         *
         * @returns {object} L'activité.
         */
        function rangedSummon() {
            const actor = {id: "actor-1"};
            return {type: "summon", actor, item: {type: "feat", actor, system: {fq: {action: -5}}},
                range: {value: 60, units: "ft"}, target: {}};
        }

        it("n'exige aucune cible : sa portée dit où poser les créatures, pas qui viser", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "applyHpModification").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "evaluateTargeting");
            vi.spyOn(Constants, "myTargets").mockReturnValue([]);
            const activity = rangedSummon();

            const result = hook(activity, {}, {}, {});

            // Sans cette règle, une portée en pieds réclamait une cible à portée :
            // un PNJ mené par l'IA, qui n'en désigne aucune, n'invoquait jamais.
            expect(result).toBe(true);
            expect(ResourceHandler.evaluateTargeting).not.toHaveBeenCalled();
            // Aucun dé ne viendra la facturer : son coût part à l'usage.
            expect(ResourceHandler.consumeResources).toHaveBeenCalledWith(activity.item.system.fq, activity.actor);
        });

        it("ne retient pas la sélection du moment : une invocation ne frappe personne", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "applyHpModification").mockImplementation(() => {});
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "token-loin"}]);
            const activity = rangedSummon();

            expect(hook(activity, {}, {}, {})).toBe(true);

            expect(TargetingPredicates.consumeTargetsFor(activity)).toEqual([]);
        });

        it("reste refusée, sans coût, quand les ressources manquent", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(false);
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});

            expect(hook(rangedSummon(), {}, {}, {})).toBe(false);

            expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
        });
    });

    describe("dnd5e.preUseActivity — compétence sur soi", () => {
        const own = {id: "token-1", name: "Chevalier noir"};
        const leftover = {id: "token-loin", name: "Héros resté ciblé"};

        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            game.system = {grid: {distance: 5}};
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "applyHpModification").mockImplementation(() => {});
            // Une cible est restée sélectionnée du coup précédent, à trois cases.
            vi.spyOn(Constants, "myTargets").mockReturnValue([leftover]);
        });

        /**
         * Une compétence que sa fiche dit « Cible : soi » — une parade, un
         * second souffle.
         *
         * @param {object} [overrides] - Ce que le cas change sur l'activité.
         *
         * @returns {object} L'activité.
         */
        function selfActivity(overrides = {}) {
            const actor = {id: "actor-1", token: {id: "token-1", object: own}};
            return {
                type: "utility", actor, item: {type: "feat", actor, system: {fq: {action: -3}}},
                range: {units: "self"}, target: {affects: {type: "self"}, template: {type: ""}},
                ...overrides
            };
        }

        it("se joue même si une cible reste sélectionnée : elle n'est pas jugée", () => {
            const hook = getHook("dnd5e.preUseActivity");
            vi.spyOn(ResourceHandler, "evaluateTargeting");
            const activity = selfActivity();

            const result = hook(activity, {}, {}, {});

            // Elle était refusée « hors de portée » : la cible restée là était
            // mesurée contre une portée nulle.
            expect(result).toBe(true);
            expect(ResourceHandler.evaluateTargeting).not.toHaveBeenCalled();
            // Aucun dé ne viendra la facturer : son coût part à l'usage.
            expect(ResourceHandler.consumeResources).toHaveBeenCalledWith(activity.item.system.fq, activity.actor);
        });

        it("retient le jeton de celui qui agit, pas la cible restée sélectionnée", () => {
            const hook = getHook("dnd5e.preUseActivity");
            const activity = selfActivity();

            hook(activity, {}, {}, {});

            expect(TargetingPredicates.consumeTargetsFor(activity)).toEqual([own]);
        });

        it("un soin sur soi passe de même, et reste payé à son jet comme tout soin", () => {
            const hook = getHook("dnd5e.preUseActivity");
            const activity = selfActivity({type: "heal"});

            expect(hook(activity, {}, {}, {})).toBe(true);

            expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
            expect(TargetingPredicates.consumeTargetsFor(activity)).toEqual([own]);
        });

        it("reste refusée, sans coût, quand les ressources manquent", () => {
            const hook = getHook("dnd5e.preUseActivity");
            ResourceHandler.checkResources.mockReturnValue(false);

            expect(hook(selfActivity(), {}, {}, {})).toBe(false);

            expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
        });

        // L'absence de portée ne suffit pas : la fiche doit dire « Cible : soi »,
        // et ne rien dire d'autre. Ces activités gardent le jugement de leurs cibles.
        const judged = [
            ["la morsure d'une nuée : allonge nulle, une cible dans sa propre case",
                {type: "attack", range: {reach: 0, units: "ft"}, target: {affects: {type: "creature"}}}],
            ["un souffle parti de soi : il a un gabarit",
                {type: "save", target: {affects: {type: "self"}, template: {type: "cone"}}}],
            ["une cible « soi » à laquelle sa fiche donne pourtant une portée",
                {range: {value: 30, units: "ft"}}],
            ["un utilitaire sans portée dont la fiche ne dit pas « Cible : soi »",
                {target: {affects: {type: ""}}}]
        ];
        for (const [label, overrides] of judged) {
            it(`ne s'applique pas à ${label}`, () => {
                const hook = getHook("dnd5e.preUseActivity");
                vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                    verdict: ResourceHandler.TARGETING_VERDICT.OUT_OF_REACH, targets: [leftover],
                    outOfReach: [{target: leftover, dist: 3}], blocked: []});
                vi.spyOn(ResourceHandler, "warnTargeting").mockImplementation(() => {});

                const result = hook(selfActivity(overrides), {}, {}, {});

                expect(ResourceHandler.evaluateTargeting).toHaveBeenCalled();
                expect(result).toBe(false);
                expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
            });
        }
    });

    describe("dnd5e.postUseActivity", () => {
        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
        });

        /**
         * Activité dnd5e minimale, telle que le hook la reçoit après usage.
         *
         * @param {string} type - Le type d'activité.
         *
         * @returns {object} L'activité simulée.
         */
        function used(type) {
            const actor = {id: "actor-1"};
            return {type, actor, item: {type: "spell", actor}, rollDamage: vi.fn()};
        }

        it("déclenche le jet d'une sauvegarde, que dnd5e n'enchaîne pas seul", () => {
            const hook = getHook("dnd5e.postUseActivity");
            const activity = used("save");

            hook(activity);

            expect(activity.rollDamage).toHaveBeenCalledWith({}, {configure: false});
        });

        it("ne double pas les types que dnd5e enchaîne déjà", () => {
            const hook = getHook("dnd5e.postUseActivity");
            for (const type of ["attack", "damage", "heal"]) {
                const activity = used(type);
                hook(activity);
                expect(activity.rollDamage).not.toHaveBeenCalled();
            }
        });

        it("laisse tranquille une activité que le moteur ne résout pas", () => {
            const hook = getHook("dnd5e.postUseActivity");
            const activity = {type: "save", item: {type: "spell", actor: null}, rollDamage: vi.fn()};

            hook(activity);

            expect(activity.rollDamage).not.toHaveBeenCalled();
        });
    });

    describe("dnd5e.preRollAttackV2", () => {
        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
        });

        /**
         * Activité dnd5e minimale. `item.actor` et le type décident à eux seuls si
         * le moteur prend la résolution en charge : le type d'ITEM (arme ou sort)
         * n'entre plus dans la décision.
         *
         * @param {object} [options] - Le type d'activité et la présence d'un acteur.
         *
         * @returns {object} Le contexte du hook.
         */
        function buildAttackConfig({type = "attack", withActor = true} = {}) {
            const actor = {id: "actor-1"};
            const activity = {
                type,
                actor,
                item: {type: "weapon", actor: withActor ? actor : null, system: {fq: {action: -1}}},
                rollDamage: vi.fn()
            };
            return {config: {subject: activity}, activity, actor};
        }

        it("écarte le jet d'attaque de dnd5e et enchaîne sur les dégâts", () => {
            // Le moteur jette le toucher PAR CIBLE dans sa fenêtre : laisser dnd5e
            // jeter une attaque unique en plus n'aurait aucun sens.
            const hook = getHook("dnd5e.preRollAttackV2");
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            const {config, activity} = buildAttackConfig();

            const result = hook(config, {}, {});

            expect(result).toBe(false);
            // La consommation reste au jet de dés, comme avant.
            expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
            expect(activity.rollDamage).toHaveBeenCalledWith({}, {configure: false});
        });

        it("laisse passer une activité que le moteur ne résout pas", () => {
            const hook = getHook("dnd5e.preRollAttackV2");
            const {config, activity} = buildAttackConfig({withActor: false});

            const result = hook(config, {}, {});

            expect(result).toBe(true);
            expect(activity.rollDamage).not.toHaveBeenCalled();
        });

        it("laisse passer un type d'activité hors du périmètre du moteur", () => {
            const hook = getHook("dnd5e.preRollAttackV2");
            const {config, activity} = buildAttackConfig({type: "utility"});

            const result = hook(config, {}, {});

            expect(result).toBe(true);
            expect(activity.rollDamage).not.toHaveBeenCalled();
        });
    });

    describe("dnd5e.preRollDamageV2", () => {
        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
        });

        /**
         * Contexte de jet de dégâts pour une activité résolue ou non par le moteur.
         *
         * @param {object} [options] - Le type d'activité et la présence d'un acteur.
         *
         * @returns {object} Le contexte du hook.
         */
        function damageConfig({type = "attack", withActor = true} = {}) {
            const actor = {id: "actor-1"};
            return {subject: {type, actor, item: {type: "weapon", actor: withActor ? actor : null}}};
        }

        it("supprime le message de dnd5e et sa modale quand le moteur résout le jet", () => {
            const hook = getHook("dnd5e.preRollDamageV2");
            const dialog = {configure: true};
            const message = {create: true};

            const result = hook(damageConfig(), dialog, message);

            expect(result).toBe(true);
            expect(dialog.configure).toBe(false);
            expect(message.create).toBe(false);
        });

        it("court-circuite aussi la modale d'une sauvegarde", () => {
            const hook = getHook("dnd5e.preRollDamageV2");
            const dialog = {configure: true};

            const result = hook(damageConfig({type: "save"}), dialog, {});

            expect(result).toBe(true);
            expect(dialog.configure).toBe(false);
        });

        it("ne touche à rien quand le moteur ne résout pas le jet", () => {
            const hook = getHook("dnd5e.preRollDamageV2");
            const dialog = {configure: true};
            const message = {create: true};

            const result = hook(damageConfig({withActor: false}), dialog, message);

            expect(result).toBe(true);
            expect(dialog.configure).toBe(true);
            expect(message.create).toBe(true);
        });
    });

    describe("effets d'une activité", () => {
        const FQ_COST = {action: -3};
        const cible = {id: "token-cible", name: "Lyrkhan", uuid: "Scene.s.Token.token-cible", actor: {effects: []}};
        const autre = {id: "token-autre", name: "Momie", uuid: "Scene.s.Token.token-autre", actor: {effects: []}};

        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            globalThis.ActiveEffect = {implementation: {create: vi.fn()}};
            game.system = {grid: {distance: 5}};
            game.canvas = {scene: {tokens: [{actorId: "actor-1", id: "token-1", name: "Scorpion"}]}};
            socket.executeAsGM.mockReset();
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();
            vi.spyOn(Constants, "myTargets").mockReturnValue([cible, autre]);
            vi.spyOn(TargetingPredicates, "resolveTargets").mockReturnValue([cible, autre]);
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([
                {targetTokenId: "token-cible", value: 4, type: "damageFQ"}
            ]);
        });

        afterEach(() => {
            socket.executeAsGM.mockReset();
            registerResultPresenter(null);
        });

        /**
         * L'effet d'un sort de PNJ, tel que son compendium le porte.
         *
         * @param {object}  [options]
         * @param {boolean} [options.self] - Réglage DAE « s'applique à soi ».
         *
         * @returns {object} L'effet.
         */
        function effectOf({self = false} = {}) {
            return {
                _id: "effect-1", name: "Poisoned Sting", origin: null,
                duration: {value: 4, units: "rounds", expiry: null},
                flags: {dae: {selfTarget: self, stackable: "multi"}},
                system: {changes: [{key: "system.fq.bonus.dot", value: "+1[poison]", type: "add"}]}
            };
        }

        /**
         * Une activité dnd5e qui désigne un effet de son objet.
         *
         * @param {object}   [options]
         * @param {string}   [options.type]   - Le type d'activité.
         * @param {object}   [options.effect] - L'effet de l'objet.
         * @param {object[]} [options.rolls]  - Les jets que dnd5e lui prévoit ; aucun : rien à jeter.
         *
         * @returns {object} L'activité.
         */
        function activityOf({type = "attack", effect = effectOf(), rolls = [{}]} = {}) {
            const actor = {id: "actor-1", system: {fq: {bonus: {damage: "", heal: ""}}}, effects: [], getRollData: () => ({})};
            const item = {actor, name: "Poisoned Sting", system: {fq: FQ_COST}, effects: {get: () => effect}};
            return {
                item, actor, type, range: {value: 0, reach: 5}, target: {},
                effects: [{_id: effect._id}],
                getDamageConfig: () => ({rolls}),
                rollDamage: vi.fn()
            };
        }

        /**
         * Les appels au MJ, dans l'ordre, par leur nom.
         *
         * @returns {string[]} Les noms des fonctions demandées au MJ.
         */
        function gmCalls() {
            return socket.executeAsGM.mock.calls.map(call => call[0]);
        }

        describe("activité à dégâts (dnd5e.rollDamageV2)", () => {
            const roll = {formula: "1d4", total: 3, options: {type: "poison"}};

            it("pose l'effet sur chaque cible, par le MJ, avant les points de vie", async () => {
                const hook = getHook("dnd5e.rollDamageV2");

                await hook([roll], {subject: activityOf()});

                const added = socket.executeAsGM.mock.calls.filter(call => call[0] === "addEffectForTarget");
                expect(added.map(call => call[2])).toEqual(["Scene.s.Token.token-cible", "Scene.s.Token.token-autre"]);
                expect(added[0][1]).toEqual(expect.objectContaining({name: "Poisoned Sting", origin: "FQ Effect"}));
                expect(gmCalls().indexOf("addEffectForTarget")).toBeLessThan(gmCalls().indexOf("applyActorHpModification"));
            });

            it("ne pose l'effet qu'une fois le résultat montré", async () => {
                const hook = getHook("dnd5e.rollDamageV2");
                let presented = false;
                let presentedWhenPosed;
                registerResultPresenter(async () => {
                    await new Promise(resolve => setTimeout(resolve, 5));
                    presented = true;
                });
                socket.executeAsGM.mockImplementation((name) => {
                    if (name === "addEffectForTarget") {
                        presentedWhenPosed = presented;
                    }
                });

                await hook([roll], {subject: activityOf()});

                expect(presentedWhenPosed).toBe(true);
            });

            it("inscrit l'effet au rapport publié, sous chaque cible", async () => {
                const hook = getHook("dnd5e.rollDamageV2");

                await hook([roll], {subject: activityOf()});

                const [, report] = ResultChatLog.publish.mock.calls[0];
                expect(report.effects.map(entry => [entry.targetName, entry.effects])).toEqual([
                    ["Lyrkhan", [{label: "Poisoned Sting", count: 1}]],
                    ["Momie", [{label: "Poisoned Sting", count: 1}]]
                ]);
            });

            it("une activité à plusieurs jets ne pose ses effets qu'une fois", async () => {
                const hook = getHook("dnd5e.rollDamageV2");

                await hook([roll, roll], {subject: activityOf()});

                expect(gmCalls().filter(name => name === "addEffectForTarget")).toHaveLength(2);
                expect(gmCalls().filter(name => name === "logCardPlayed")).toHaveLength(2);
            });

            it("un effet « sur soi » va à celui qui agit, sans passer par le MJ", async () => {
                const hook = getHook("dnd5e.rollDamageV2");
                const subject = activityOf({effect: effectOf({self: true})});

                await hook([roll], {subject});

                expect(ActiveEffect.implementation.create)
                    .toHaveBeenCalledWith(expect.objectContaining({name: "Poisoned Sting"}), {parent: subject.actor});
                expect(gmCalls()).not.toContain("addEffectForTarget");
            });

            it("une activité sans effet ne pose rien, et se résout comme avant", async () => {
                const hook = getHook("dnd5e.rollDamageV2");
                const subject = activityOf();
                subject.effects = [];

                await hook([roll], {subject});

                expect(gmCalls()).not.toContain("addEffectForTarget");
                expect(ActiveEffect.implementation.create).not.toHaveBeenCalled();
                expect(gmCalls()).toEqual(["applyActorHpModification", "logCardPlayed"]);
            });
        });

        describe("activité sans rien à jeter (dnd5e.postUseActivity)", () => {
            /**
             * Attend la fin de la résolution, que le hook lance sans l'attendre.
             *
             * @returns {Promise<void>}
             */
            async function resolved() {
                await vi.waitFor(() => expect(gmCalls()).toContain("logCardPlayed"));
            }

            it("une attaque sans dégâts se résout quand même : coût payé, effet posé, résultat publié", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf({rolls: []});

                hook(activity);
                await resolved();

                expect(ResourceHandler.consumeResources).toHaveBeenCalledWith(FQ_COST, activity.actor);
                expect(gmCalls().filter(name => name === "addEffectForTarget")).toHaveLength(2);
                expect(ResultChatLog.publish).toHaveBeenCalledWith(activity.actor, expect.any(RollReport));
                // Le coût est journalisé, et aucun montant : il n'y a pas eu de dégâts.
                expect(socket.executeAsGM).toHaveBeenCalledWith("logCardPlayed", [],
                    expect.objectContaining({damage: 0, heal: 0}), "actor-1", expect.any(Array), null, "token-1",
                    expect.objectContaining({action: -3}), null);
                // Ni dés, ni points de vie, ni FX de dégâts.
                expect(activity.rollDamage).not.toHaveBeenCalled();
                expect(Damage.addCriticalEvasionToDamage).not.toHaveBeenCalled();
                expect(gmCalls()).not.toContain("applyActorHpModification");
                expect(Fx.handleSpecialEffect).not.toHaveBeenCalled();
            });

            it("une sauvegarde sans dégâts fait sauvegarder les cibles, et l'effet épargne celle qui réussit", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                vi.spyOn(Damage, "rollSaves").mockImplementation(async (_actor, _content, report) => {
                    report.hits.push(
                        {kind: "save", targetTokenId: "token-cible", defended: true},
                        {kind: "save", targetTokenId: "token-autre", defended: false});
                });
                const activity = activityOf({type: "save", rolls: []});

                hook(activity);
                await resolved();

                expect(Damage.rollSaves).toHaveBeenCalledWith(activity.actor, expect.any(Object), expect.any(RollReport));
                const added = socket.executeAsGM.mock.calls.filter(call => call[0] === "addEffectForTarget");
                expect(added.map(call => call[2])).toEqual(["Scene.s.Token.token-autre"]);
                expect(activity.rollDamage).not.toHaveBeenCalled();
            });

            it("une sauvegarde qui a des dégâts garde son chemin : son jet est déclenché, rien n'est résolu ici", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf({type: "save"});

                hook(activity);
                await Promise.resolve();

                expect(activity.rollDamage).toHaveBeenCalledWith({}, {configure: false});
                expect(socket.executeAsGM).not.toHaveBeenCalled();
            });

            it("une attaque qui a des dégâts n'est pas résolue ici : son jet viendra", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf();

                hook(activity);
                await Promise.resolve();

                expect(activity.rollDamage).not.toHaveBeenCalled();
                expect(socket.executeAsGM).not.toHaveBeenCalled();
            });

            it("une activité qui ne sait pas dire ses jets est tenue pour jetable : rien ne change pour elle", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf({type: "save"});
                activity.getDamageConfig = () => {
                    throw new Error("données de jet indisponibles");
                };

                hook(activity);
                await Promise.resolve();

                expect(activity.rollDamage).toHaveBeenCalledWith({}, {configure: false});
                expect(socket.executeAsGM).not.toHaveBeenCalled();
            });

            it("le jet d'attaque de dnd5e reste écarté, sans demander un jet de dégâts qui n'existe pas", () => {
                const hook = getHook("dnd5e.preRollAttackV2");
                const activity = activityOf({rolls: []});

                const result = hook({subject: activity}, {}, {});

                expect(result).toBe(false);
                expect(activity.rollDamage).not.toHaveBeenCalled();
            });
        });

        describe("activité que le moteur ne résout pas (utilitaire)", () => {
            it("pose d'office son effet « sur soi » : un PNJ mené par l'IA ne clique sur rien", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf({type: "utility", effect: effectOf({self: true})});

                hook(activity);

                await vi.waitFor(() => expect(ActiveEffect.implementation.create).toHaveBeenCalled());
                expect(ActiveEffect.implementation.create)
                    .toHaveBeenCalledWith(expect.objectContaining({name: "Poisoned Sting"}), {parent: activity.actor});
                // Son coût a déjà été prélevé à l'usage : rien n'est résolu ici.
                expect(socket.executeAsGM).not.toHaveBeenCalled();
                expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
            });

            it("un utilitaire sans effet n'est pas résolu : sa carte d'usage suffit", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = {...activityOf({type: "utility"}), effects: []};

                hook(activity);
                await new Promise(resolve => setTimeout(resolve, 5));

                expect(ActiveEffect.implementation.create).not.toHaveBeenCalled();
                expect(socket.executeAsGM).not.toHaveBeenCalled();
            });
        });

        describe("utilitaire qui pose un effet sur autrui (dnd5e.postUseActivity)", () => {
            /**
             * Attend la fin de la résolution, que le hook lance sans l'attendre.
             *
             * @returns {Promise<void>}
             */
            async function resolved() {
                await vi.waitFor(() => expect(gmCalls()).toContain("logCardPlayed"));
            }

            it("pose l'effet sur chaque cible, par le MJ : personne n'a de bouton à cliquer", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf({type: "utility"});

                hook(activity);
                await resolved();

                const added = socket.executeAsGM.mock.calls.filter(call => call[0] === "addEffectForTarget");
                expect(added.map(call => call[2])).toEqual(["Scene.s.Token.token-cible", "Scene.s.Token.token-autre"]);
                expect(added[0][1]).toEqual(expect.objectContaining({name: "Poisoned Sting"}));
            });

            it("publie son résultat, sans dés, sans points de vie, sans FX de dégâts", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf({type: "utility"});

                hook(activity);
                await resolved();

                expect(ResultChatLog.publish).toHaveBeenCalledWith(activity.actor, expect.any(RollReport));
                expect(activity.rollDamage).not.toHaveBeenCalled();
                expect(Damage.addCriticalEvasionToDamage).not.toHaveBeenCalled();
                expect(gmCalls()).not.toContain("applyActorHpModification");
                expect(Fx.handleSpecialEffect).not.toHaveBeenCalled();
            });

            it("ne reprend pas son coût, déjà payé à l'usage, mais le journalise", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf({type: "utility"});

                hook(activity);
                await resolved();

                expect(ResourceHandler.consumeResources).not.toHaveBeenCalled();
                expect(socket.executeAsGM).toHaveBeenCalledWith("logCardPlayed", [],
                    expect.objectContaining({damage: 0, heal: 0}), "actor-1", expect.any(Array), null, "token-1",
                    expect.objectContaining({action: -3}), null);
            });

            it("annonce l'activité résolue comme une activité qui n'inflige pas de dégâts", async () => {
                const hook = getHook("dnd5e.postUseActivity");
                const activity = activityOf({type: "utility"});
                Hooks.callAll.mockClear();

                hook(activity);
                await resolved();
                await vi.waitFor(() => expect(Hooks.callAll).toHaveBeenCalledWith(
                    TargetingPredicates.ACTIVITY_RESOLVED_HOOK, expect.objectContaining({activity, damaging: false})));
            });
        });
    });

    describe("menus contextuels des feuilles", () => {
        afterEach(() => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
        });

        it("retirent l'édition des objets, effets et activités pour un joueur aux droits limités", () => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = true;
            game.user.isGM = false;
            const menu = () => [{label: "DND5E.ItemView"}, {label: "DND5E.ContextMenuActionEdit"}];
            const itemMenu = menu();
            const effectMenu = menu();
            const activityMenu = menu();

            getHook("dnd5e.getItemContextOptions")({}, itemMenu);
            getHook("dnd5e.getActiveEffectContextOptions")({}, effectMenu);
            getHook("dnd5e.getItemActivityContext")({}, null, activityMenu);

            for (const menuItems of [itemMenu, effectMenu, activityMenu]) {
                expect(menuItems.map(e => e.label)).toEqual(["DND5E.ItemView"]);
            }
        });
    });

    describe("dnd5e.preUseActivity — ciblage pris en charge par un autre module", () => {
        const lineActivity = () => ({
            actor: {}, item: {system: {fq: {action: -6}}}, type: "save",
            range: {value: 40}, target: {template: {type: "line"}}
        });

        beforeEach(() => {
            game.system = {grid: {distance: 5}};
            vi.spyOn(ResourceHandler, "checkResources").mockReturnValue(true);
        });

        afterEach(() => {
            Hooks.call.mockReset();
        });

        it("propose le ciblage aux autres modules, l'activité à la main", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OK, targets: [{id: "t1"}], outOfReach: []});
            const activity = lineActivity();

            getHook("dnd5e.preUseActivity")(activity, {}, {}, {});

            expect(Hooks.call).toHaveBeenCalledWith("fq-card-engine.aimActivity",
                {activity, handled: false, targets: null, trace: null});
        });

        it("approuve sans rejuger la portée quand un module a réglé la sélection", () => {
            Hooks.call.mockImplementation((name, aim) => {
                if (name === "fq-card-engine.aimActivity") {
                    aim.handled = true;
                }
            });
            const evaluate = vi.spyOn(ResourceHandler, "evaluateTargeting");
            const remember = vi.spyOn(TargetingPredicates, "rememberTargetsFor");
            const activity = lineActivity();

            const result = getHook("dnd5e.preUseActivity")(activity, {}, {}, {});

            expect(result).toBe(true);
            expect(evaluate).not.toHaveBeenCalled();
            expect(remember).toHaveBeenCalledWith(activity, null);
        });

        it("fige la liste de cibles que le module a dressée, répétitions comprises", () => {
            const plant = {id: "p1"};
            const hero = {id: "h1"};
            Hooks.call.mockImplementation((name, aim) => {
                if (name === "fq-card-engine.aimActivity") {
                    aim.handled = true;
                    aim.targets = [hero, plant, hero];
                }
            });
            vi.spyOn(Constants, "currentTargets", "get").mockReturnValue([hero]);
            const activity = lineActivity();

            getHook("dnd5e.preUseActivity")(activity, {}, {}, {});

            expect(TargetingPredicates.consumeTargetsFor(activity)).toEqual([hero, plant, hero]);
        });

        it("fige le tracé de l'effet que le module a dressé", () => {
            const trace = {file: "jb2a.energy_beam.normal.blue.01", segments: [{x: 50, y: 50, endX: 950, endY: 50, delay: 0}]};
            Hooks.call.mockImplementation((name, aim) => {
                if (name === "fq-card-engine.aimActivity") {
                    aim.handled = true;
                    aim.trace = trace;
                }
            });
            const activity = lineActivity();

            getHook("dnd5e.preUseActivity")(activity, {}, {}, {});

            expect(Fx.consumeTraceFor(activity)).toBe(trace);
        });

        it("sans tracé, n'en laisse aucun : celui d'un usage précédent ne ressert pas", () => {
            const activity = lineActivity();
            Fx.rememberTraceFor(activity, {segments: [{x: 50, y: 50, endX: 950, endY: 50}]});
            Hooks.call.mockImplementation((_name, aim) => {
                aim.handled = true;
            });

            getHook("dnd5e.preUseActivity")(activity, {}, {}, {});

            expect(Fx.consumeTraceFor(activity)).toBeNull();
        });

        it("à la résolution, le tracé figé arrive aux FX et ne part pas dans le journal", async () => {
            vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(Damage, "addCriticalEvasionToDamage").mockResolvedValue([]);
            vi.spyOn(ResultChatLog, "publish").mockImplementation(() => {});
            vi.spyOn(Fx, "handleSpecialEffect").mockResolvedValue();
            const actor = {id: "actor-1", system: {fq: {bonus: {damage: ""}}}};
            const subject = {item: {actor, system: {fq: {action: -7}}}, actor, type: "save", range: {value: 120}};
            const trace = {segments: [{x: 50, y: 50, endX: 950, endY: 50, delay: 0}]};
            const casterToken = {actorId: "actor-1", id: "token-1"};
            game.canvas = {scene: {tokens: [casterToken]}};
            Fx.rememberTraceFor(subject, trace);

            await getHook("dnd5e.rollDamageV2")([{formula: "3d8", total: 13, options: {type: "radiant"}}], {subject});

            expect(Fx.handleSpecialEffect).toHaveBeenCalledWith(
                expect.objectContaining({trace}), expect.any(Array), casterToken, "radiant", expect.anything());
            const logCall = socket.executeAsGM.mock.calls.findLast(call => call[0] === "logCardPlayed");
            expect(logCall[2]).not.toHaveProperty("trace");
            // …et une seconde résolution de la même activité n'en a plus.
            expect(Fx.consumeTraceFor(subject)).toBeNull();
        });

        it("fige la sélection courante quand le module n'a dressé aucune liste", () => {
            const hero = {id: "h1"};
            Hooks.call.mockImplementation((_name, aim) => {
                aim.handled = true;
            });
            vi.spyOn(Constants, "currentTargets", "get").mockReturnValue([hero]);
            const activity = lineActivity();

            getHook("dnd5e.preUseActivity")(activity, {}, {}, {});

            expect(TargetingPredicates.consumeTargetsFor(activity)).toEqual([hero]);
        });

        it("prélève le coût d'une activité sans dés dont un module a réglé la sélection", () => {
            Hooks.call.mockImplementation((_name, aim) => {
                aim.handled = true;
            });
            const consume = vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            vi.spyOn(ResourceHandler, "applyHpModification").mockImplementation(() => {});
            const activity = {...lineActivity(), type: "utility"};

            getHook("dnd5e.preUseActivity")(activity, {}, {}, {});

            expect(consume).toHaveBeenCalledWith(activity.item.system.fq, activity.actor);
        });

        it("refuse l'usage, sans coût, quand un module le refuse", () => {
            Hooks.call.mockReturnValue(false);
            const consume = vi.spyOn(ResourceHandler, "consumeResources").mockImplementation(() => {});
            const remember = vi.spyOn(TargetingPredicates, "rememberTargetsFor");
            const activity = {...lineActivity(), type: "utility"};

            const result = getHook("dnd5e.preUseActivity")(activity, {}, {}, {});

            expect(result).toBe(false);
            expect(consume).not.toHaveBeenCalled();
            expect(remember).not.toHaveBeenCalled();
        });

        it("ne propose rien tant que les ressources manquent", () => {
            ResourceHandler.checkResources.mockReturnValue(false);

            getHook("dnd5e.preUseActivity")(lineActivity(), {}, {}, {});

            expect(Hooks.call).not.toHaveBeenCalledWith("fq-card-engine.aimActivity", expect.anything());
        });

        it("garde son propre jugement quand aucun module ne répond", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "t1"}]);
            const evaluate = vi.spyOn(ResourceHandler, "evaluateTargeting").mockReturnValue({
                verdict: ResourceHandler.TARGETING_VERDICT.OUT_OF_REACH, targets: [{id: "t1"}], outOfReach: []});
            vi.spyOn(ResourceHandler, "warnTargeting").mockImplementation(() => {});

            const result = getHook("dnd5e.preUseActivity")(lineActivity(), {}, {}, {});

            expect(evaluate).toHaveBeenCalled();
            expect(result).toBe(false);
        });
    });

    describe("dnd5e.summonToken", () => {
        afterEach(() => {
            globalThis.FqCardEngineModule = undefined;
            game.combat = null;
        });

        it("marque le jeton d'une créature invoquée par un combattant", () => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            game.combat = {id: "fightId", combatants: [{tokenId: "necroTokenId", initiative: 14}]};
            const tokenData = {name: "Goule"};

            getHook("dnd5e.summonToken")({actor: {token: {id: "necroTokenId"}}}, {}, tokenData, {});

            expect(tokenData.flags["fq-card-engine"].summoned)
                .toEqual({combatId: "fightId", summonerTokenId: "necroTokenId"});
        });

        it("laisse intact le jeton d'une invocation hors combat", () => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            game.combat = null;
            const tokenData = {name: "Goule"};

            getHook("dnd5e.summonToken")({actor: {token: {id: "necroTokenId"}}}, {}, tokenData, {});

            expect(tokenData).toEqual({name: "Goule"});
        });
    });
});
