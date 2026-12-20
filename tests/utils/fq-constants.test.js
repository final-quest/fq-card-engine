import {afterEach, beforeEach, describe, expect, it} from "vitest";
import Constants, {isGeneratedCard} from "../../src/domain/constants.js";

describe("Constants", () => {

    describe("getters personnage", () => {
        it("actorAttr/actorAbi/actorFQ renvoient les blocs system.* du personnage courant", () => {
            expect(Constants.actorAttr).toBe(game.user.character.system.attributes);
            expect(Constants.actorAbi).toBe(game.user.character.system.abilities);
            expect(Constants.actorFQ).toBe(game.user.character.system.fq);
        });

        it("actorAttr/actorAbi/actorFQ renvoient undefined quand game.user.character est null", () => {
            game.user.character = null;

            expect(Constants.actorAttr).toBeUndefined();
            expect(Constants.actorAbi).toBeUndefined();
            expect(Constants.actorFQ).toBeUndefined();
        });

        it("myId renvoie l'id du personnage courant", () => {
            expect(Constants.myId).toBe("userCharacterId");
        });

        it("myId renvoie undefined quand game.user.character est null", () => {
            game.user.character = null;

            expect(Constants.myId).toBeUndefined();
        });

        it("myToken renvoie le token dont actorId correspond au personnage courant", () => {
            expect(Constants.myToken).toEqual(expect.objectContaining({actorId: "userCharacterId"}));
        });

        it("isActorInCombat vaut true quand le personnage courant est combattant", () => {
            expect(Constants.isActorInCombat).toBe(true);
        });

        it("isActorInCombat vaut false quand le personnage courant n'est pas combattant", () => {
            game.combat.combatants = [{actorId: "someoneElse"}];

            expect(Constants.isActorInCombat).toBe(false);
        });

        it("actorCurrent tolère l'absence de game.user", () => {
            game.user = undefined;

            expect(Constants.actorCurrent).toBeUndefined();
        });

        it("actorToken renvoie le token de l'acteur demandé, ou undefined", () => {
            expect(Constants.actorToken("userCharacterId")).toEqual(expect.objectContaining({actorId: "userCharacterId"}));
            expect(Constants.actorToken("inconnu")).toBeUndefined();
            expect(Constants.actorToken(undefined)).toBeUndefined();
        });

        it("currentTargets renvoie les cibles sélectionnées, ou un tableau vide sans cibles", () => {
            expect(Constants.currentTargets).toEqual([...game.user.targets]);

            game.user.targets = new Set();
            expect(Constants.currentTargets).toEqual([]);

            game.user = undefined;
            expect(Constants.currentTargets).toEqual([]);
        });
    });

    describe("logique métier", () => {

        afterEach(() => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
        });

        it("isFQClasses est true pour un document de classe FQ", () => {
            expect(Constants.isFQClasses({system: {source: {label: "FQ"}}, type: "class"})).toBe(true);
        });

        it("isFQClasses est false pour un type différent de class", () => {
            expect(Constants.isFQClasses({system: {source: {label: "FQ"}}, type: "weapon"})).toBe(false);
        });

        it("isFQClasses est false pour un label différent de FQ", () => {
            expect(Constants.isFQClasses({system: {source: {label: "Other"}}, type: "class"})).toBe(false);
        });

        it("isFQClasses est false pour un document null", () => {
            expect(Constants.isFQClasses(null)).toBe(false);
        });

        it("isPlayerRightsLimited est true pour un joueur quand la limitation est active", () => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = true;

            expect(Constants.isPlayerRightsLimited).toBe(true);
        });

        it("isPlayerRightsLimited est false pour le MJ même quand la limitation est active", () => {
            CONFIG.FqCardEngine.options.playerLimitCardsRight = true;
            game.user.isGM = true;

            expect(Constants.isPlayerRightsLimited).toBe(false);
        });

        it("isPlayerRightsLimited est false quand la limitation est inactive", () => {
            expect(Constants.isPlayerRightsLimited).toBe(false);
        });

        it("myTargets() (défaut) renvoie une copie de game.user.targets", () => {
            const targets = Constants.myTargets();

            expect(targets).toHaveLength(1);
            expect(targets).not.toBe(game.user.targets);
        });

        it("actorFQClasses filtre les classes FQ des classes de l'utilisateur", () => {
            const user = {
                character: {
                    classes: {
                        fighter: {system: {source: {label: "FQ"}}, type: "class"},
                        cleric: {system: {source: {label: "Other"}}, type: "class"},
                        notAClass: {system: {source: {label: "FQ"}}, type: "weapon"}
                    }
                }
            };

            const result = Constants.actorFQClasses(user.character);

            expect(result).toEqual([{system: {source: {label: "FQ"}}, type: "class"}]);
        });
    });

    describe("logs de combat", () => {
        beforeEach(() => {
            game.combat.round = 1;
        });

        it("lastDamageThisTurn renvoie la dernière valeur de dégâts FQ du round pour la cible", () => {
            game.combat.flags = {
                fq: {
                    logs: [{
                        targetsId: ["userCharacterId"],
                        round: 1,
                        resultArray: [
                            {type: "damageFQ", value: 3, critical: false},
                            {type: "damageFQ", value: 7, critical: true}
                        ]
                    }]
                }
            };

            expect(Constants.lastDamageThisTurn()).toBe(7);
        });

        it("lastDamageThisTurn renvoie 0 quand aucun log ne concorde", () => {
            game.combat.flags = {fq: {logs: []}};

            expect(Constants.lastDamageThisTurn()).toBe(0);
        });

        it("lastCriticalThisTurn renvoie le dernier critical du round pour l'acteur", () => {
            game.combat.flags = {
                fq: {
                    logs: [{
                        actorId: "userCharacterId",
                        round: 1,
                        resultArray: [
                            {type: "damageFQ", value: 3, critical: false},
                            {type: "damageFQ", value: 7, critical: true}
                        ]
                    }]
                }
            };

            expect(Constants.lastCriticalThisTurn()).toBe(true);
        });

        it("lastCriticalThisTurn renvoie false quand aucun log ne concorde", () => {
            game.combat.flags = {fq: {logs: []}};

            expect(Constants.lastCriticalThisTurn()).toBe(false);
        });
    });
});

describe("isGeneratedCard", () => {
    const previous = globalThis.FqCardEngineModule;

    beforeEach(() => {
        globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
    });

    afterEach(() => {
        globalThis.FqCardEngineModule = previous;
    });

    it("reconnaît une carte portant le drapeau generated du module", () => {
        expect(isGeneratedCard({flags: {"fq-card-engine": {generated: true}}})).toBe(true);
    });

    it("refuse une carte permanente, un drapeau d'un autre module ou une carte absente", () => {
        expect(isGeneratedCard({flags: {}})).toBe(false);
        expect(isGeneratedCard({flags: {"fq-card-engine": {generatedAt: 1}}})).toBe(false);
        expect(isGeneratedCard({flags: {autre: {generated: true}}})).toBe(false);
        expect(isGeneratedCard(undefined)).toBe(false);
    });
});

describe("Constants.tokenOf — le jeton propre d'un PNJ non lié", () => {
    // Deux araignées posées depuis le même acteur : un seul id d'acteur, deux jetons.
    const first = {id: "tok-1", actorId: "spider", x: 0, y: 0, width: 1, height: 1};
    const second = {id: "tok-2", actorId: "spider", x: 40, y: 0, width: 1, height: 1};

    beforeEach(() => {
        game.canvas.scene.tokens = [first, second];
    });

    it("rend le jeton de l'acteur synthétique, jamais le premier jumeau de la scène", () => {
        expect(Constants.tokenOf({id: "spider", token: second})).toBe(second);
        expect(Constants.tokenOf({id: "spider", token: first})).toBe(first);
    });

    it("un acteur lié n'a pas de jeton propre : la recherche par id reste la bonne", () => {
        expect(Constants.tokenOf({id: "spider", token: null})).toBe(first);
        expect(Constants.tokenOf({id: "spider"})).toBe(first);
    });

    it("rend undefined sans acteur, ou pour un acteur sans jeton", () => {
        expect(Constants.tokenOf(undefined)).toBeUndefined();
        expect(Constants.tokenOf({id: "inconnu"})).toBeUndefined();
    });
});
