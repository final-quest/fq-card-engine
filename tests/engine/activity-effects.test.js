import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {
        executeAsGM: vi.fn()
    }
}));

import {socket} from "../../src/hook/integration/socketlib.hook.js";
import ActivityEffects from "../../src/domain/engine/shared/activity-effects.js";
import Fx from "../../src/domain/engine/shared/fx.js";
import RollService from "../../src/domain/engine/roll/roll-service.js";
import RollReport from "../../src/domain/engine/roll/roll-report.js";

/**
 * Effets d'une activité dnd5e posés par le moteur
 * (`src/domain/engine/shared/activity-effects.js`) : la capacité d'un PNJ pose
 * ses effets sur ses cibles, ou sur lui-même, sans que personne ne clique.
 *
 * Les effets ont la forme de ceux des compendiums de sorts de PNJ : leurs
 * changements sous `system.changes`, leurs réglages DAE sous `flags.dae`.
 */

const FQ_ORIGIN = "FQ Effect";
const SCOPE = "fq-card-engine";

/**
 * Un effet d'objet, tel qu'un sort de PNJ le porte.
 *
 * @param {object}   [options]
 * @param {string}   [options.id]        - Son id sur l'objet.
 * @param {string}   [options.name]      - Son nom.
 * @param {object[]} [options.changes]   - Ses changements (`key`, `value`, `type`).
 * @param {object}   [options.duration]  - Sa durée.
 * @param {boolean}  [options.self]      - Réglage DAE « s'applique à soi ».
 * @param {string}   [options.stackable] - Réglage DAE de cumul.
 *
 * @returns {object} L'effet.
 */
function itemEffect({
    id = "effect-1", name = "Poisoned Sting", changes = [],
    duration = {value: 4, units: "rounds", expiry: null, expired: false},
    self = false, stackable = "multi"
} = {}) {
    return {
        _id: id, name, transfer: false, disabled: false, origin: null, duration,
        flags: {dae: {selfTarget: self, stackable}},
        system: {changes}
    };
}

/**
 * Un jeton ciblé, avec son acteur et les effets qu'il porte déjà.
 *
 * @param {string}   id        - L'id du jeton.
 * @param {object[]} [effects] - Les effets que son acteur porte.
 *
 * @returns {object} Le jeton.
 */
function tokenOf(id, effects = []) {
    return {id, name: `Cible ${id}`, uuid: `Scene.s.Token.${id}`, actor: {uuid: `Actor.${id}`, effects}};
}

/**
 * Une activité dnd5e et l'acteur qui l'utilise.
 *
 * @param {object[]} effects    - Les effets de l'objet.
 * @param {object}   [options]
 * @param {object[]} [options.profiles] - Les profils d'effet de l'activité ; par défaut un par effet.
 * @param {object}   [options.rollData] - Les données de jet de l'acteur.
 * @param {object[]} [options.carried]  - Les effets que l'acteur porte déjà.
 *
 * @returns {object} L'activité.
 */
function activityWith(effects, {profiles, rollData = {}, carried = []} = {}) {
    const actor = {
        id: "monster-1", uuid: "Actor.monster-1", effects: carried,
        token: {id: "monster-token", name: "Scorpion"},
        getRollData: () => rollData,
        deleteEmbeddedDocuments: vi.fn()
    };
    const byId = new Map(effects.map(effect => [effect._id, effect]));
    return {
        type: "attack", actor,
        item: {actor, effects: {get: id => byId.get(id)}},
        effects: profiles ?? effects.map(effect => ({_id: effect._id}))
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    globalThis.ActiveEffect = {implementation: {create: vi.fn()}};
    game.canvas = {scene: {tokens: []}};
    game.combat = null;
});

afterEach(() => {
    vi.restoreAllMocks();
});

describe("ActivityEffects.has", () => {
    it("dit si l'activité désigne au moins un effet", () => {
        expect(ActivityEffects.has(activityWith([itemEffect()]))).toBe(true);
        expect(ActivityEffects.has(activityWith([]))).toBe(false);
        expect(ActivityEffects.has(null)).toBe(false);
    });

    it("s'en tient aux effets du niveau courant quand dnd5e sait le dire", () => {
        const activity = activityWith([itemEffect()]);
        activity.applicableEffects = [];

        expect(ActivityEffects.has(activity)).toBe(false);
    });
});

describe("ActivityEffects.reachesOthers", () => {
    it("dit si un effet de l'activité vise ses cibles plutôt que celui qui agit", () => {
        expect(ActivityEffects.reachesOthers(activityWith([itemEffect()]))).toBe(true);
        expect(ActivityEffects.reachesOthers(activityWith([itemEffect({self: true})]))).toBe(false);
    });

    it("un seul effet sur autrui suffit, même à côté d'un effet sur soi", () => {
        const activity = activityWith([itemEffect({id: "self", self: true}), itemEffect({id: "other"})]);

        expect(ActivityEffects.reachesOthers(activity)).toBe(true);
    });

    it("reconnaît aussi le réglage DAE « à chaque usage » comme un effet sur soi", () => {
        const effect = itemEffect();
        effect.flags.dae = {selfTargetAlways: true};

        expect(ActivityEffects.reachesOthers(activityWith([effect]))).toBe(false);
    });

    it("ne compte pas un effet que l'objet ne porte plus", () => {
        const activity = activityWith([], {profiles: [{_id: "disparu"}]});

        expect(ActivityEffects.reachesOthers(activity)).toBe(false);
    });

    it("s'en tient aux effets du niveau courant, et ne lève rien sans activité", () => {
        const activity = activityWith([itemEffect()]);
        activity.applicableEffects = [];

        expect(ActivityEffects.reachesOthers(activity)).toBe(false);
        expect(ActivityEffects.reachesOthers(activityWith([]))).toBe(false);
        expect(ActivityEffects.reachesOthers(null)).toBe(false);
    });
});

describe("ActivityEffects.prepare", () => {
    it("retient l'effet pour chaque cible et l'inscrit au rapport", async () => {
        const report = new RollReport();
        const targets = [tokenOf("t1"), tokenOf("t2")];
        const activity = activityWith([itemEffect({
            changes: [{key: "system.fq.attributes.critical", value: -1, type: "add"}]
        })]);

        const pending = await ActivityEffects.prepare(activity, {targets, report});

        expect(pending).toHaveLength(1);
        expect(pending[0].self).toBe(false);
        expect(pending[0].carriers).toEqual(targets);
        expect(report.effects).toEqual([
            {targetTokenId: "t1", targetName: "Cible t1", effects: [{label: "Poisoned Sting", count: 1}]},
            {targetTokenId: "t2", targetName: "Cible t2", effects: [{label: "Poisoned Sting", count: 1}]}
        ]);
    });

    it("ne crée rien : l'effet attend que le résultat soit montré", async () => {
        await ActivityEffects.prepare(activityWith([itemEffect()]), {targets: [tokenOf("t1")]});

        expect(socket.executeAsGM).not.toHaveBeenCalled();
        expect(ActiveEffect.implementation.create).not.toHaveBeenCalled();
    });

    it("détache la copie de l'objet et la marque comme effet de combat posé par l'acteur", async () => {
        const effect = itemEffect({changes: [{key: "system.fq.action.max", value: -2, type: "add"}]});
        effect.flags[SCOPE] = {kept: true};

        const [{data}] = await ActivityEffects.prepare(activityWith([effect]), {targets: [tokenOf("t1")]});

        expect(data._id).toBeUndefined();
        expect(data.transfer).toBe(false);
        expect(data.disabled).toBe(false);
        expect(data.origin).toBe(FQ_ORIGIN);
        expect(data.flags[SCOPE]).toEqual({kept: true, casterId: "monster-1"});
        expect(data.flags.dae).toEqual({selfTarget: false, stackable: "multi"});
        // Une copie : l'effet de l'objet n'est pas touché.
        expect(effect._id).toBe("effect-1");
        expect(effect.origin).toBeNull();
    });

    it("laisse tels quels les changements sans référence : un nombre, un texte", async () => {
        const changes = [
            {key: "system.attributes.movement.speeds.walk", value: -5, type: "add"},
            {key: "macro.tokenMagic", value: "glacial-aura", type: "custom"}
        ];
        vi.spyOn(RollService, "rollDiceSync");

        const [{data}] = await ActivityEffects.prepare(
            activityWith([itemEffect({changes})]), {targets: [tokenOf("t1")]});

        expect(data.system.changes.map(change => change.value)).toEqual([-5, "glacial-aura"]);
        expect(RollService.rollDiceSync).not.toHaveBeenCalled();
    });

    it("résout une référence @ sur celui qui agit, pas sur sa cible : les dégâts par tour de Thorns", async () => {
        const effect = itemEffect({
            name: "Thorns",
            changes: [{key: "system.fq.bonus.dot", value: "+(1 + @abilities.wis.mod)[poison]", type: "add"}]
        });
        const activity = activityWith([effect], {rollData: {abilities: {wis: {mod: 3}}}});

        const [{data}] = await ActivityEffects.prepare(activity, {targets: [tokenOf("t1")]});

        // Un morceau de formule : résolu, jamais numérisé, et toujours signé.
        expect(data.system.changes[0].value).toBe("+(1 + 3)[poison]");
    });

    it("signe un morceau de formule saisi sans opérateur, qui se concaténerait mal", async () => {
        const effect = itemEffect({changes: [{key: "system.fq.bonus.dot", value: "1[poison]", type: "add"}]});

        const [{data}] = await ActivityEffects.prepare(activityWith([effect]), {targets: [tokenOf("t1")]});

        expect(data.system.changes[0].value).toBe("+1[poison]");
    });

    it("numérise un changement chiffré une fois sa référence résolue, comme pour une carte", async () => {
        vi.spyOn(RollService, "rollDiceSync").mockReturnValue(-2);
        const effect = itemEffect({changes: [{key: "system.fq.attributes.evasion", value: "-@abilities.str.mod", type: "add"}]});
        const activity = activityWith([effect], {rollData: {abilities: {str: {mod: 2}}}});

        const [{data}] = await ActivityEffects.prepare(activity, {targets: [tokenOf("t1")]});

        expect(RollService.rollDiceSync).toHaveBeenCalledWith("-2");
        expect(data.system.changes[0].value).toBe(-2);
    });

    it("laisse en place une référence que l'acteur ne porte pas : elle se résoudra sur le porteur", async () => {
        vi.spyOn(RollService, "rollDiceSync");
        const effect = itemEffect({changes: [{key: "system.attributes.hp.max", value: "@attributes.hp.value", type: "override"}]});

        const [{data}] = await ActivityEffects.prepare(activityWith([effect]), {targets: [tokenOf("t1")]});

        expect(data.system.changes[0].value).toBe("@attributes.hp.value");
        expect(RollService.rollDiceSync).not.toHaveBeenCalled();
    });

    it("importe la macro d'un changement macro.execute, que DAE doit pouvoir lancer", async () => {
        vi.spyOn(Fx, "importMacroFromCompendium").mockResolvedValue();
        const effect = itemEffect({changes: [{key: "macro.execute", value: "PersistAura jb2a.fire_ring", type: "custom"}]});

        const [{data}] = await ActivityEffects.prepare(activityWith([effect]), {targets: [tokenOf("t1")]});

        expect(Fx.importMacroFromCompendium).toHaveBeenCalledWith("PersistAura jb2a.fire_ring");
        expect(data.system.changes[0].value).toBe("PersistAura jb2a.fire_ring");
    });

    it("inscrit les cibles de l'activité sur un effet à macro : la macro n'en saura rien d'autre", async () => {
        vi.spyOn(Fx, "importMacroFromCompendium").mockResolvedValue();
        const effect = itemEffect({self: true, changes: [{key: "macro.execute", value: "Charge", type: "custom"}]});

        const [{data}] = await ActivityEffects.prepare(activityWith([effect]), {targets: [tokenOf("t1"), tokenOf("t2")]});

        expect(data.flags[SCOPE].targets).toEqual(["Scene.s.Token.t1", "Scene.s.Token.t2"]);
    });

    it("cache l'icône de jeton d'un effet qui porte le nom d'un statut compté", async () => {
        const [{data: counted}] = await ActivityEffects.prepare(
            activityWith([itemEffect({name: "Poison"})]), {targets: [tokenOf("t1")]});
        const [{data: other}] = await ActivityEffects.prepare(
            activityWith([itemEffect({name: "Poisoned Sting"})]), {targets: [tokenOf("t1")]});

        expect(counted.showIcon).toBe(0);
        expect(other.showIcon).toBeUndefined();
    });

    it("un effet daté hors combat garde son origine : il ne tombe pas avec le combat", async () => {
        const hours = itemEffect({duration: {value: 1, units: "hours"}});
        const endless = itemEffect({id: "effect-2", name: "Swallow", duration: {value: null, units: "seconds"}});

        const pending = await ActivityEffects.prepare(activityWith([hours, endless]), {targets: [tokenOf("t1")]});

        expect(pending[0].data.origin).toBeNull();
        // Sans durée, l'effet dure le combat : il lui appartient.
        expect(pending[1].data.origin).toBe(FQ_ORIGIN);
    });

    describe("sauvegarde", () => {
        /**
         * Un rapport où `saved` a réussi sa sauvegarde et `failed` l'a ratée.
         *
         * @returns {RollReport} Le rapport.
         */
        function reportOfSaves() {
            const report = new RollReport();
            report.hits.push(
                {kind: "save", targetTokenId: "saved", defended: true},
                {kind: "save", targetTokenId: "failed", defended: false});
            return report;
        }

        it("ne retient que les cibles qui ont raté leur sauvegarde", async () => {
            const report = reportOfSaves();
            const targets = [tokenOf("saved"), tokenOf("failed")];

            const pending = await ActivityEffects.prepare(activityWith([itemEffect()]), {targets, report});

            expect(pending[0].carriers.map(token => token.id)).toEqual(["failed"]);
            expect(report.effects.map(entry => entry.targetTokenId)).toEqual(["failed"]);
        });

        it("un effet « même sauvegarde réussie » se pose sur toutes", async () => {
            const targets = [tokenOf("saved"), tokenOf("failed")];
            const activity = activityWith([itemEffect()], {profiles: [{_id: "effect-1", onSave: true}]});

            const pending = await ActivityEffects.prepare(activity, {targets, report: reportOfSaves()});

            expect(pending[0].carriers.map(token => token.id)).toEqual(["saved", "failed"]);
        });

        it("toutes les cibles ont sauvegardé : rien à poser, rien au rapport", async () => {
            const report = reportOfSaves();

            const pending = await ActivityEffects.prepare(
                activityWith([itemEffect()]), {targets: [tokenOf("saved")], report});

            expect(pending).toEqual([]);
            expect(report.effects).toEqual([]);
        });

        it("un jet pour toucher paré ne protège pas de l'effet, comme pour une carte", async () => {
            const report = new RollReport();
            report.hits.push({kind: "ac", targetTokenId: "t1", defended: true});

            const pending = await ActivityEffects.prepare(
                activityWith([itemEffect()]), {targets: [tokenOf("t1")], report});

            expect(pending[0].carriers.map(token => token.id)).toEqual(["t1"]);
        });
    });

    describe("effet « sur soi »", () => {
        it("va à celui qui agit, quelles que soient ses cibles, et se lit sous son jeton au rapport", async () => {
            const report = new RollReport();
            const activity = activityWith([itemEffect({name: "Exciting Strike", self: true})]);

            const pending = await ActivityEffects.prepare(activity, {targets: [tokenOf("t1")], report});

            expect(pending[0].self).toBe(true);
            expect(pending[0].actor).toBe(activity.actor);
            expect(pending[0].carriers).toEqual([]);
            expect(report.effects).toEqual([
                {targetTokenId: "monster-token", targetName: "Scorpion", effects: [{label: "Exciting Strike", count: 1}]}
            ]);
        });

        it("se retient même sans aucune cible ni sauvegarde ratée", async () => {
            const report = new RollReport();
            report.hits.push({kind: "save", targetTokenId: "t1", defended: true});

            const pending = await ActivityEffects.prepare(
                activityWith([itemEffect({self: true})]), {targets: [tokenOf("t1")], report});

            expect(pending).toHaveLength(1);
        });

        it("reconnaît aussi le réglage DAE « à chaque usage »", async () => {
            const effect = itemEffect({name: "Focus"});
            effect.flags.dae = {selfTargetAlways: true};

            const pending = await ActivityEffects.prepare(activityWith([effect]), {targets: [tokenOf("t1")]});

            expect(pending[0].self).toBe(true);
        });

        it("selfOnly écarte les effets sur autrui : leur bouton reste sur la carte d'usage", async () => {
            const onTarget = itemEffect({id: "effect-1", name: "Rocher soulevé"});
            const onSelf = itemEffect({id: "effect-2", name: "Focus", self: true});

            const pending = await ActivityEffects.prepare(
                activityWith([onTarget, onSelf]), {targets: [tokenOf("t1")], selfOnly: true});

            expect(pending.map(entry => entry.data.name)).toEqual(["Focus"]);
        });
    });

    it("ignore un effet que l'objet ne porte plus", async () => {
        const activity = activityWith([], {profiles: [{_id: "gone"}]});

        expect(await ActivityEffects.prepare(activity, {targets: [tokenOf("t1")]})).toEqual([]);
    });

    it("retrouve l'effet par dnd5e quand le profil sait le rendre (effet d'un autre document)", async () => {
        const effect = itemEffect({name: "Venimous Bite"});
        const activity = activityWith([], {profiles: [{_id: "elsewhere", getEffect: async () => effect}]});

        const pending = await ActivityEffects.prepare(activity, {targets: [tokenOf("t1")]});

        expect(pending[0].data.name).toBe("Venimous Bite");
    });

    it("ne prépare rien sans acteur ni effet", async () => {
        expect(await ActivityEffects.prepare(null)).toEqual([]);
        expect(await ActivityEffects.prepare({effects: [{_id: "x"}]})).toEqual([]);
        expect(await ActivityEffects.prepare(activityWith([]), {targets: [tokenOf("t1")]})).toEqual([]);
    });
});

describe("ActivityEffects.apply", () => {
    it("fait poser l'effet par le MJ sur chaque cible, désignée par sa référence", async () => {
        const targets = [tokenOf("t1"), tokenOf("t2")];
        const pending = await ActivityEffects.prepare(activityWith([itemEffect()]), {targets});

        await ActivityEffects.apply(pending, null);

        expect(socket.executeAsGM.mock.calls).toEqual([
            ["addEffectForTarget", pending[0].data, "Scene.s.Token.t1"],
            ["addEffectForTarget", pending[0].data, "Scene.s.Token.t2"]
        ]);
        expect(ActiveEffect.implementation.create).not.toHaveBeenCalled();
    });

    it("crée un effet « sur soi » directement sur l'acteur qui agit", async () => {
        const activity = activityWith([itemEffect({name: "Focus", self: true})]);
        const pending = await ActivityEffects.prepare(activity, {targets: [tokenOf("t1")]});

        await ActivityEffects.apply(pending, null);

        expect(ActiveEffect.implementation.create).toHaveBeenCalledWith(pending[0].data, {parent: activity.actor});
        expect(socket.executeAsGM).not.toHaveBeenCalled();
    });

    it("cumul « aucun » : l'effet déjà porté par la cible est retiré avant d'être reposé", async () => {
        const carried = {id: "old", name: "Knock Down", origin: FQ_ORIGIN};
        const target = tokenOf("t1", [carried, {id: "other", name: "Poison", origin: FQ_ORIGIN}]);
        const pending = await ActivityEffects.prepare(
            activityWith([itemEffect({name: "Knock Down", stackable: "none"})]), {targets: [target]});

        await ActivityEffects.apply(pending, null);

        expect(socket.executeAsGM.mock.calls).toEqual([
            ["removeEffectForTarget", "Scene.s.Token.t1", "old"],
            ["addEffectForTarget", pending[0].data, "Scene.s.Token.t1"]
        ]);
    });

    it("cumul « aucun » sur soi : Courir ne double pas la vitesse deux fois", async () => {
        const carried = {id: "old", name: "Courir", origin: FQ_ORIGIN};
        const activity = activityWith(
            [itemEffect({name: "Courir", self: true, stackable: "none"})], {carried: [carried]});
        const pending = await ActivityEffects.prepare(activity);

        await ActivityEffects.apply(pending, null);

        expect(activity.actor.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["old"]);
        expect(ActiveEffect.implementation.create).toHaveBeenCalledTimes(1);
    });

    it("cumul « aucun, par nom » de DAE : remplacé de la même façon", async () => {
        const target = tokenOf("t1", [{id: "old", name: "Knock Down", origin: FQ_ORIGIN}]);
        const pending = await ActivityEffects.prepare(
            activityWith([itemEffect({name: "Knock Down", stackable: "noneName"})]), {targets: [target]});

        await ActivityEffects.apply(pending, null);

        expect(socket.executeAsGM.mock.calls.map(call => call[0])).toEqual(["removeEffectForTarget", "addEffectForTarget"]);
    });

    it("un effet qui se cumule s'ajoute à celui déjà porté, sans rien retirer", async () => {
        const target = tokenOf("t1", [{id: "old", name: "Poisoned Sting", origin: FQ_ORIGIN}]);
        const pending = await ActivityEffects.prepare(activityWith([itemEffect()]), {targets: [target]});

        await ActivityEffects.apply(pending, null);

        expect(socket.executeAsGM.mock.calls.map(call => call[0])).toEqual(["addEffectForTarget"]);
    });

    it("cumul « aucun » : un effet du même nom posé hors du moteur n'est pas retiré", async () => {
        const target = tokenOf("t1", [{id: "manual", name: "Knock Down", origin: "Actor.x.Item.y"}]);
        const pending = await ActivityEffects.prepare(
            activityWith([itemEffect({name: "Knock Down", stackable: "none"})]), {targets: [target]});

        await ActivityEffects.apply(pending, null);

        expect(socket.executeAsGM.mock.calls.map(call => call[0])).toEqual(["addEffectForTarget"]);
    });

    it("des dégâts par tour posés sur soi pendant son tour expirent à la fin de ce tour, après leur dernier tic", async () => {
        const effect = itemEffect({
            name: "Regrowth", self: true, duration: {value: 2, units: "rounds", expiry: null},
            changes: [{key: "system.fq.bonus.dot", value: "-3", type: "add"}]
        });
        const activity = activityWith([effect]);
        game.combat = {started: true, combatant: {actor: activity.actor}};
        const pending = await ActivityEffects.prepare(activity);

        await ActivityEffects.apply(pending, null);

        const [created] = ActiveEffect.implementation.create.mock.calls[0];
        expect(created.duration).toEqual({value: 2, units: "rounds", expiry: "turnEnd"});
    });

    it("ne fait rien sans effet en attente", async () => {
        await ActivityEffects.apply(null);
        await ActivityEffects.apply([]);

        expect(socket.executeAsGM).not.toHaveBeenCalled();
        expect(ActiveEffect.implementation.create).not.toHaveBeenCalled();
    });
});
