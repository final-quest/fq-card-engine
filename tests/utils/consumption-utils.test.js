import {afterEach, beforeEach, describe, expect, it, test, vi} from "vitest";
import ResourceHandler from "../../src/domain/engine/shared/resource-handler.js";
import Constants from "../../src/domain/constants.js";
import Geometry from "../../src/domain/engine/shared/geometry.js";

describe("ResourceHandler", () => {

    const resources = {action: -1, mana: -1, zeal: -1, hp: -1};
    const actor = {
        system: {
            fq: {
                action: {value: 2},
                mana: {value: 2},
                zeal: {value: 2}
            },
            attributes: {hp: {value: 2}}
        },
        update: vi.fn().mockResolvedValue(null)
    };

    beforeEach(() => {
        vi.clearAllMocks();
    });

    test("checkResourcesNoActor", () => {
        const result = ResourceHandler.checkResources(null, null);
        expect(result).toEqual(true);
    });

    test("checkResourcesNotEnoughHp", () => {
        const result = ResourceHandler.checkResources(
            {hp: -7},
            {system: {attributes: {hp: {value: 6}}}});
        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        expect(result).toEqual(false);
    });

    test("checkResourcesNotEnoughAction", () => {
        const result = ResourceHandler.checkResources(
            {action: -7},
            {system: {fq: {action: {value: 6}}}});
        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        expect(result).toEqual(false);
    });

    test("checkResourcesNotEnoughMana", () => {
        const result = ResourceHandler.checkResources(
            {mana: -7},
            {system: {fq: {mana: {value: 6}}}});
        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        expect(result).toEqual(false);
    });

    test("checkResourcesNotEnoughZeal", () => {
        const result = ResourceHandler.checkResources(
            {zeal: -7},
            {system: {fq: {zeal: {value: 6}}}});
        expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        expect(result).toEqual(false);
    });

    // Le coût en défausse ne se lit sur aucune réserve : il est hors du périmètre
    // de `checkResources` (cf. tests/engine/discard-cost.test.js).
    test("checkResourcesIgnoreLeCoutEnDefausse", () => {
        const result = ResourceHandler.checkResources({drop: -99}, actor);
        expect(ChatMessage.create).toHaveBeenCalledTimes(0);
        expect(result).toEqual(true);
    });

    test("checkResourcesOk", () => {
        const result = ResourceHandler.checkResources(resources, actor);
        expect(ChatMessage.create).toHaveBeenCalledTimes(0);
        expect(result).toEqual(true);
    });

    describe("un jeu refusé faute de réserve s'annonce à l'interface", () => {
        test.each([
            ["hp", {hp: -7}, {system: {attributes: {hp: {value: 6}}}}],
            ["action", {action: -7}, {system: {fq: {action: {value: 6}}}}],
            ["mana", {mana: -7}, {system: {fq: {mana: {value: 6}}}}],
            ["zeal", {zeal: -7}, {system: {fq: {zeal: {value: 6}}}}]
        ])("réserve « %s » insuffisante : le hook nomme l'acteur et la réserve", (field, costs, poor) => {
            ResourceHandler.checkResources(costs, poor);

            expect(Hooks.callAll).toHaveBeenCalledExactlyOnceWith(ResourceHandler.COST_REFUSED_HOOK, poor, field);
        });

        test("plusieurs réserves insuffisantes : seule la première contrôlée est annoncée, comme l'avertissement", () => {
            const poor = {system: {fq: {action: {value: 0}, mana: {value: 0}}}};

            ResourceHandler.checkResources({mana: -1, action: -1}, poor);

            expect(Hooks.callAll).toHaveBeenCalledExactlyOnceWith(ResourceHandler.COST_REFUSED_HOOK, poor, "action");
        });

        test("vérification silencieuse : rien n'est annoncé — personne n'a rien tenté", () => {
            const result = ResourceHandler.checkResources({action: -7}, {system: {fq: {action: {value: 6}}}}, {silent: true});

            expect(result).toBe(false);
            expect(Hooks.callAll).not.toHaveBeenCalled();
        });

        test("jeu payable, ou sans acteur : rien n'est annoncé", () => {
            ResourceHandler.checkResources(resources, actor);
            ResourceHandler.checkResources({action: -7}, null);

            expect(Hooks.callAll).not.toHaveBeenCalled();
        });
    });

    test("checkResources silencieux : même verdict, sans rien publier", () => {
        const result = ResourceHandler.checkResources({mana: -7}, actor, {silent: true});
        expect(ChatMessage.create).not.toHaveBeenCalled();
        expect(result).toEqual(false);
    });

    describe("missingResource — nommer la réserve qui manque, sans rien publier", () => {
        test.each([
            ["hp", {hp: -3}],
            ["action", {action: -3}],
            ["mana", {mana: -3}],
            ["zeal", {zeal: -3}]
        ])("%s insuffisant", (field, costs) => {
            expect(ResourceHandler.missingResource(costs, actor)).toBe(field);
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });

        test("tout est payable : rien ne manque", () => {
            expect(ResourceHandler.missingResource(resources, actor)).toBeNull();
        });

        test("tout juste de quoi payer : rien ne manque", () => {
            expect(ResourceHandler.missingResource({action: -2, mana: -2, zeal: -2, hp: -2}, actor)).toBeNull();
        });

        test("plusieurs réserves insuffisantes : la première de l'ordre de contrôle, celle que le refus du jeu signale", () => {
            expect(ResourceHandler.missingResource({zeal: -9, mana: -9, action: -9}, actor)).toBe("action");
            expect(ResourceHandler.missingResource({zeal: -9, hp: -9}, actor)).toBe("hp");
        });

        test("un gain n'est jamais un manque", () => {
            expect(ResourceHandler.missingResource({action: 5, mana: 0}, {system: {fq: {action: {value: 0}, mana: {value: 0}}}}))
                .toBeNull();
        });

        test("le coût en défausse n'est pas une réserve", () => {
            expect(ResourceHandler.missingResource({drop: -99}, actor)).toBeNull();
        });

        test.each([
            ["sans acteur", {mana: -3}, null],
            ["sans coût", null, actor],
            ["sans coût ni acteur", undefined, undefined]
        ])("%s : rien ne manque", (_label, costs, payer) => {
            expect(ResourceHandler.missingResource(costs, payer)).toBeNull();
        });

        test("le verdict est celui de checkResources", () => {
            for (const costs of [{hp: -3}, {action: -3}, {mana: -1}, {zeal: -2}, {}, {mana: -3, action: -1}]) {
                expect(ResourceHandler.missingResource(costs, actor) === null)
                    .toBe(ResourceHandler.checkResources(costs, actor, {silent: true}));
            }
        });
    });

    describe("isDown — l'acteur est-il à terre ?", () => {
        const withHp = value => ({system: {attributes: {hp: {value}}}});

        test.each([
            ["0 point de vie", withHp(0)],
            ["points de vie négatifs", withHp(-4)],
            ["0 écrit en texte", withHp("0")]
        ])("%s : oui", (_label, target) => {
            expect(ResourceHandler.isDown(target)).toBe(true);
        });

        test.each([
            ["1 point de vie", withHp(1)],
            ["pleine santé", withHp(20)],
            ["points de vie non chiffrés", withHp("—")],
            ["points de vie absents", withHp(undefined)],
            ["acteur sans points de vie", {system: {attributes: {}}}],
            ["acteur sans données", {}],
            ["aucun acteur", undefined],
            ["null", null]
        ])("%s : non", (_label, target) => {
            expect(ResourceHandler.isDown(target)).toBe(false);
        });

        test("des points de vie temporaires ne relèvent pas", () => {
            expect(ResourceHandler.isDown({system: {attributes: {hp: {value: 0, temp: 8}}}})).toBe(true);
        });
    });

    describe("touchesReserve — une mise à jour d'acteur change-t-elle ce qu'il peut payer ?", () => {
        test.each([
            ["points de vie", {system: {attributes: {hp: {value: 4}}}}],
            ["points d'action", {system: {fq: {action: {value: 1}}}}],
            ["mana", {system: {fq: {mana: {value: 0}}}}],
            ["zèle", {system: {fq: {zeal: {value: 3}}}}],
            ["une réserve ramenée à zéro", {system: {fq: {action: {value: 0}}}}],
            ["une clé à plat", {"system.fq.mana.value": 2}]
        ])("%s : oui", (_label, change) => {
            expect(ResourceHandler.touchesReserve(change)).toBe(true);
        });

        test.each([
            ["un plafond", {system: {fq: {mana: {max: 12}}}}],
            ["des points de vie temporaires", {system: {attributes: {hp: {temp: 5}}}}],
            ["un autre champ", {system: {fq: {bonus: {range: 1}}}}],
            ["le nom", {name: "Héros"}],
            ["des drapeaux", {flags: {"fq-card-engine": {x: 1}}}],
            ["rien", {}],
            ["aucune donnée", undefined],
            ["null", null]
        ])("%s : non", (_label, change) => {
            expect(ResourceHandler.touchesReserve(change)).toBe(false);
        });
    });

    test("checkConsumeResources", () => {
        ResourceHandler.consumeResources(resources, actor);
        // Trois réserves, les PV exclus : ils s'appliquent à part, une fois les
        // effets du choix posés (cf. `applyHpModification`).
        expect(actor.update).toHaveBeenCalledTimes(3);
        ResourceHandler.applyHpModification(resources, actor);
        expect(actor.update).toHaveBeenCalledTimes(4);
    });

    // ─── consumeResources — branches spéciales et plafonds ─────────────────────

    describe("ResourceHandler.consumeResources — branches spéciales", () => {
        it("ignore le coût en défausse : il se paie en cartes, pas sur une réserve", () => {
            const localActor = {system: {fq: {}}, update: vi.fn()};
            ResourceHandler.consumeResources({drop: -10}, localActor);
            expect(localActor.update).not.toHaveBeenCalled();
        });

        it("déduit du score de sacrifice au plus xmax, et laisse le reliquat", () => {
            const localActor = {system: {fq: {minions: {sacrificedMinion: 6}}}, update: vi.fn()};
            ResourceHandler.consumeResources({xvalue: "fq.minions.sacrificedMinion", xmax: 4}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.fq.minions.sacrificedMinion": 2});
        });

        it("ne déduit que ce que le score contient quand il est sous le plafond", () => {
            const localActor = {system: {fq: {minions: {sacrificedMinion: 3}}}, update: vi.fn()};
            ResourceHandler.consumeResources({xvalue: "fq.minions.sacrificedMinion", xmax: 4}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.fq.minions.sacrificedMinion": 0});
        });

        it("vide le score quand la carte ne déclare aucun plafond", () => {
            const localActor = {system: {fq: {minions: {sacrificedMinion: 7}}}, update: vi.fn()};
            ResourceHandler.consumeResources({yvalue: "fq.minions.sacrificedMinion"}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.fq.minions.sacrificedMinion": 0});
        });

        it("ne touche pas aux PV : ils s'appliquent à part, une fois les effets posés", () => {
            const localActor = {system: {attributes: {hp: {value: 18, max: 20, tempmax: 0}}}, update: vi.fn()};
            ResourceHandler.consumeResources({hp: 5}, localActor);
            expect(localActor.update).not.toHaveBeenCalled();
        });

        it("caps mana at its max", () => {
            const localActor = {system: {fq: {mana: {value: 3, max: 5}}}, update: vi.fn()};
            ResourceHandler.consumeResources({mana: 5}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.fq.mana.value": 5});
        });

        it("caps zeal at its max", () => {
            const localActor = {system: {fq: {zeal: {value: 3, max: 8}}}, update: vi.fn()};
            ResourceHandler.consumeResources({zeal: 10}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.fq.zeal.value": 8});
        });

        it("lets action exceed its max (no cap — it is the only uncapped resource)", () => {
            const localActor = {system: {fq: {action: {value: 8, max: 10}}}, update: vi.fn()};
            ResourceHandler.consumeResources({action: 5}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.fq.action.value": 13});
        });
    });

    // ─── poolAmounts — ce qu'un prélèvement déplace, prêt à journaliser ────────

    describe("ResourceHandler.poolAmounts", () => {
        it("relève les trois réserves, coût négatif et gain positif, sans les points de vie", () => {
            expect(ResourceHandler.poolAmounts({action: -1, mana: -2, zeal: 1, hp: -3, drop: -1}))
                .toEqual({action: -1, mana: -2, zeal: 1});
        });

        it("numérise un montant écrit en texte, comme le prélèvement", () => {
            expect(ResourceHandler.poolAmounts({action: "-2", mana: "", zeal: "abc"}))
                .toEqual({action: -2, mana: 0, zeal: 0});
        });

        it("rend null quand aucune réserve ne bouge : il n'y a rien à journaliser", () => {
            expect(ResourceHandler.poolAmounts({action: 0, mana: 0, zeal: 0, hp: -3})).toBeNull();
            expect(ResourceHandler.poolAmounts({})).toBeNull();
            expect(ResourceHandler.poolAmounts(undefined)).toBeNull();
        });
    });

    // ─── applyHpModification — plafond effectif et numérisation ────────────────

    describe("ResourceHandler.applyHpModification", () => {
        /**
         * Un acteur à l'état donné, dont les mises à jour sont espionnées.
         *
         * @param {object} hp - Le bloc de points de vie (value, max, tempmax).
         *
         * @returns {object} L'acteur espionné.
         */
        function actorWithHp(hp) {
            return {system: {attributes: {hp}}, update: vi.fn()};
        }

        it("plafonne le gain au maximum EFFECTIF, bonus de bouclier compris", () => {
            const localActor = actorWithHp({value: 18, max: 20, tempmax: 6});
            ResourceHandler.applyHpModification({hp: 10}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 26});
        });

        it("porte l'estampille de la carte qui coûte ou rend ces points de vie", () => {
            const localActor = actorWithHp({value: 18, max: 20, tempmax: 0});
            const play = {id: "play1", actorId: "hero1", cardName: "FQCARDTITLE.pact", choiceName: null};

            ResourceHandler.applyHpModification({hp: -4}, localActor, play);

            expect(localActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 14},
                {"fq-card-engine": {play}});
        });

        it("applique un coût sans l'écrêter", () => {
            const localActor = actorWithHp({value: 18, max: 20, tempmax: 0});
            ResourceHandler.applyHpModification({hp: -4}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 14});
        });

        it("numérise un montant qu'un script de carte a réécrit en texte", () => {
            const localActor = actorWithHp({value: 20, max: 200, tempmax: 0});
            ResourceHandler.applyHpModification({hp: "17"}, localActor);
            expect(localActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 37});
        });

        it("ignore un montant qui n'est pas un nombre plutôt que d'écrire une valeur absurde", () => {
            const localActor = actorWithHp({value: 20, max: 200, tempmax: 0});
            ResourceHandler.applyHpModification({hp: "(4*@con)+1d12"}, localActor);
            expect(localActor.update).not.toHaveBeenCalled();
        });

        it("ne fait rien sans montant, ni sans acteur", () => {
            const localActor = actorWithHp({value: 20, max: 200, tempmax: 0});
            ResourceHandler.applyHpModification({hp: 0}, localActor);
            expect(localActor.update).not.toHaveBeenCalled();
            expect(() => ResourceHandler.applyHpModification({hp: 5}, null)).not.toThrow();
        });
    });

    // ─── checkIfCanCardCanReachTargets ──────────────────────────────────────────

    describe("ResourceHandler.evaluateTargeting", () => {
        const caster = {id: "casterId", name: "Caster"};
        const V = ResourceHandler.TARGETING_VERDICT;

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("verdict NO_TARGET quand aucune cible", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([]);
            expect(ResourceHandler.evaluateTargeting(caster, 1, 0, 1).verdict).toBe(V.NO_TARGET);
        });

        it("verdict MULTIPLE_NOT_ALLOWED avec plusieurs cibles sans nbTargets", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([{document: {name: "T1"}}, {document: {name: "T2"}}]);
            expect(ResourceHandler.evaluateTargeting(caster, 0, 0, 1).verdict).toBe(V.MULTIPLE_NOT_ALLOWED);
        });

        it("verdict TOO_MANY quand plus de cibles que le nombre autorisé", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([
                {document: {name: "T1"}}, {document: {name: "T2"}}, {document: {name: "T3"}}
            ]);
            expect(ResourceHandler.evaluateTargeting(caster, 2, 0, 1).verdict).toBe(V.TOO_MANY);
        });

        it("verdict NO_CASTER_TOKEN quand le lanceur n'a pas de token sur la scène", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([{document: {name: "T1"}}]);
            game.canvas.scene.tokens = [{actorId: "someoneElse", x: 0, y: 0}];
            expect(ResourceHandler.evaluateTargeting(caster, 1, 0, 1).verdict).toBe(V.NO_CASTER_TOKEN);
        });

        it("verdict OUT_OF_REACH (+ liste des cibles hors portée) quand hors de portée", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([
                {document: {name: "T1", x: 100, y: 100, width: 1, height: 1}}
            ]);
            game.canvas.scene.tokens = [{actorId: "casterId", x: 0, y: 0, width: 1, height: 1}];
            vi.spyOn(Geometry, "getMinDistanceBetweenTwoToken").mockReturnValue(10);

            const {verdict, outOfReach} = ResourceHandler.evaluateTargeting(caster, 1, 0, 5);
            expect(verdict).toBe(V.OUT_OF_REACH);
            expect(outOfReach).toHaveLength(1);
            expect(outOfReach[0].dist).toBe(10);
        });

        it("verdict OK pour une carte sans limite de portée ni de cibles (`infini`)", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([
                {document: {name: "T1", x: 100, y: 100, width: 1, height: 1}},
                {document: {name: "T2", x: 900, y: 900, width: 1, height: 1}},
                {document: {name: "T3", x: 5000, y: 0, width: 1, height: 1}}
            ]);
            game.canvas.scene.tokens = [{actorId: "casterId", x: 0, y: 0, width: 1, height: 1}];
            vi.spyOn(Geometry, "getMinDistanceBetweenTwoToken").mockReturnValue(4000);

            expect(ResourceHandler.evaluateTargeting(caster, "infini", 1, "infini").verdict).toBe(V.OK);
        });

        it("portée sans limite : une cible trop PROCHE reste hors de portée", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([
                {document: {name: "T1", x: 10, y: 0, width: 1, height: 1}}
            ]);
            game.canvas.scene.tokens = [{actorId: "casterId", x: 0, y: 0, width: 1, height: 1}];
            vi.spyOn(Geometry, "getMinDistanceBetweenTwoToken").mockReturnValue(1);

            expect(ResourceHandler.evaluateTargeting(caster, 1, 2, "infini").verdict).toBe(V.OUT_OF_REACH);
        });

        it("verdict OK quand la cible est à portée, sans aucun message de chat", () => {
            vi.spyOn(Constants, "myTargets").mockReturnValue([
                {document: {name: "T1", x: 10, y: 0, width: 1, height: 1}}
            ]);
            game.canvas.scene.tokens = [{actorId: "casterId", x: 0, y: 0, width: 1, height: 1}];
            vi.spyOn(Geometry, "getMinDistanceBetweenTwoToken").mockReturnValue(2);

            expect(ResourceHandler.evaluateTargeting(caster, 1, 0, 5).verdict).toBe(V.OK);
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });

        it("deux PNJ non liés du même acteur : la portée se mesure depuis celui qui agit, pas depuis son jumeau", () => {
            // Deux araignées posées depuis le même acteur, sur une grille de 5.
            // La seconde est au contact de sa cible, la première à huit cases :
            // mesurée depuis la première, la morsure de la seconde était refusée
            // « hors de portée » et son tour s'arrêtait là.
            const first = {id: "tok-1", actorId: "spider", x: 0, y: 0, width: 1, height: 1};
            const second = {id: "tok-2", actorId: "spider", x: 35, y: 0, width: 1, height: 1};
            game.canvas.scene.tokens = [first, second];
            vi.spyOn(Constants, "myTargets").mockReturnValue([
                {document: {name: "Cible", x: 40, y: 0, width: 1, height: 1}}
            ]);

            expect(ResourceHandler.evaluateTargeting({id: "spider", token: second}, 1, 1, 1).verdict).toBe(V.OK);

            const fromFirst = ResourceHandler.evaluateTargeting({id: "spider", token: first}, 1, 1, 1);
            expect(fromFirst.verdict).toBe(V.OUT_OF_REACH);
            expect(fromFirst.outOfReach[0].dist).toBe(8);
        });
    });

    describe("ResourceHandler.warnTargeting", () => {
        const caster = {id: "casterId", name: "Caster"};
        const V = ResourceHandler.TARGETING_VERDICT;

        it("publie WarningMsgNoTarget pour le verdict NO_TARGET", () => {
            ResourceHandler.warnTargeting(caster, {verdict: V.NO_TARGET, nbTargets: 1, minReach: 0, maxReach: 1});
            expect(ChatMessage.create).toHaveBeenCalledTimes(1);
            expect(ChatMessage.create.mock.calls[0][0].content).toContain("WarningMsgNoTarget");
        });

        it("publie un WarningMsgCantReachTarget PAR cible hors portée", () => {
            ResourceHandler.warnTargeting(caster, {
                verdict: V.OUT_OF_REACH, nbTargets: 1, minReach: 0, maxReach: 1,
                outOfReach: [{target: {name: "T1"}, dist: 5}, {target: {name: "T2"}, dist: 6}]
            });
            expect(ChatMessage.create).toHaveBeenCalledTimes(2);
            expect(ChatMessage.create.mock.calls[0][0].content).toContain("WarningMsgCantReachTarget");
        });

        it("ne publie rien pour le verdict OK", () => {
            ResourceHandler.warnTargeting(caster, {verdict: V.OK, nbTargets: 1, minReach: 0, maxReach: 1});
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });
    });

    // ─── determineNbTargets ─────────────────────────────────────────────────────

    describe("ResourceHandler.determineNbTargets", () => {
        it("returns target.value (or 1 by default) for single-target templates", () => {
            expect(ResourceHandler.determineNbTargets({template: {type: "enemy"}, value: 3})).toBe(3);
            expect(ResourceHandler.determineNbTargets({template: {type: "creature"}})).toBe(1);
        });

        it("returns the unlimited keyword for area-of-effect templates", () => {
            expect(ResourceHandler.determineNbTargets({template: {type: "cone"}})).toBe("infini");
            expect(ResourceHandler.determineNbTargets({template: {type: "radius"}})).toBe("infini");
        });

        it("returns 1 by default for unknown/missing template types", () => {
            expect(ResourceHandler.determineNbTargets({template: {type: "unknown"}})).toBe(1);
            expect(ResourceHandler.determineNbTargets({})).toBe(1);
        });
    });

    // ─── validateUseSpellInTurn ─────────────────────────────────────────────────

    describe("ResourceHandler.validateUseSpellInTurn", () => {
        it("warns and returns false when there is no active combat", () => {
            game.combat = undefined;

            const result = ResourceHandler.validateUseSpellInTurn({id: "actorId"});

            expect(result).toBe(false);
            expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        });

        it("warns and returns false when it is not the actor's turn", () => {
            game.combat = {combatant: {actor: {id: "someoneElse"}}};

            const result = ResourceHandler.validateUseSpellInTurn({id: "actorId"});

            expect(result).toBe(false);
            expect(ChatMessage.create).toHaveBeenCalledTimes(1);
        });

        it("returns true when it is the actor's turn in combat", () => {
            game.combat = {combatant: {actor: {id: "actorId"}}};

            const result = ResourceHandler.validateUseSpellInTurn({id: "actorId"});

            expect(result).toBe(true);
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });
    });
});
