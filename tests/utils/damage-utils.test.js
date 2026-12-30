import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import Damage from "../../src/domain/engine/roll/damage.js";

describe("Damage", () => {
    let actor;

    beforeEach(() => {
        vi.clearAllMocks();
        // Façade globale du module, référencée par Damage.applyActorHpModification
        // (`FqCardEngineModule.moduleName`, portée du flag `expireOnDamage`).
        globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
        actor = {
            _id: "targetActorId",
            system: {
                fq: {
                    bonus: {
                        damage: 5,
                        heal: 10
                    },
                    attributes: {
                        critical: 1,
                        evasion: 2
                    }
                }
            }
        };
    });

    it("should build damage dice launcher with bonus", async () => {
        const result = await Damage.buildDamageDiceLauncher(actor, {damage: "1d8", bonusCrit: 1, bonusEva: -9999, minReach: 1, maxReach: 1});
        expect(result).toBeDefined();
        expect(result[0].value).toBeGreaterThan(0);
    });

    it("should build heal dice launcher with bonus", async () => {
        const result = await Damage.buildHealDiceLauncher(actor, {heal: "1d8", bonusCrit: 1, minReach: 1, maxReach: 1});
        expect(result).toBeDefined();
        expect(result[0].value).toBeGreaterThan(0);
    });

    it("should add bonuses to heal", async () => {
        const result = await Damage.addCriticalToHeal(actor, 10, {bonusCrit: 1, minReach: 1, maxReach: 1});
        expect(result).toBeDefined();
        expect(result.length).toBe(1);
        expect(result[0].value >= 10).toBe(true);
    });

    it("should add bonuses to damage", async () => {
        const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: 1, bonusEva: -999, minReach: 1, maxReach: 1});
        expect(result).toBeDefined();
        expect(result.length).toBe(1);
        expect(result[0].value >= 10).toBe(true);
    });

    // ─── rollTotalAsync ───────────────────────────────────────────────────────

    describe("Damage — rollTotalAsync", () => {
        it("rend le total du jet", async () => {
            const result = await Damage.rollTotalAsync("1d20");
            expect(result).toBeGreaterThanOrEqual(1);
            expect(result).toBeLessThanOrEqual(20);
        });

        it("ne publie aucun message : le chat est écrit une seule fois, en fin de résolution", async () => {
            await Damage.rollTotalAsync("1d20");
            const instance = Roll.mock.instances[Roll.mock.instances.length - 1];
            expect(instance.toMessage).not.toHaveBeenCalled();
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });
    });

    // ─── addCriticalEvasionToDamage — self/esquive/critique ────────────────────

    describe("Damage — addCriticalEvasionToDamage", () => {
        it("should push no entry when self-targeting (targetActor._id === actor._id)", async () => {
            game.user.targets = new Set([{
                id: "token1",
                actor: {_id: actor._id, system: {fq: {attributes: {evasion: 3}}}},
                document: {name: "Self"}
            }]);
            const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: -999, bonusEva: 0, minReach: 1, maxReach: 1});
            expect(result).toEqual([]);
        });

        it("should halve damages when the target's evasion succeeds and no critical", async () => {
            // Une seule défense réussie fait descendre d'un cran sur l'échelle
            // `0 → ½ → normal → ×2` : l'esquive protège, elle n'annule plus.
            game.user.targets = new Set([{
                id: "token1",
                actor: {_id: "otherActor", system: {fq: {attributes: {evasion: 15}}}},
                document: {name: "Target1"}
            }]);
            const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: -999, bonusEva: 0, minReach: 1, maxReach: 1});
            expect(result).toEqual([expect.objectContaining({value: 5, critical: false, evasion: true})]);
        });

        it("should keep full damages when the target's evasion fails and no critical", async () => {
            game.user.targets = new Set([{
                id: "token1",
                actor: {_id: "otherActor", system: {fq: {attributes: {evasion: 1}}}},
                document: {name: "Target1"}
            }]);
            const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: -999, bonusEva: 0, minReach: 1, maxReach: 1});
            expect(result).toEqual([expect.objectContaining({value: 10, critical: false, evasion: false})]);
        });

        it("should double damages on critical when the target's evasion fails", async () => {
            game.user.targets = new Set([{
                id: "token1",
                actor: {_id: "otherActor", system: {fq: {attributes: {evasion: 1}}}},
                document: {name: "Target1"}
            }]);
            const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: 20, bonusEva: 0, minReach: 1, maxReach: 1});
            expect(result).toEqual([expect.objectContaining({value: 20, critical: true, evasion: false})]);
        });

        // Le journal de combat doit distinguer un dé de critique RATÉ d'un coup
        // sans critique possible : les deux donnent `critical: false`.
        describe("marque du dé de critique", () => {
            beforeEach(() => {
                game.user.targets = new Set([{
                    id: "token1",
                    actor: {_id: "otherActor", system: {fq: {attributes: {evasion: 1}}}},
                    document: {name: "Target1"}
                }]);
            });

            it("dé jeté et raté : le résultat le dit", async () => {
                const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: 0, bonusEva: 0, minReach: 1, maxReach: 1});

                expect(result).toEqual([expect.objectContaining({critical: false, criticalRolled: true})]);
            });

            it("dé jeté et réussi : le résultat le dit", async () => {
                const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: 20, bonusEva: 0, minReach: 1, maxReach: 1});

                expect(result).toEqual([expect.objectContaining({critical: true, criticalRolled: true})]);
            });

            it("score de critique nul : aucun dé, et le résultat ne prétend pas en avoir jeté", async () => {
                const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: -999, bonusEva: 0, minReach: 1, maxReach: 1});

                expect(result).toEqual([expect.objectContaining({critical: false, criticalRolled: false})]);
            });
        });

        it("should NOT double damages when critical but the target's evasion succeeds (evasion passes over the critical)", async () => {
            game.user.targets = new Set([{
                id: "token1",
                actor: {_id: "otherActor", system: {fq: {attributes: {evasion: 15}}}},
                document: {name: "Target1"}
            }]);
            const result = await Damage.addCriticalEvasionToDamage(actor, 10, {bonusCrit: 20, bonusEva: 0, minReach: 1, maxReach: 1});
            expect(result).toEqual([expect.objectContaining({value: 10, critical: true, evasion: true})]);
        });

        it("should bound negative damages to 0", async () => {
            game.user.targets = new Set([{
                id: "token1",
                actor: {_id: "otherActor", system: {fq: {attributes: {evasion: 1}}}},
                document: {name: "Target1"}
            }]);
            const result = await Damage.addCriticalEvasionToDamage(actor, -5, {bonusCrit: -999, bonusEva: 0, minReach: 1, maxReach: 1});
            expect(result).toEqual([expect.objectContaining({value: 0})]);
        });
    });

    // ─── addCriticalToHeal — critique + heal<0 ──────────────────────────────────

    describe("Damage — addCriticalToHeal", () => {
        it("should double the heal amount on critical", async () => {
            const result = await Damage.addCriticalToHeal(actor, 10, {bonusCrit: 15, minReach: 1, maxReach: 1});
            expect(result[0].value).toBe(20);
            expect(result[0].critical).toBe(true);
        });

        it("should bound a negative heal to 0", async () => {
            const result = await Damage.addCriticalToHeal(actor, -5, {bonusCrit: -999, minReach: 1, maxReach: 1});
            expect(result[0].value).toBe(0);
            expect(result[0].critical).toBe(false);
        });

        it("should heal the caster's own token when the card has no reach, whatever is targeted on the scene", async () => {
            actor.id = "casterActorId";
            const casterPlaceable = {
                id: "casterTokenId",
                actor,
                document: {name: "Lanceur", actorId: actor.id}
            };
            game.canvas.scene.tokens = [{actorId: actor.id, object: casterPlaceable}];
            game.user.targets = new Set([{
                id: "token1",
                actor: {_id: "otherActor", system: {fq: {attributes: {evasion: 1}}}},
                document: {name: "Cible de la scène"}
            }]);

            const result = await Damage.addCriticalToHeal(actor, 10, {bonusCrit: -999});

            expect(result).toHaveLength(1);
            expect(result[0].targetTokenId).toBe("casterTokenId");
            expect(result[0].key).toContain("Lanceur");
        });
    });

    // ─── addEffectForTarget ────────────────────────────────────────────────────

    describe("Damage — addEffectForTarget", () => {
        afterEach(() => {
            globalThis.ActiveEffect = undefined;
        });

        it("should create the active effect on the actor of the targeted token", () => {
            const createMock = vi.fn();
            globalThis.ActiveEffect = {implementation: {create: createMock}};
            const targetActor = {id: "targetActorId"};
            game.canvas.tokens = {get: vi.fn(() => ({actor: targetActor}))};

            const effect = {name: "SomeEffect"};
            Damage.addEffectForTarget(effect, "token123");

            expect(game.canvas.tokens.get).toHaveBeenCalledWith("token123");
            expect(createMock).toHaveBeenCalledWith(effect, {parent: targetActor});
        });

        // Le MJ affiche une autre scène : son canevas ne connaît pas la cible.
        it("pose l'effet sur la cible désignée par sa référence quand le MJ affiche une autre scène", () => {
            const createMock = vi.fn();
            globalThis.ActiveEffect = {implementation: {create: createMock}};
            const targetActor = {id: "targetActorId"};
            game.canvas.tokens = {get: vi.fn(() => undefined)};
            globalThis.fromUuidSync = vi.fn(uuid => (uuid === "Scene.salle.Token.token123" ? {actor: targetActor} : null));

            Damage.addEffectForTarget({name: "SomeEffect"}, "Scene.salle.Token.token123");

            expect(createMock).toHaveBeenCalledWith({name: "SomeEffect"}, {parent: targetActor});
        });

        it("ne pose rien et ne lève pas pour une cible qui n'existe plus", () => {
            const createMock = vi.fn();
            globalThis.ActiveEffect = {implementation: {create: createMock}};
            game.canvas.tokens = {get: vi.fn(() => undefined)};

            expect(() => Damage.addEffectForTarget({name: "SomeEffect"}, "token-parti")).not.toThrow();
            expect(createMock).not.toHaveBeenCalled();
        });
    });

    // ─── removeEffectForTarget ─────────────────────────────────────────────────

    describe("Damage — removeEffectForTarget", () => {
        it("retire l'effet de la cible désignée par sa référence quand le MJ affiche une autre scène", async () => {
            const targetActor = {deleteEmbeddedDocuments: vi.fn().mockResolvedValue()};
            game.canvas.tokens = {get: vi.fn(() => undefined)};
            globalThis.fromUuidSync = vi.fn(uuid => (uuid === "Scene.salle.Token.token123" ? {actor: targetActor} : null));

            await Damage.removeEffectForTarget("Scene.salle.Token.token123", "effet-1");

            expect(targetActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["effet-1"]);
        });
    });

    // ─── applyActorHpModification ───────────────────────────────────────────────

    describe("Damage — applyActorHpModification", () => {
        let targetActor;

        function setupTargetActor(hp, effects) {
            targetActor = {
                system: {attributes: {hp}},
                update: vi.fn().mockResolvedValue(null),
                effects
            };
            game.canvas.tokens = {get: vi.fn(() => ({actor: targetActor}))};
        }

        // Le bug corrigé : le MJ cherchait la cible dans la scène qu'il AFFICHE.
        // Parti sur une autre scène, il ne trouvait personne et le coup n'était
        // écrit nulle part.
        it("applique le coup à la cible désignée par sa référence quand le MJ affiche une autre scène", () => {
            setupTargetActor({temp: 0, value: 20, max: 20, tempmax: 0}, {size: 0, filter: () => []});
            const actorOnPlayersScene = targetActor;
            game.canvas.tokens = {get: vi.fn(() => undefined)};
            globalThis.fromUuidSync = vi.fn(uuid => (uuid === "Scene.salle.Token.token1" ? {actor: actorOnPlayersScene} : null));

            Damage.applyActorHpModification("Scene.salle.Token.token1", 6, "damageFQ");

            expect(actorOnPlayersScene.update).toHaveBeenCalledWith({"system.attributes.hp.value": 14});
            expect(game.canvas.tokens.get).not.toHaveBeenCalled();
        });

        // Une scène dupliquée garde les ids de jeton de son modèle : l'id nu
        // désignerait le jumeau que le MJ a sous les yeux.
        it("ne frappe pas le jumeau de même id que porte la scène affichée par le MJ", () => {
            setupTargetActor({temp: 0, value: 20, max: 20, tempmax: 0}, {size: 0, filter: () => []});
            const twinOnGmScene = targetActor;
            const actorOnPlayersScene = {
                system: {attributes: {hp: {temp: 0, value: 20, max: 20, tempmax: 0}}},
                update: vi.fn().mockResolvedValue(null),
                effects: {size: 0, filter: () => []}
            };
            globalThis.fromUuidSync = vi.fn(uuid => (uuid === "Scene.salle.Token.token1" ? {actor: actorOnPlayersScene} : null));

            Damage.applyActorHpModification("Scene.salle.Token.token1", 6, "damageFQ");

            expect(actorOnPlayersScene.update).toHaveBeenCalled();
            expect(twinOnGmScene.update).not.toHaveBeenCalled();
        });

        it("porte l'estampille de la carte sur l'écriture de points de vie", () => {
            setupTargetActor({temp: 4, value: 20, max: 20, tempmax: 0}, {size: 0, filter: () => []});
            const play = {id: "play1", actorId: "hero1", cardName: "FQCARDTITLE.fireball", choiceName: null};
            const options = {"fq-card-engine": {play}};

            Damage.applyActorHpModification("token1", 10, "damageFQ", play);

            expect(targetActor.update).toHaveBeenCalledWith(
                {"system.attributes.hp.temp": 0, "system.attributes.hp.value": 14}, options);
        });

        describe("un coup, une écriture, et elle est attendue", () => {
            /**
             * Un acteur dont les écritures n'arrivent qu'après un aller-retour,
             * comme celles de Foundry : `system.attributes.hp` garde l'ancien
             * total tant que la mise à jour n'est pas revenue du serveur.
             *
             * @param {object} hp - Les points de vie de départ.
             *
             * @returns {object} L'acteur.
             */
            function networkedActor(hp) {
                const actor = {
                    system: {attributes: {hp: {...hp}}},
                    effects: {size: 0, filter: () => []},
                    update: vi.fn(async data => {
                        await new Promise(resolve => setTimeout(resolve, 5));
                        for (const [path, value] of Object.entries(data)) {
                            actor.system.attributes.hp[path.split(".").pop()] = value;
                        }
                    })
                };
                game.canvas.tokens = {get: vi.fn(() => ({actor}))};
                return actor;
            }

            // Deux moitiés de coup, c'étaient deux mouvements pour qui mesure
            // les dégâts — et deux messages réseau.
            it("les PV temporaires et les PV partent dans la même mise à jour", () => {
                setupTargetActor({temp: 3, value: 20, max: 20, tempmax: 0}, {size: 0, filter: () => []});

                Damage.applyActorHpModification("token1", 5, "damageFQ");

                expect(targetActor.update).toHaveBeenCalledTimes(1);
                expect(targetActor.update).toHaveBeenCalledWith(
                    {"system.attributes.hp.temp": 0, "system.attributes.hp.value": 18});
            });

            it("la promesse ne se résout qu'une fois le coup écrit", async () => {
                const actor = networkedActor({temp: 0, value: 20, max: 20, tempmax: 0});

                const hit = Damage.applyActorHpModification("token1", 5, "damageFQ");
                expect(actor.system.attributes.hp.value).toBe(20);

                await hit;
                expect(actor.system.attributes.hp.value).toBe(15);
            });

            // Le bug corrigé : sans attendre, le second coup lisait les points de
            // vie d'AVANT le premier et l'effaçait en s'écrivant — 20, puis 13
            // au lieu de 8.
            it("deux coups de suite sur la même cible s'additionnent", async () => {
                const actor = networkedActor({temp: 0, value: 20, max: 20, tempmax: 0});

                await Damage.applyActorHpModification("token1", 5, "damageFQ");
                await Damage.applyActorHpModification("token1", 7, "damageFQ");

                expect(actor.system.attributes.hp.value).toBe(8);
            });

            // Deux JOUEURS qui frappent la même cible au même instant ne
            // s'attendent pas entre eux : leurs coups se rejoignent chez le MJ,
            // en deux appels distincts que rien n'ordonnait.
            it("deux coups arrivés en même temps de deux joueurs s'additionnent aussi", async () => {
                const actor = networkedActor({temp: 0, value: 20, max: 20, tempmax: 0});

                await Promise.all([
                    Damage.applyActorHpModification("token1", 5, "damageFQ"),
                    Damage.applyActorHpModification("token1", 7, "damageFQ")
                ]);

                expect(actor.system.attributes.hp.value).toBe(8);
            });

            it("un coup et un soin arrivés en même temps s'appliquent tous les deux", async () => {
                const actor = networkedActor({temp: 0, value: 10, max: 20, tempmax: 0});

                await Promise.all([
                    Damage.applyActorHpModification("token1", 6, "damageFQ"),
                    Damage.applyActorHpModification("token1", 4, "healFQ")
                ]);

                expect(actor.system.attributes.hp.value).toBe(8);
            });

            it("les effets qui tombent avec le coup partent en une suppression, après les points de vie", async () => {
                const order = [];
                const effects = [
                    {id: "bouclier", flags: {"fq-card-engine": {expireOnDamage: true}}},
                    {id: "sommeil", flags: {"fq-card-engine": {expireOnDamage: true}}},
                    {id: "force", flags: {"fq-card-engine": {expireOnDamage: false}}}
                ];
                setupTargetActor({temp: 0, value: 20, max: 20, tempmax: 0},
                    {size: effects.length, filter: fn => effects.filter(fn)});
                targetActor.update = vi.fn(async () => {
                    order.push("pv");
                });
                targetActor.deleteEmbeddedDocuments = vi.fn(async () => {
                    order.push("effets");
                });

                await Damage.applyActorHpModification("token1", 5, "damageFQ");

                expect(targetActor.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
                expect(targetActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["bouclier", "sommeil"]);
                expect(order).toEqual(["pv", "effets"]);
            });

            it("une écriture refusée est consignée en console et ne lève pas : le jeu de celui qui frappe continue", async () => {
                const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
                setupTargetActor({temp: 0, value: 20, max: 20, tempmax: 0}, {size: 0, filter: () => []});
                targetActor.update = vi.fn().mockRejectedValue(new Error("acteur supprimé"));

                await expect(Damage.applyActorHpModification("token1", 5, "damageFQ")).resolves.toBeUndefined();

                expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("Points de vie non écrits"), expect.any(Error));
                consoleError.mockRestore();
            });
        });

        it("porte l'estampille de la carte sur un soin", () => {
            setupTargetActor({temp: 0, value: 10, max: 20, tempmax: 0}, {size: 0, filter: () => []});
            const play = {id: "play1", actorId: "hero1", cardName: "FQCARDTITLE.remedy", choiceName: null};

            Damage.applyActorHpModification("token1", 4, "healFQ", play);

            expect(targetActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 14},
                {"fq-card-engine": {play}});
        });

        it("damageFQ: quand hp.temp absorbe entièrement le coup, seuls les PV temporaires sont réduits (pas de double comptage)", () => {
            setupTargetActor({temp: 10, value: 20, max: 20, tempmax: 0}, {size: 0, filter: () => []});

            Damage.applyActorHpModification("token1", 5, "damageFQ");

            expect(targetActor.update).toHaveBeenCalledTimes(1);
            expect(targetActor.update).toHaveBeenCalledWith({"system.attributes.hp.temp": 5});
        });

        it("damageFQ: consumes hp.temp partially then applies the remainder to hp.value", () => {
            setupTargetActor({temp: 3, value: 20, max: 20, tempmax: 0}, {size: 0, filter: () => []});

            Damage.applyActorHpModification("token1", 5, "damageFQ");

            expect(targetActor.update).toHaveBeenCalledWith(
                {"system.attributes.hp.temp": 0, "system.attributes.hp.value": 18});
        });

        it("damageFQ: bounds hp.value to 0 when damages exceed remaining hp", () => {
            setupTargetActor({temp: 0, value: 20, max: 20, tempmax: 0}, {size: 0, filter: () => []});

            Damage.applyActorHpModification("token1", 25, "damageFQ");

            expect(targetActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 0});
        });

        it("damageFQ: removes effects flagged expireOnDamage only", async () => {
            const expiringEffect = {id: "expiring", flags: {"fq-card-engine": {expireOnDamage: true}}};
            const persistentEffect = {id: "persistent", flags: {"fq-card-engine": {expireOnDamage: false}}};
            setupTargetActor({temp: 0, value: 20, max: 20, tempmax: 0}, {
                size: 2,
                filter: (fn) => [expiringEffect, persistentEffect].filter(fn)
            });
            targetActor.deleteEmbeddedDocuments = vi.fn().mockResolvedValue();

            await Damage.applyActorHpModification("token1", 5, "damageFQ");

            expect(targetActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["expiring"]);
        });

        it("damageFQ: le bouclier marqué expireOnTempHpSpent tombe quand les PV retombent au maximum nu", async () => {
            const shield = {id: "shield", flags: {"fq-card-engine": {expireOnTempHpSpent: true}}};
            const plainEffect = {id: "plain", flags: {"fq-card-engine": {expireOnDamage: false}}};
            setupTargetActor({temp: 0, value: 26, max: 20, tempmax: 6}, {
                size: 2,
                filter: (fn) => [shield, plainEffect].filter(fn)
            });
            targetActor.deleteEmbeddedDocuments = vi.fn().mockResolvedValue();

            await Damage.applyActorHpModification("token1", 6, "damageFQ");

            expect(targetActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 20});
            expect(targetActor.deleteEmbeddedDocuments).toHaveBeenCalledWith("ActiveEffect", ["shield"]);
        });

        it("damageFQ: le bouclier survit tant qu'il reste des PV temporaires au-dessus du maximum", async () => {
            const shield = {id: "shield", flags: {"fq-card-engine": {expireOnTempHpSpent: true}}};
            setupTargetActor({temp: 0, value: 26, max: 20, tempmax: 6}, {
                size: 1,
                filter: (fn) => [shield].filter(fn)
            });
            targetActor.deleteEmbeddedDocuments = vi.fn().mockResolvedValue();

            await Damage.applyActorHpModification("token1", 3, "damageFQ");

            expect(targetActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 23});
            expect(targetActor.deleteEmbeddedDocuments).not.toHaveBeenCalled();
        });

        it("healFQ: bounds the heal to max + tempmax", () => {
            setupTargetActor({temp: 0, value: 20, max: 20, tempmax: 5}, {size: 0, filter: () => []});

            Damage.applyActorHpModification("token1", 10, "healFQ");

            expect(targetActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 25});
        });

        it("healFQ: applies the heal directly when under the max", () => {
            setupTargetActor({temp: 0, value: 10, max: 20, tempmax: 0}, {size: 0, filter: () => []});

            Damage.applyActorHpModification("token1", 5, "healFQ");

            expect(targetActor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 15});
        });
    });

    // ─── createActorFromData ────────────────────────────────────────────────────

    describe("Damage — createActorFromData", () => {
        afterEach(() => {
            delete Actor.create;
        });

        it("should create the actor, place its token on the adjacent square, and register it as combatant when in combat", async () => {
            const newActor = {_id: "newActorId", prototypeToken: {name: "Token"}};
            Actor.create = vi.fn().mockResolvedValue(newActor);
            const createTokenMock = vi.fn().mockResolvedValue([{id: "tokenId", actorId: "newActorId"}]);
            game.scenes = {active: {id: "sceneId", createEmbeddedDocuments: createTokenMock,
                tokens: [{actorId: "userCharacterId", x: 10, y: 10}]}};
            // La scène AFFICHÉE par le MJ porte un autre jeton du même acteur, ailleurs :
            // un acteur a un jeton par scène visitée, et celui-ci ne doit jamais servir
            // de référence — le sbire naîtrait près d'une position passée de l'invocateur.
            game.canvas.scene.tokens = [{actorId: "userCharacterId", x: 900, y: 400}];
            const createCombatantMock = vi.fn().mockResolvedValue();
            game.combat = {createEmbeddedDocuments: createCombatantMock};

            // Le second argument est l'id de l'ACTEUR invocateur : c'est son jeton
            // qui donne la case d'apparition.
            await Damage.createActorFromData({name: "Minion"}, "userCharacterId", "right");

            expect(Actor.create).toHaveBeenCalledWith({name: "Minion"});
            expect(createTokenMock).toHaveBeenCalledWith("Token", [expect.objectContaining({
                actorId: "newActorId", x: 15, y: 10
            })]);
            // Aucune initiative transmise par l'appelant : le combattant naît sans,
            // et le jet automatique du module lui en donnera une.
            expect(createCombatantMock).toHaveBeenCalledWith("Combatant", [{
                tokenId: "tokenId", sceneId: "sceneId", actorId: "newActorId", hidden: false,
                initiative: null
            }]);
        });

        it("places the token on the imposed position when one is given (summon on a placed zone)", async () => {
            const newActor = {_id: "newActorId3", prototypeToken: {name: "Token"}};
            Actor.create = vi.fn().mockResolvedValue(newActor);
            const createTokenMock = vi.fn().mockResolvedValue([{id: "tokenId3", actorId: "newActorId3"}]);
            game.scenes = {active: {id: "sceneId", createEmbeddedDocuments: createTokenMock,
                tokens: [{actorId: "userCharacterId", x: 10, y: 10}]}};
            // Le token du lanceur est en (10,10) : si la position imposée était ignorée,
            // le sbire apparaîtrait là plutôt que sur la case de la zone.
            game.users = {...game.users, get: vi.fn().mockReturnValue({character: {id: "userCharacterId"}})};
            game.combat = undefined;

            await Damage.createActorFromData({name: "Minion"}, "user1", null, {x: 60, y: 25});

            expect(createTokenMock).toHaveBeenCalledWith("Token", [expect.objectContaining({
                actorId: "newActorId3", x: 60, y: 25
            })]);
        });

        // `game.combat` est, chez le MJ, le combat de la scène qu'il affiche :
        // l'invocateur dit dans lequel inscrire son sbire.
        it("inscrit le sbire au combat de l'invocateur, pas à celui que le MJ affiche", async () => {
            Actor.create = vi.fn().mockResolvedValue({_id: "newActorId4", prototypeToken: {}});
            game.scenes = {active: {id: "sceneId", createEmbeddedDocuments: vi.fn().mockResolvedValue([{id: "tokenId4", actorId: "newActorId4"}]),
                tokens: [{actorId: "userCharacterId", x: 10, y: 10}]}};
            const playersCombat = {id: "combat-des-joueurs", createEmbeddedDocuments: vi.fn().mockResolvedValue()};
            const viewedByGm = {id: "combat-d-ailleurs", createEmbeddedDocuments: vi.fn().mockResolvedValue()};
            game.combats = {get: id => (id === playersCombat.id ? playersCombat : undefined)};
            game.combat = viewedByGm;

            await Damage.createActorFromData({name: "Minion"}, "userCharacterId", "right", undefined, 7, "combat-des-joueurs");

            expect(playersCombat.createEmbeddedDocuments).toHaveBeenCalledWith("Combatant", [
                expect.objectContaining({tokenId: "tokenId4", actorId: "newActorId4", initiative: 7})
            ]);
            expect(viewedByGm.createEmbeddedDocuments).not.toHaveBeenCalled();
        });

        it("should not register a combatant when there is no active combat", async () => {
            const newActor = {_id: "newActorId2", prototypeToken: {}};
            Actor.create = vi.fn().mockResolvedValue(newActor);
            const createTokenMock = vi.fn().mockResolvedValue([{id: "tokenId2", actorId: "newActorId2"}]);
            game.scenes = {active: {id: "sceneId", createEmbeddedDocuments: createTokenMock,
                tokens: [{actorId: "userCharacterId", x: 10, y: 10}]}};
            game.combat = undefined;

            await Damage.createActorFromData({name: "Minion"}, "userCharacterId", "left");

            expect(createTokenMock).toHaveBeenCalled();
        });
    });

    // ─── getFormulaWithBonus — signe du bonus ──────────────────────────────────

    describe("Damage — getFormulaWithBonus", () => {
        it("bonus ouvrant sur une fonction -> additionné, jamais accolé", () => {
            expect(Damage.getFormulaWithBonus("2*4", "trunc(@con/3)")).toBe("(2*4) +trunc(@con/3)");
        });

        it("bonus numérique -> additionné", () => {
            expect(Damage.getFormulaWithBonus("1d8", "5")).toBe("(1d8) +5");
            expect(Damage.getFormulaWithBonus("1d8", 5)).toBe("(1d8) +5");
        });

        it("bonus portant son opérateur -> laissé tel quel", () => {
            expect(Damage.getFormulaWithBonus("1d8", "+2")).toBe("(1d8) +2");
            expect(Damage.getFormulaWithBonus("1d8", "-2")).toBe("(1d8) -2");
            expect(Damage.getFormulaWithBonus("1d8", "*2")).toBe("(1d8) *2");
        });

        it("bonus absent, vide ou en blancs -> formule inchangée", () => {
            expect(Damage.getFormulaWithBonus("1d8", undefined)).toBe("1d8");
            expect(Damage.getFormulaWithBonus("1d8", null)).toBe("1d8");
            expect(Damage.getFormulaWithBonus("1d8", "")).toBe("1d8");
            expect(Damage.getFormulaWithBonus("1d8", "   ")).toBe("1d8");
        });

        it("soin d'un acteur portant un bonus en fonction -> formule jouable", async () => {
            actor.system.fq.bonus.heal = "trunc(@con/3)";

            await Damage.buildHealDiceLauncher(actor, {heal: "2*4", bonusCrit: -9999, minReach: 1, maxReach: 1});

            expect(Roll.mock.calls[0][0]).toBe("(2*4) +trunc(@con/3)");
        });
    });
});
