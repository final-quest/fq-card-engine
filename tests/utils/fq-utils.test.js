import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import CardEffect from "../../src/domain/engine/shared/card-effect.js";
import CardResolution from "../../src/domain/engine/shared/card-resolution.js";
import RollService from "../../src/domain/engine/roll/roll-service.js";
import Minion from "../../src/domain/engine/shared/minion.js";
import ObjectUtils from "../../src/core/utils/object.utils.js";
import Fx from "../../src/domain/engine/shared/fx.js";
import ResourceHandler from "../../src/domain/engine/shared/resource-handler.js";
import Damage from "../../src/domain/engine/roll/damage.js";
import RollReport from "../../src/domain/engine/roll/roll-report.js";
import SideRoll from "../../src/domain/engine/roll/side-roll.js";
import ResultChatLog from "../../src/domain/engine/roll/result-chat-log.js";
import {registerResultPresenter} from "../../src/domain/engine/roll/result-presenter.js";
import Geometry from "../../src/domain/engine/shared/geometry.js";
import {socket} from "../../src/hook/integration/socketlib.hook.js";
import CombatTurn from "../../src/domain/engine/combat-turn.js";
import Constants from "../../src/domain/constants.js";
import ActorContext from "../../src/domain/actor-context.js";
import TradingCards from "../../src/domain/trading/trading-cards.js";
import CardSelection from "../../src/domain/interface/window/card-selection.js";
import {makeCard, makeChoice} from "../factories.js";
import PlaySource from "../../src/domain/engine/shared/play-source.js";
import WeaponDamage from "../../src/domain/engine/roll/weapon-damage.js";
import Facing from "../../src/domain/engine/shared/facing.js";

// L'estampille du jeu de la carte de test (`makeCard`), telle qu'elle accompagne
// chaque écriture de points de vie : son id change à chaque jeu.
const CARD_STAMP = expect.objectContaining({cardName: "Card", choiceName: null, actorId: "userCharacterId"});

/**
 * Une scène dont les jetons se retrouvent par id, comme la collection de
 * Foundry, et dont chaque jeton porte son uuid — scène comprise.
 *
 * @param {string}   sceneId  - L'id de la scène.
 * @param {string[]} tokenIds - Les ids des jetons qu'elle porte.
 *
 * @returns {object} La scène.
 */
function sceneWithTokens(sceneId, tokenIds) {
    const tokens = tokenIds.map(id => ({id, uuid: `Scene.${sceneId}.Token.${id}`}));
    tokens.get = id => tokens.find(token => token.id === id);
    return {id: sceneId, dimensions: {size: 5}, tokens};
}

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    default: {},
    socket: {
        executeAsGM: vi.fn()
    }
}));

vi.mock("../../src/domain/engine/shared/resource-handler.js", () => ({
    default: {
        consumeResources: vi.fn(),
        applyHpModification: vi.fn(),
        createUserWarningMessage: vi.fn(),
        checkResources: vi.fn(),
        validateUseSpellInTurn: vi.fn(() => true),
        isDown: vi.fn(() => false)
    }
}));

vi.mock("../../src/domain/engine/roll/damage.js", () => ({
    default: {
        buildDamageDiceLauncher: vi.fn(async () => ([])),
        attackConsumption: vi.fn(() => null),
        buildHealDiceLauncher: vi.fn(async () => ([])),
        handleSoundEffect: vi.fn(),
        addCriticalEvasionToDamage: vi.fn()
    }
}));

vi.mock("../../src/domain/engine/roll/result-chat-log.js", () => ({
    default: {publish: vi.fn()}
}));

vi.mock("../../src/domain/engine/shared/fx.js", () => ({
    default: {
        handleSpecialEffect: vi.fn(),
        preloadEffectAssets: vi.fn(),
        importMacroFromCompendium: vi.fn()
    }
}));

vi.mock("../../src/domain/engine/shared/geometry.js", () => ({
    default: {
        locationIsOccupied: vi.fn(),
        getMinDistanceBetweenTwoToken: vi.fn(),
        distanceBetweenTokens: vi.fn()
    }
}));
describe("CardEffect / RollService / Minion / ObjectUtils", () => {

    beforeEach(() => {
        vi.clearAllMocks();
        // Façade globale du module, référencée par CardEffect.createEffectsFromData
        // (`FqCardEngineModule.moduleName`, portée des flags d'effet). Reposée avant
        // chaque test pour neutraliser l'`afterEach` d'un sous-describe qui l'annule.
        globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
    });

    it("rollResultSync : évalue une formule et renvoie son total (synchrone)", () => {
        const result = RollService.rollResultSync("1d20");
        expect(result).toBeGreaterThanOrEqual(1);
        expect(result).toBeLessThanOrEqual(20);
    });

    it("should prepare data from card", async () => {
        const cardContent = {minReach: "1", maxReach: "1+1d6", nbTargets: "1d3"};
        await CardEffect.prepareDataFromCard(cardContent);

        expect(cardContent.minReach).toBeGreaterThanOrEqual(1);
        expect(cardContent.maxReach).toBeGreaterThanOrEqual(1);
        expect(cardContent.nbTargets).toBeGreaterThanOrEqual(1);
    });

    it("should replace card content abilities bonus", () => {
        const cardContent = {
            key1: "some text with @str modifier",
            key2: {
                nestedKey: "@dex modifier"
            }
        };

        game.user.character.system.abilities = {
            str: {mod: 2},
            dex: {mod: 3},
            con: {mod: 1},
            int: {mod: 4},
            wis: {mod: 1},
            cha: {mod: 3}
        };

        CardEffect.replaceCardContentAbilitiesBonus(cardContent);

        expect(cardContent.key1).toBe("some text with 2 modifier");
        expect(cardContent.key2.nestedKey).toBe("3 modifier");
    });

    it("should handle sound effect in CardResolution.resolve", async () => {
        const cardContent = {damage: "1d6", heal: "3+1d4", sound: "sound.mp3"};
        await CardResolution.resolve(cardContent, {}, {});
        expect(Fx.handleSpecialEffect).toHaveBeenCalledWith(cardContent, expect.any(Array), {
            "actorId": "userCharacterId",
            "x": 5,
            "y": 5
        }, null, expect.any(Array));
    });

    it("CardResolution.resolve - cas nominal : applique les effets quand cardContent est présent", async () => {
        const cardContent = makeChoice({damage: "1d6", heal: "3"});
        const card = makeCard();

        await CardResolution.resolve(cardContent, card, {});

        expect(ResourceHandler.consumeResources).toHaveBeenCalled();
        expect(Damage.buildDamageDiceLauncher).toHaveBeenCalled();
        expect(Damage.buildHealDiceLauncher).toHaveBeenCalled();
        expect(ResultChatLog.publish).toHaveBeenCalled();
        // Le jeton du harnais ne porte pas d'id : le jeton journalisé est null.
        // Ni coût (c'est une carte), ni combat : celui du harnais n'a pas d'id.
        expect(socket.executeAsGM).toHaveBeenCalledWith("logCardPlayed", expect.any(Array), cardContent,
            expect.any(String), expect.any(Array), card.name, null, null, null);
    });

    it("CardResolution.resolve - branche cardContent null : publie InfoMsgNoAddedEffect", async () => {
        await CardResolution.resolve(null, makeCard(), {});

        expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
            content: expect.stringContaining("FQCARDENGINE.InfoMsgNoAddedEffect")
        }));
    });

    it("préserve les champs déjà alignés v14 (name/img/showIcon) sans les transformer", async () => {
        const input = {
            data: [
                {name: "Effet A", img: "icons/x.webp", showIcon: 2, changes: []},
            ],
        };

        const [res] = await CardEffect.createEffectsFromData(input);

        expect(res.name).toBe("Effet A");
        expect(res.img).toBe("icons/x.webp");
        expect(res.showIcon).toBe(2);
    });

    it("un effet compté sous le jeton n'y montre pas son icône : statut du registre, ou effet écrit à la main sous son nom", async () => {
        const input = {
            data: [
                {status: "empowered"},
                {name: "Frost", img: "icons/x.webp", showIcon: 2, changes: []},
                {name: "Curse", img: "icons/y.webp", changes: []},
                {name: "Bénédiction", img: "icons/z.webp", showIcon: 1, changes: []},
            ],
        };

        const [empowered, frost, curse, blessing] = await CardEffect.createEffectsFromData(input);

        expect([empowered.name, empowered.showIcon]).toEqual(["Empowered", 0]);
        expect(frost.showIcon).toBe(0);
        expect(curse.showIcon).toBe(0);
        expect(blessing.showIcon).toBe(1);
    });

    it("porte expireOnDamage dans flags[fq-card-engine] et retire le champ à plat", async () => {
        const input = {
            data: [
                {name: "Expirable", expireOnDamage: true, changes: []},
                {name: "Persistant", expireOnDamage: false, changes: []},
            ],
        };

        const [expirable, persistant] = await CardEffect.createEffectsFromData(input);

        expect(expirable.flags["fq-card-engine"].expireOnDamage).toBe(true);
        expect(persistant.flags["fq-card-engine"].expireOnDamage).toBe(false);
        expect(expirable).not.toHaveProperty("expireOnDamage");
        expect(persistant).not.toHaveProperty("expireOnDamage");
    });

    it("estampille chaque effet du lanceur de la carte, sans écraser ses autres flags", async () => {
        const input = {
            data: [
                {name: "Poison", changes: [], flags: {dae: {macroRepeat: "endEveryTurn"}}},
                {name: "Brûlure", expireOnDamage: true, changes: []},
            ],
        };

        const [poison, burn] = await CardEffect.createEffectsFromData(input);

        expect(poison.flags["fq-card-engine"].casterId).toBe("userCharacterId");
        expect(poison.flags.dae).toEqual({macroRepeat: "endEveryTurn"});
        expect(burn.flags["fq-card-engine"]).toEqual({casterId: "userCharacterId", expireOnDamage: true});
    });

    it("écrit sur l'effet la carte qui le pose, quand il naît du jeu d'une carte", async () => {
        const play = PlaySource.open(game.user.character, {name: "FQCARDTITLE.poison"}, {name: "FQCARDCHOICE.red"});

        try {
            const [res] = await CardEffect.createEffectsFromData({data: [{name: "Poison", changes: []}]});

            expect(res.flags["fq-card-engine"].source).toEqual({
                cardName: "FQCARDTITLE.poison",
                choiceName: "FQCARDCHOICE.red"
            });
        } finally {
            PlaySource.close(play);
        }
    });

    it("ne pose aucune estampille quand personne ne joue la carte", async () => {
        const nobody = vi.spyOn(Constants, "myId", "get").mockReturnValue(undefined);

        try {
            const [res] = await CardEffect.createEffectsFromData({data: [{name: "Orphelin", changes: []}]});

            expect(res.flags["fq-card-engine"]).toEqual({expireOnDamage: false});
        } finally {
            nobody.mockRestore();
        }
    });

    it("résout la durée v14 {value, units} et définit origin ; pas de start ni résidu", async () => {
        const input = {
            data: [
                {
                    name: "Durée",
                    duration: {value: "2", units: "rounds"},
                    changes: [],
                },
            ],
        };

        const [res] = await CardEffect.createEffectsFromData(input);

        // rollResultSync (Roll mocké) renvoie le total déterministe (10) pour value="2".
        expect(res.duration).toEqual({value: 10, units: "rounds"});
        expect(res.origin).toBe("FQ Effect");
        // Aucun `start` fourni (Foundry le fixe au round/tour courant dans _preCreate).
        expect(res.start).toBeUndefined();
    });

    it("préserve l'unité turns du schéma", async () => {
        const input = {
            data: [{name: "Turns", duration: {value: "3", units: "turns"}, changes: []}],
        };

        const [res] = await CardEffect.createEffectsFromData(input);

        expect(res.duration).toEqual({value: 10, units: "turns"});
    });

    it("durée vide (value \"\") → effet permanent : duration retirée, origin défini", async () => {
        const input = {
            data: [
                {
                    name: "Permanent",
                    duration: {value: "", units: "rounds"},
                    changes: [],
                },
            ],
        };

        const [res] = await CardEffect.createEffectsFromData(input);

        expect(res.duration).toBeUndefined();
        expect(res.origin).toBe("FQ Effect");
    });

    it("resolveDurationComponent : vide→0, non-finie→0, formule→total du jet", () => {
        expect(CardEffect.resolveDurationComponent("")).toBe(0);
        expect(CardEffect.resolveDurationComponent("   ")).toBe(0);
        expect(CardEffect.resolveDurationComponent(undefined)).toBe(0);
        expect(CardEffect.resolveDurationComponent(null)).toBe(0);
        // Roll mocké → total déterministe (10) pour toute formule non vide.
        expect(CardEffect.resolveDurationComponent("2")).toBe(10);
    });

    it("n'évalue pas quand key ∈ [\"system.fq.bonus.damage\",\"system.fq.bonus.heal\"]", async () => {
        const input = {
            data: [
                {
                    label: "NoEval",
                    changes: [
                        {key: "system.fq.bonus.damage", value: "1+2"},
                        {key: "system.fq.bonus.heal", value: "2+3"},
                    ],
                },
            ],
        };

        const [res] = await CardEffect.createEffectsFromData(input);

        expect(res.changes[0].value).toBe("+1+2");
        expect(res.changes[1].value).toBe("+2+3");

        const calls = global.Roll.mock.calls.map((c) => c[0]);
        expect(calls).not.toContain("1+2");
        expect(calls).not.toContain("2+3");
    });

    it("signe les bonus de dégâts et de soin : trois « 1 » empilés font +1+1+1, pas 111", async () => {
        const stacked = async (key, value) => {
            const effects = await Promise.all([1, 2, 3].map(() =>
                CardEffect.createEffectsFromData({data: [{name: "Bonus", changes: [{key, value, type: "add"}]}]})));
            // Foundry additionne un champ texte en le concaténant.
            return effects.map(([effect]) => effect.changes[0].value).join("");
        };

        expect(await stacked("system.fq.bonus.damage", "1")).toBe("+1+1+1");
        expect(await stacked("system.fq.bonus.heal", "3")).toBe("+3+3+3");
    });

    it("laisse intact un bonus de dégâts ou de soin qui porte déjà son opérateur", async () => {
        const valueOf = async value => {
            const [effect] = await CardEffect.createEffectsFromData(
                {data: [{name: "Bonus", changes: [{key: "system.fq.bonus.damage", value, type: "add"}]}]});
            return effect.changes[0].value;
        };

        expect(await valueOf("+@con")).toBe("+@con");
        expect(await valueOf("-1")).toBe("-1");
        expect(await valueOf("* 2")).toBe("* 2");
        expect(await valueOf("")).toBe("");
    });

    describe("checkIfCanUseCard — porteur à terre (0 point de vie)", () => {
        beforeEach(() => {
            game.combat = null;
            ResourceHandler.checkResources.mockReturnValue(true);
            ResourceHandler.isDown.mockReturnValue(true);
        });

        afterEach(() => {
            ResourceHandler.isDown.mockReturnValue(false);
        });

        it("une carte ordinaire est refusée, avec l'avertissement du porteur à terre", () => {
            const result = CardEffect.checkIfCanUseCard(makeChoice({damage: "1d6"}), makeCard());

            expect(result).toBe(false);
            expect(ResourceHandler.isDown).toHaveBeenCalledWith(Constants.actorCurrent);
            expect(ChatMessage.create).toHaveBeenCalledTimes(1);
            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("FQCARDENGINE.WarningMsgCarrierDown")
            }));
        });

        it("le refus passe avant tout le reste : ni condition évaluée, ni réserve contrôlée", () => {
            const cardContent = makeChoice({customEvals: [{script: "1===2"}]});

            expect(CardEffect.checkIfCanUseCard(cardContent, makeCard())).toBe(false);
            expect(ChatMessage.create).toHaveBeenCalledTimes(1);
            expect(ChatMessage.create).not.toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("FQCARDENGINE.WarningMsgCardConditionNotMet")
            }));
            expect(ResourceHandler.checkResources).not.toHaveBeenCalled();
        });

        it("la carte réactive qui rend des points de vie à son porteur reste jouable : elle le relève", () => {
            const result = CardEffect.checkIfCanUseCard(makeChoice({reactive: true, hp: 4}), makeCard());

            expect(result).toBe(true);
            expect(ChatMessage.create).not.toHaveBeenCalled();
            expect(ResourceHandler.checkResources).toHaveBeenCalledTimes(1);
        });

        it("elle reste soumise aux autres règles : sans les réserves, elle est refusée", () => {
            ResourceHandler.checkResources.mockReturnValue(false);

            expect(CardEffect.checkIfCanUseCard(makeChoice({reactive: true, hp: 4}), makeCard())).toBe(false);
        });

        it.each([
            ["réactive sans point de vie rendu", {reactive: true}],
            ["réactive qui rend 0 point de vie", {reactive: true, hp: 0}],
            ["réactive qui COÛTE des points de vie", {reactive: true, hp: -2}],
            ["non réactive qui rend des points de vie", {hp: 4}],
            ["non réactive qui soigne", {heal: "2d4"}]
        ])("%s : refusée", (_label, choice) => {
            expect(CardEffect.checkIfCanUseCard(makeChoice(choice), makeCard())).toBe(false);
            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("FQCARDENGINE.WarningMsgCarrierDown")
            }));
        });

        it("porteur debout : la règle ne dit rien", () => {
            ResourceHandler.isDown.mockReturnValue(false);

            expect(CardEffect.checkIfCanUseCard(makeChoice({damage: "1d6"}), makeCard())).toBe(true);
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });
    });

    describe("liftsCarrier — la carte qui relève son porteur", () => {
        it.each([
            [{reactive: true, hp: 1}, true],
            [{reactive: true, hp: "6"}, true],
            [{reactive: true, hp: 0}, false],
            [{reactive: true, hp: -3}, false],
            [{reactive: true, hp: ""}, false],
            [{reactive: true}, false],
            [{reactive: false, hp: 5}, false],
            [{hp: 5}, false],
            [undefined, false],
            [null, false]
        ])("%o → %s", (choice, expected) => {
            expect(CardEffect.liftsCarrier(choice)).toBe(expected);
        });
    });

    describe("checkIfCanUseCard — eval custom", () => {
        // ISOLE la branche eval : sans ceci, `game.combat` non-null (défaut de
        // tests/setup.js) ferait aussi traverser les contrôles de combat
        // (épuisement, sort réactif, tour du joueur), hors sujet ici.
        beforeEach(() => {
            game.combat = null;
            ResourceHandler.checkResources.mockReturnValue(true);
        });

        it("script vrai : renvoie true et ne publie aucun message", () => {
            const cardContent = makeChoice({customEvals: [{script: "1+1===2"}]});
            const card = makeCard();

            const result = CardEffect.checkIfCanUseCard(cardContent, card);

            expect(result).toBe(true);
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });

        it("script faux : renvoie false et publie WarningMsgCardConditionNotMet", () => {
            const cardContent = makeChoice({customEvals: [{script: "1===2"}]});
            const card = makeCard();

            const result = CardEffect.checkIfCanUseCard(cardContent, card);

            expect(result).toBe(false);
            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("#E36934")
            }));
            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("FQCARDENGINE.WarningMsgCardConditionNotMet")
            }));
        });

        it("script qui lève : carte injouable, logue console.error et publie WarningMsgErrorReadingCardSpecialCondition", () => {
            const cardContent = makeChoice({customEvals: [{script: "nExistePas("}]});
            const card = makeCard();
            const spy = vi.spyOn(console, "error").mockImplementation(() => {
            });

            // Une condition illisible ne doit jamais rendre la carte jouable.
            const result = CardEffect.checkIfCanUseCard(cardContent, card);

            expect(result).toBe(false);
            expect(spy).toHaveBeenCalled();
            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("#C04200")
            }));
            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("FQCARDENGINE.WarningMsgErrorReadingCardSpecialCondition")
            }));

            spy.mockRestore();
        });
    });

    describe("evaluateXYBounds", () => {
        it("dans les bornes : renvoie null et résout xmax/ymax en place", () => {
            const cardContent = makeChoice({xmax: "10", ymax: "10"});

            const verdict = CardEffect.evaluateXYBounds(cardContent, 3, 2);

            expect(verdict).toBeNull();
            // Roll déterministe (total 10) : xmax/ymax résolus en place à 10.
            expect(cardContent.xmax).toBe(10);
            expect(cardContent.ymax).toBe(10);
        });

        it("XXX négatif (sous garde xmax) : verdict WarningMsgXValueSuperiorXMax", () => {
            const cardContent = makeChoice({xmax: "10", ymax: "10"});

            const verdict = CardEffect.evaluateXYBounds(cardContent, -1, 2);

            expect(verdict).toEqual({messageKey: "FQCARDENGINE.WarningMsgXValueSuperiorXMax", format: {xmax: 10}});
        });

        it("XXX > xmax : verdict WarningMsgXValueSuperiorXMax", () => {
            const cardContent = makeChoice({xmax: "10"}); // résolu à 10

            const verdict = CardEffect.evaluateXYBounds(cardContent, 11, 0);

            expect(verdict.messageKey).toBe("FQCARDENGINE.WarningMsgXValueSuperiorXMax");
        });

        it("XXX < xmin : verdict WarningMsgXValueInferiorXMin (xmin résolu en place)", () => {
            const cardContent = makeChoice({xmin: "5"});

            const verdict = CardEffect.evaluateXYBounds(cardContent, 2, 2);

            // xmin est résolu en place (Roll déterministe → 10) : le verdict porte la valeur résolue.
            expect(cardContent.xmin).toBe(10);
            expect(verdict).toEqual({messageKey: "FQCARDENGINE.WarningMsgXValueInferiorXMin", format: {xmin: 10}});
        });

        it("YYY > ymax : verdict WarningMsgYValueSuperiorYMax", () => {
            const cardContent = makeChoice({xmax: "10", ymax: "5"}); // ymax résolu à 10

            const verdict = CardEffect.evaluateXYBounds(cardContent, 3, 11);

            expect(verdict.messageKey).toBe("FQCARDENGINE.WarningMsgYValueSuperiorYMax");
        });

        it("YYY < ymin : verdict WarningMsgYValueInferiorYMin (ymin résolu en place)", () => {
            const cardContent = makeChoice({ymin: "5"});

            const verdict = CardEffect.evaluateXYBounds(cardContent, 3, 2);

            // ymin est résolu en place (Roll déterministe → 10) : le verdict porte la valeur résolue.
            expect(cardContent.ymin).toBe(10);
            expect(verdict).toEqual({messageKey: "FQCARDENGINE.WarningMsgYValueInferiorYMin", format: {ymin: 10}});
        });
    });

    // Le Roll du harnais vaut toujours 10 : pour juger de vraies bornes, les
    // formules sont ici évaluées comme de simples nombres.
    describe("chosenXYBounds et plafond absolu", () => {
        let rollSpy;

        beforeEach(() => {
            rollSpy = vi.spyOn(RollService, "rollResultSync").mockImplementation(formula => Number(formula));
        });

        afterEach(() => {
            rollSpy.mockRestore();
        });

        it("lit xmin/xmax et ymin/ymax du choix", () => {
            const bounds = CardEffect.chosenXYBounds({xmin: "1", xmax: "5", ymin: "2", ymax: "4"});

            expect(bounds).toEqual({x: {min: 1, max: 5}, y: {min: 2, max: 4}});
        });

        it("sans borne déclarée : de 0 au plafond absolu", () => {
            expect(CardEffect.XY_CHOICE_CAP).toBe(20);
            expect(CardEffect.chosenXYBounds({xmin: "", xmax: ""}).x).toEqual({min: 0, max: 20});
            expect(CardEffect.chosenXYBounds({}).y).toEqual({min: 0, max: 20});
            expect(CardEffect.chosenXYBounds(undefined).x).toEqual({min: 0, max: 20});
        });

        it("un xmax au-dessus du plafond absolu y est ramené", () => {
            expect(CardEffect.chosenXYBounds({xmin: "1", xmax: "9999"}).x).toEqual({min: 1, max: 20});
        });

        it("une borne déclarée qui vaut 0 reste une borne", () => {
            expect(CardEffect.chosenXYBounds({xmax: "0"}).x).toEqual({min: 0, max: 0});
            // Déjà résolue en place par un jeu refusé : un nombre, plus une chaîne.
            expect(CardEffect.chosenXYBounds({xmax: 0}).x).toEqual({min: 0, max: 0});
        });

        it("substitue les caractéristiques de l'acteur courant", () => {
            const abilities = vi.spyOn(RollService, "replaceAbilitiesBonus")
                .mockImplementation(str => str.replaceAll("@int", "3"));

            expect(CardEffect.chosenXYBounds({xmin: "1", xmax: "@int"}).x).toEqual({min: 1, max: 3});

            abilities.mockRestore();
        });

        it("ne mute pas le choix", () => {
            const choice = {xmin: "1", xmax: "5"};

            CardEffect.chosenXYBounds(choice);

            expect(choice).toEqual({xmin: "1", xmax: "5"});
        });

        it("evaluateXYBounds refuse une valeur au-dessus du plafond absolu, même sans xmax", () => {
            const verdict = CardEffect.evaluateXYBounds(makeChoice({xmin: "1", xmax: ""}), 21, undefined);

            expect(verdict).toEqual({messageKey: "FQCARDENGINE.WarningMsgXValueSuperiorXMax", format: {xmax: 20}});
        });

        it("evaluateXYBounds accepte la valeur du plafond absolu", () => {
            expect(CardEffect.evaluateXYBounds(makeChoice({xmin: "1", xmax: "999"}), 20, undefined)).toBeNull();
        });

        it("evaluateXYBounds refuse toute valeur positive quand xmax vaut 0", () => {
            const verdict = CardEffect.evaluateXYBounds(makeChoice({xmax: "0"}), 1, undefined);

            expect(verdict).toEqual({messageKey: "FQCARDENGINE.WarningMsgXValueSuperiorXMax", format: {xmax: 0}});
        });

        it("evaluateXYBounds ne juge pas une variable que le joueur ne choisit pas", () => {
            // Carte à `xvalue` : XXX n'est pas choisi, sa borne plafonne la valeur calculée.
            const cardContent = makeChoice({xvalue: "nbTargets", xmax: "3"});

            expect(CardEffect.evaluateXYBounds(cardContent, undefined, undefined)).toBeNull();
            expect(cardContent.xmax).toBe(3);
        });
    });

    describe("substituteXAndYValue", () => {
        it("hasVariables=true : substitue XXX/YYY par les valeurs saisies", () => {
            const cardContent = makeChoice({damage: "XXX+YYY"});

            CardEffect.substituteXAndYValue(cardContent, true, 3, 2);

            expect(cardContent.damage).toBe("3+2");
        });

        it("hasVariables=false mais xvalue/yvalue définis : calcule via getXYValue", () => {
            const spy = vi.spyOn(CardEffect, "getXYValue").mockReturnValueOnce(7).mockReturnValueOnce(2);
            const cardContent = makeChoice({damage: "XXX+YYY", xvalue: "nbTargets", yvalue: "nbTargets"});

            CardEffect.substituteXAndYValue(cardContent, false, undefined, undefined);

            expect(spy).toHaveBeenCalledWith("nbTargets", expect.any(Array));
            expect(cardContent.damage).toBe("7+2");
            spy.mockRestore();
        });

        it("plafonne une valeur CALCULÉE par xmax/ymax", () => {
            const spy = vi.spyOn(CardEffect, "getXYValue").mockReturnValueOnce(9).mockReturnValueOnce(1);
            const cardContent = makeChoice({
                damage: "XXX+YYY", xvalue: "nbTargets", yvalue: "nbTargets", xmax: 4, ymax: 4
            });

            CardEffect.substituteXAndYValue(cardContent, false, undefined, undefined);

            expect(cardContent.damage).toBe("4+1");
            spy.mockRestore();
        });
    });

    describe("boundedXYValue", () => {
        it("plafonne par la borne quand elle est exploitable", () => {
            expect(CardEffect.boundedXYValue(9, 4)).toBe(4);
            expect(CardEffect.boundedXYValue(9, "4")).toBe(4);
            expect(CardEffect.boundedXYValue(2, 4)).toBe(2);
        });

        it("laisse la valeur intacte sans borne exploitable", () => {
            expect(CardEffect.boundedXYValue(9, "")).toBe(9);
            expect(CardEffect.boundedXYValue(9, undefined)).toBe(9);
            expect(CardEffect.boundedXYValue(9, "10+@dex")).toBe(9);
        });
    });

    // ─── Tâche 1 (tracer) : création de sbires de bout en bout ─────────────────
    //
    // Globals locaux NON fournis par tests/setup.js (FqCardEngineModule,
    // game.folders, game.userId, globalThis.Folder) : posés en beforeEach et
    // nettoyés en afterEach, patron T-04-05 (tests/hook/socket-lib.test.js).
    describe("Minion — création de sbires", () => {
        beforeEach(() => {
            globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
            game.userId = "userCharacterId";
            game.folders = {find: vi.fn(() => undefined)};
            globalThis.Folder = {create: vi.fn()};
        });

        afterEach(() => {
            globalThis.FqCardEngineModule = undefined;
            globalThis.Folder = undefined;
            game.folders = undefined;
            game.userId = undefined;
        });

        it("getTempActorFolder renvoie le dossier Temporaire quand présent", () => {
            const tempFolder = {id: "tmp", type: "Actor", name: "Temporaire"};
            game.folders.find = vi.fn((fn) => [tempFolder].find(fn));

            expect(Minion.getTempActorFolder()).toBe(tempFolder);
        });

        it("getTempActorFolder renvoie undefined si absent", () => {
            game.folders.find = vi.fn((fn) => [].find(fn));

            expect(Minion.getTempActorFolder()).toBeUndefined();
        });

        it("createTempFold crée le dossier Temporaire de type Actor", async () => {
            game.folders.find = vi.fn(() => undefined);

            await Minion.createTempFold();

            expect(Folder.create).toHaveBeenCalledWith({name: "Temporaire", type: "Actor"});
        });

        it("createTempFold ne recrée pas un dossier Temporaire déjà là", async () => {
            game.folders.find = vi.fn((fn) => [{id: "tmp", type: "Actor", name: "Temporaire"}].find(fn));

            await Minion.createTempFold();

            expect(Folder.create).not.toHaveBeenCalled();
        });

        it("createActor SANS dossier Temporaire : demande sa création au MJ puis délègue à createActorData", async () => {
            game.folders.find = vi.fn(() => undefined);
            const spy = vi.spyOn(Minion, "createActorData").mockResolvedValue(undefined);

            await Minion.createActor({name: "minionName"}, "left");

            expect(socket.executeAsGM).toHaveBeenCalledWith("createTempFold");
            expect(spy).toHaveBeenCalledWith({name: "minionName"}, "left");

            spy.mockRestore();
        });

        it("createActor AVEC dossier Temporaire déjà présent : ne demande pas sa création au MJ", async () => {
            game.folders.find = vi.fn((fn) => [{id: "tmp", type: "Actor", name: "Temporaire"}].find(fn));
            const spy = vi.spyOn(Minion, "createActorData").mockResolvedValue(undefined);

            await Minion.createActor({name: "minionName"}, "left");

            expect(socket.executeAsGM).not.toHaveBeenCalledWith("createTempFold");
            expect(spy).toHaveBeenCalledWith({name: "minionName"}, "left");

            spy.mockRestore();
        });

        it("createActorsOnZone : pose le sbire sur le coin de la case de la zone, sans direction", async () => {
            game.folders.find = vi.fn((fn) => [{id: "tmp", type: "Actor", name: "Temporaire"}].find(fn));
            const spy = vi.spyOn(Minion, "createActorData").mockResolvedValue(undefined);

            const created = await Minion.createActorsOnZone([{name: "skeleton"}],
                {type: "rectangle", originX: 60, originY: 25, width: 1, height: 1});

            expect(created).toBe(1);
            expect(spy).toHaveBeenCalledWith({name: "skeleton"}, null, {x: 60, y: 25});

            spy.mockRestore();
        });

        it("createActorsOnZone : une zone 2×2 accueille 4 sbires, un par case, en ordre de lecture", async () => {
            game.folders.find = vi.fn((fn) => [{id: "tmp", type: "Actor", name: "Temporaire"}].find(fn));
            const spy = vi.spyOn(Minion, "createActorData").mockResolvedValue(undefined);
            const skeletons = [{name: "s1"}, {name: "s2"}, {name: "s3"}, {name: "s4"}];

            // Grille 5 (world de test) : la zone couvre (60,25), (65,25), (60,30), (65,30).
            const created = await Minion.createActorsOnZone(skeletons,
                {type: "rectangle", originX: 60, originY: 25, width: 2, height: 2});

            expect(created).toBe(4);
            expect(spy).toHaveBeenNthCalledWith(1, skeletons[0], null, {x: 60, y: 25});
            expect(spy).toHaveBeenNthCalledWith(2, skeletons[1], null, {x: 65, y: 25});
            expect(spy).toHaveBeenNthCalledWith(3, skeletons[2], null, {x: 60, y: 30});
            expect(spy).toHaveBeenNthCalledWith(4, skeletons[3], null, {x: 65, y: 30});

            spy.mockRestore();
        });

        it("createActorsOnZone : jamais plus de sbires que de cases couvertes", async () => {
            game.folders.find = vi.fn((fn) => [{id: "tmp", type: "Actor", name: "Temporaire"}].find(fn));
            const spy = vi.spyOn(Minion, "createActorData").mockResolvedValue(undefined);

            // 4 sbires déclarés mais une zone d'une seule case : un seul apparaît.
            const created = await Minion.createActorsOnZone(
                [{name: "s1"}, {name: "s2"}, {name: "s3"}, {name: "s4"}],
                {type: "rectangle", originX: 0, originY: 0, width: 1, height: 1});

            expect(created).toBe(1);
            expect(spy).toHaveBeenCalledTimes(1);

            spy.mockRestore();
        });

        it("zoneSquares : une forme non rectangulaire n'offre que sa case d'origine", () => {
            expect(Minion.zoneSquares({type: "circle", originX: 10, originY: 20, size: 6}))
                .toEqual([{x: 10, y: 20}]);
        });

        it("createActorsOnZone : sans géométrie de zone exploitable, aucun sbire n'est créé", async () => {
            game.folders.find = vi.fn((fn) => [{id: "tmp", type: "Actor", name: "Temporaire"}].find(fn));
            const spy = vi.spyOn(Minion, "createActorData").mockResolvedValue(undefined);

            // Carte jouée sans pose de zone, pose annulée, ou sbire absent : mieux vaut
            // pas de sbire qu'un sbire aux pieds du lanceur.
            await expect(Minion.createActorsOnZone([{name: "skeleton"}], null)).resolves.toBe(0);
            await expect(Minion.createActorsOnZone([{name: "skeleton"}], {})).resolves.toBe(0);
            await expect(Minion.createActorsOnZone(undefined, {originX: 0, originY: 0})).resolves.toBe(0);
            expect(spy).not.toHaveBeenCalled();

            spy.mockRestore();
        });

        describe("createActorData", () => {
            beforeEach(() => {
                vi.spyOn(Minion, "getTempActorFolder").mockReturnValue({id: "tmp"});
                // Doc de compendium complet (bonus/movement inclus) pour couvrir
                // toutes les branches de surcharge de minion.data sans planter
                // sur les clés absentes du doc minimal de tests/setup.js.
                game.packs.get.mockReturnValue({
                    getDocuments: vi.fn(async () => ([{
                        name: "minionName",
                        ownership: {},
                        system: {
                            attributes: {hp: {max: 10, value: 10}, movement: {speeds: {walk: 0}}},
                            fq: {
                                attributes: {critical: 1, evasion: 1},
                                action: {max: 1, value: 1},
                                mana: {max: 1, value: 1},
                                zeal: {max: 8, value: 1},
                                bonus: {damage: 0, heal: 0}
                            }
                        }
                    }]))
                });
            });

            afterEach(() => {
                Minion.getTempActorFolder.mockRestore();
            });

            it("construit actorData depuis le compendium, applique toutes les surcharges de minion.data et délègue au MJ via socket", async () => {
                const minion = {
                    name: "minionName",
                    data: {
                        hp: "1d6", critical: "1", evasion: "1", action: "1", mana: "1",
                        zeal: "1", damageBonus: "1", healBonus: "1", movement: "1"
                    }
                };

                await Minion.createActorData(minion, "left");

                expect(game.packs.get).toHaveBeenCalledWith("fq-card-engine.minions-fq8");
                expect(socket.executeAsGM).toHaveBeenCalledWith(
                    "createActorFromData",
                    expect.objectContaining({
                        folder: "tmp",
                        ownership: {userCharacterId: 3},
                        system: expect.objectContaining({
                            attributes: expect.objectContaining({
                                hp: {max: 10, value: 10},
                                movement: {speeds: {walk: 10}}
                            }),
                            fq: expect.objectContaining({
                                attributes: {critical: 10, evasion: 10},
                                action: {max: 10, value: 10},
                                mana: {max: 10, value: 10},
                                zeal: {max: 8, value: 10}, // zeal.max reste DEFAULT_MAX_ZEAL, pas la valeur roulée
                                bonus: {damage: 10, heal: 10}
                            })
                        })
                    }),
                    "userCharacterId",
                    "left",
                    undefined,
                    null,
                    // L'invocateur n'est pas inscrit au combat du bac à sable :
                    // aucune initiative n'est déductible pour son sbire.
                    null
                );
            });

            it("sans minion.data : n'applique aucune surcharge mais crée quand même l'acteur (ownership + socket)", async () => {
                await Minion.createActorData({name: "minionName"}, "up");

                expect(socket.executeAsGM).toHaveBeenCalledWith(
                    "createActorFromData",
                    expect.objectContaining({
                        folder: "tmp",
                        ownership: {userCharacterId: 3},
                        system: expect.objectContaining({
                            attributes: expect.objectContaining({hp: {max: 10, value: 10}})
                        })
                    }),
                    "userCharacterId",
                    "up",
                    undefined,
                    null,
                    null
                );
            });
        });
    });

    // ─── Tâche 2 : branches profondes CardResolution.resolve / playApplyEffectsFormulas
    // / prepareDataFromCard / checkIfCanUseCard ─────────────────────────────────

    describe("CardResolution.resolve — branches draw/minions/executeEval/applyEffectsFormulas/HP", () => {
        it("draw : délègue à CombatTurn.drawWithRecall (même pioche qu'en début de tour)", async () => {
            const spy = vi.spyOn(CombatTurn, "drawWithRecall").mockResolvedValue(2);
            const hand = {draw: vi.fn()};
            const card = makeCard({parent: hand, source: "sourceRef"});
            const cardContent = makeChoice({draw: 2});

            await CardResolution.resolve(cardContent, card, {});

            expect(spy).toHaveBeenCalledWith(game.user, Constants.actorCurrent, hand, "sourceRef", 2);
        });

        it("minions : un seul sbire pour une seule direction sélectionnée", async () => {
            const spy = vi.spyOn(Minion, "createActor").mockResolvedValue(undefined);
            const minion = {name: "goblin"};
            const cardContent = makeChoice({minions: [minion]});
            const fd = {minionDown: true};

            await CardResolution.resolve(cardContent, makeCard(), fd);

            expect(spy).toHaveBeenCalledTimes(1);
            expect(spy).toHaveBeenCalledWith(minion, "down");

            spy.mockRestore();
        });

        it("minionsOnZone : un seul sbire, posé sur la case de la zone, sans croix directionnelle", async () => {
            const onZone = vi.spyOn(Minion, "createActorsOnZone").mockResolvedValue(true);
            const byDirection = vi.spyOn(Minion, "createActor").mockResolvedValue(undefined);
            const minion = {name: "skeleton"};
            const zonePlacement = {type: "rectangle", originX: 60, originY: 25};
            const cardContent = makeChoice({minions: [minion, {name: "ignoré"}], minionsOnZone: true, zonePlacement});

            // Des directions cochées ne doivent RIEN changer : la zone fait foi.
            await CardResolution.resolve(cardContent, makeCard(), {minionDown: true, minionLeft: true});

            expect(onZone).toHaveBeenCalledTimes(1);
            expect(onZone).toHaveBeenCalledWith([minion, {name: "ignoré"}], zonePlacement);
            expect(byDirection).not.toHaveBeenCalled();

            onZone.mockRestore();
            byDirection.mockRestore();
        });

        it("minions : un sbire DISTINCT par emplacement sélectionné (minion[i] → i-ème direction)", async () => {
            const spy = vi.spyOn(Minion, "createActor").mockResolvedValue(undefined);
            const m1 = {name: "goblin"};
            const m2 = {name: "orc"};
            const m3 = {name: "kobold"};
            const cardContent = makeChoice({minions: [m1, m2, m3]});
            // 2 directions sélectionnées (ordre parcouru : left, up, right, down).
            const fd = {minionLeft: true, minionUp: false, minionRight: true, minionDown: false};

            await CardResolution.resolve(cardContent, makeCard(), fd);

            expect(spy).toHaveBeenCalledTimes(2);
            expect(spy).toHaveBeenNthCalledWith(1, m1, "left");
            expect(spy).toHaveBeenNthCalledWith(2, m2, "right");

            spy.mockRestore();
        });

        it("executeEval : décode les entités HTML (&gt;/&lt;/&amp;) puis exécute le script", async () => {
            globalThis.__evalProbe = 0;
            const cardContent = makeChoice({executeEval: "globalThis.__evalProbe = (1 &gt; 0 &amp;&amp; 2 &lt; 3) ? 42 : 0;"});

            await CardResolution.resolve(cardContent, makeCard(), {});

            expect(cardContent.executeEval).toBe("globalThis.__evalProbe = (1 > 0 && 2 < 3) ? 42 : 0;");
            expect(globalThis.__evalProbe).toBe(42);

            delete globalThis.__evalProbe;
        });

        it("executeEval + jet annexe : le dé est jeté avant la sélection de cartes et inscrit au rapport", async () => {
            const savedModule = globalThis.FqCardEngineModule;
            globalThis.FqCardEngineModule = {...savedModule, rolls: {side: SideRoll.request}};
            const selection = vi.spyOn(CardSelection, "playCardSelection").mockResolvedValue(null);
            // Le script ne voit le total qu'au rappel : c'est là qu'il décide de la copie.
            const cardContent = makeChoice({
                executeEval: "FqCardEngineModule.rolls.side(cardContent, {title: \"Magie\", formula: \"1d6\"}, roll => {"
                    + " cardContent.chooseCardsList = \"fq-card-engine.decks-pattern-fq8.Deck.Carte\";"
                    + " cardContent.chooseCardsCount = \"1\"; return \"Copie\"; });"
            });

            await CardResolution.resolve(cardContent, makeCard(), {});

            expect(selection).toHaveBeenCalledTimes(1);
            expect(cardContent).not.toHaveProperty("sideRolls");
            expect(ResultChatLog.publish).toHaveBeenCalledWith(game.user.character, expect.objectContaining({
                extraRolls: [expect.objectContaining({title: "Magie", formula: "1d6", total: 10, outcome: "Copie"})]
            }));

            selection.mockRestore();
            globalThis.FqCardEngineModule = savedModule;
        });

        // Le script d'effet s'évaluait au cœur de la résolution de la carte : il
        // en voyait le rapport de jet, l'estampille, les résultats en cours.
        it("executeEval : voit cardContent, card et to, et rien des variables du moteur", async () => {
            const cardContent = makeChoice({
                name: "FQCARDTITLE.Probe",
                executeEval: "globalThis.__evalProbe = [cardContent.name, card.id, to.id,"
                    + " typeof resultArray, typeof report, typeof play, typeof fd].join();"
            });

            await CardResolution.resolve(cardContent, makeCard({id: "c1"}), {}, {id: "pile1"});

            expect(globalThis.__evalProbe)
                .toBe("FQCARDTITLE.Probe,c1,pile1,undefined,undefined,undefined,undefined");

            delete globalThis.__evalProbe;
        });

        it("executeEval qui lève : logue console.error et le jeu de la carte continue", async () => {
            const spy = vi.spyOn(console, "error").mockImplementation(() => {
            });
            const cardContent = makeChoice({executeEval: "nExistePas("});

            await expect(CardResolution.resolve(cardContent, makeCard(), {})).resolves.not.toThrow();

            expect(spy).toHaveBeenCalled();
            spy.mockRestore();
        });

        it("applyEffectsFormulas non vide : appelle playApplyEffectsFormulas et concatène les messages", async () => {
            const spy = vi.spyOn(CardEffect, "playApplyEffectsFormulas")
                .mockResolvedValue({messages: ["Message effet déclenché"], pending: null});
            const cardContent = makeChoice({applyEffectsFormulas: [{formula: "1d20", title: "T", effects: []}]});

            await CardResolution.resolve(cardContent, makeCard(), {});

            expect(spy).toHaveBeenCalledWith(cardContent.applyEffectsFormulas[0], cardContent,
                expect.any(RollReport));
            expect(ResultChatLog.publish).toHaveBeenCalledWith(game.user.character,
                expect.objectContaining({messages: expect.arrayContaining(["Message effet déclenché"])}));

            spy.mockRestore();
        });

        it("resultArray non vide : applique les PV via socket.executeAsGM('applyActorHpModification', ...) par résultat", async () => {
            Damage.buildDamageDiceLauncher.mockResolvedValueOnce([
                {targetTokenId: "token1", value: 5, type: "damageFQ"},
                {targetTokenId: "token2", value: 3, type: "healFQ"}
            ]);
            const cardContent = makeChoice({damage: "1d6"});

            await CardResolution.resolve(cardContent, makeCard(), {});

            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification", "token1", 5, "damageFQ", CARD_STAMP);
            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification", "token2", 3, "healFQ", CARD_STAMP);
        });

        // Le MJ écrit les points de vie, et il n'affiche pas forcément la scène
        // du combat : un id nu n'y désignait plus personne, et le coup était
        // perdu sans un mot. La cible lui est désignée scène comprise.
        it("désigne chaque cible au MJ par sa référence complète, scène comprise", async () => {
            game.canvas.scene = sceneWithTokens("salle", ["token1", "token2"]);
            Damage.buildDamageDiceLauncher.mockResolvedValueOnce([
                {targetTokenId: "token1", value: 5, type: "damageFQ"},
                {targetTokenId: "token2", value: 3, type: "healFQ"}
            ]);

            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});

            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification",
                "Scene.salle.Token.token1", 5, "damageFQ", CARD_STAMP);
            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification",
                "Scene.salle.Token.token2", 3, "healFQ", CARD_STAMP);
        });

        it("la scène est figée avant l'animation : changer de scène pendant qu'elle se déroule ne déplace pas le coup", async () => {
            game.canvas.scene = sceneWithTokens("salle", ["token1"]);
            // Une scène dupliquée garde les ids de jeton de son modèle : relu
            // après l'animation, l'id désignerait le jumeau de la salle suivante.
            registerResultPresenter(async () => {
                game.canvas.scene = sceneWithTokens("salle-suivante", ["token1"]);
            });
            Damage.buildDamageDiceLauncher.mockImplementationOnce(async (actor, content, report) => {
                report.addResult({
                    targetTokenId: "token1", targetName: "Cible", value: 5,
                    type: "damageFQ", critical: false, evasion: false
                });
                return [{targetTokenId: "token1", value: 5, type: "damageFQ"}];
            });

            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});

            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification",
                "Scene.salle.Token.token1", 5, "damageFQ", CARD_STAMP);
            expect(Damage.attackConsumption).toHaveBeenCalledWith(expect.anything(), expect.any(RollReport),
                expect.objectContaining({id: "salle"}));
            registerResultPresenter(null);
        });

        // Le MJ écrit aussi le journal du combat, et `game.combat` est chez lui
        // le combat de la scène qu'il AFFICHE : celui qui joue lui dit lequel.
        it("dit au MJ dans quel combat la carte est jouée", async () => {
            game.combat.id = "combat-des-joueurs";
            Damage.buildDamageDiceLauncher.mockResolvedValueOnce([{targetTokenId: "token1", value: 5, type: "damageFQ"}]);

            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});

            const logCall = socket.executeAsGM.mock.calls.findLast(call => call[0] === "logCardPlayed");
            expect(logCall.at(-1)).toBe("combat-des-joueurs");
        });

        it("toutes les écritures de points de vie d'UN jeu portent la même estampille, lanceur compris", async () => {
            Damage.buildDamageDiceLauncher.mockResolvedValueOnce([
                {targetTokenId: "token1", value: 5, type: "damageFQ"},
                {targetTokenId: "token2", value: 3, type: "damageFQ"}
            ]);
            const cardContent = makeChoice({damage: "1d6", name: "FQCARDCHOICE.red"});

            await CardResolution.resolve(cardContent, makeCard(), {});

            const stamps = socket.executeAsGM.mock.calls
                .filter(([name]) => name === "applyActorHpModification")
                .map(call => call[4]);
            expect(stamps).toHaveLength(2);
            expect(stamps[0]).toEqual({
                id: expect.any(String), actorId: "userCharacterId", cardName: "Card", choiceName: "FQCARDCHOICE.red"
            });
            expect(stamps[1]).toBe(stamps[0]);
            expect(ResourceHandler.applyHpModification).toHaveBeenCalledWith(cardContent, game.user.character, stamps[0]);
        });

        it("deux jeux de la même carte ne partagent pas leur estampille", async () => {
            const hit = [{targetTokenId: "token1", value: 5, type: "damageFQ"}];
            Damage.buildDamageDiceLauncher.mockResolvedValueOnce(hit).mockResolvedValueOnce(hit);

            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});
            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});

            const [first, second] = socket.executeAsGM.mock.calls
                .filter(([name]) => name === "applyActorHpModification")
                .map(call => call[4].id);
            expect(first).not.toBe(second);
        });

        it("la carte ne prête plus son nom une fois résolue, même si elle échoue", async () => {
            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});
            expect(PlaySource.currentSource()).toBeNull();

            Damage.buildDamageDiceLauncher.mockRejectedValueOnce(new Error("boom"));
            await expect(CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {})).rejects.toThrow("boom");
            expect(PlaySource.currentSource()).toBeNull();
        });

        // La résolution d'une carte est une suite d'étapes dont l'ORDRE fait la
        // règle : le coût avant le script, le script avant les dés, le résultat
        // montré avant que quoi que ce soit ne change, les effets avant les
        // points de vie. Ce test fige la suite entière, d'un bout à l'autre.
        it("déroule ses étapes dans l'ordre, du coût au journal", async () => {
            const order = [];
            const step = name => () => {
                order.push(name);
            };
            const spies = [
                vi.spyOn(WeaponDamage, "substituteInDamage").mockImplementation(step("arme")),
                vi.spyOn(SideRoll, "settle").mockImplementation(async () => step("jets annexes")()),
                vi.spyOn(CombatTurn, "drawWithRecall").mockImplementation(async () => step("pioche")()),
                vi.spyOn(CardEffect, "retrieveCardFromDiscard").mockImplementation(async () => step("reprise en défausse")()),
                vi.spyOn(CardEffect, "retrieveCardFromDeck").mockImplementation(async () => step("reprise au deck")()),
                vi.spyOn(CardEffect, "destroyCardFromDiscard").mockImplementation(async () => step("destruction")()),
                vi.spyOn(CardEffect, "duplicateCardFromHand").mockImplementation(async () => step("duplication")()),
                vi.spyOn(CardSelection, "playCardSelection").mockImplementation(async () => step("encart")()),
                vi.spyOn(Minion, "createActor").mockImplementation(async () => step("sbire")()),
                vi.spyOn(CardEffect, "playApplyEffectsFormulas").mockImplementation(async () => {
                    order.push("formules d'effets");
                    return {messages: [], pending: {id: "en attente"}};
                }),
                vi.spyOn(CardEffect, "applyPendingEffects").mockImplementation(async () => step("effets posés")()),
                vi.spyOn(Facing, "faceTarget").mockImplementation(step("orientation"))
            ];
            ResourceHandler.consumeResources.mockImplementationOnce(step("coût"));
            ResourceHandler.applyHpModification.mockImplementationOnce(step("pv du lanceur"));
            Damage.buildDamageDiceLauncher.mockImplementationOnce(async (actor, content, report) => {
                order.push("dégâts");
                report.addResult({
                    targetTokenId: "token1", targetName: "Cible", value: 5,
                    type: "damageFQ", critical: false, evasion: false
                });
                return [{targetTokenId: "token1", value: 5, type: "damageFQ"}];
            });
            Damage.buildHealDiceLauncher.mockImplementationOnce(async () => {
                order.push("soins");
                return [];
            });
            Damage.attackConsumption.mockReturnValueOnce(["Scene.salle.Token.token1", ["effet"]]);
            Fx.preloadEffectAssets.mockImplementationOnce(step("préchargement FX"));
            Fx.handleSpecialEffect.mockImplementationOnce(async () => step("fx")());
            ResultChatLog.publish.mockImplementationOnce(step("chat"));
            socket.executeAsGM.mockImplementation(async name => {
                order.push({
                    consumeAttackEffects: "effets consommés",
                    applyActorHpModification: "pv des cibles",
                    logCardPlayed: "journal"
                }[name] ?? name);
            });
            registerResultPresenter(async () => step("résultat")());
            globalThis.__playOrder = order;
            const cardContent = makeChoice({
                executeEval: "globalThis.__playOrder.push(\"script\");",
                damage: "1d6", heal: "2", draw: 1,
                retrieveFromDiscard: "une", retrieveFromDeck: "une", destroyFromDiscard: "une", duplicateFromHand: "une",
                chooseCardsList: "fq-card-engine.decks-pattern-fq8.Deck.Carte", chooseCardsCount: "1",
                minions: [{name: "goblin"}],
                applyEffectsFormulas: [{data: []}]
            });

            await CardResolution.resolve(cardContent, makeCard(), {minionDown: true}, {id: "défausse"});

            expect(order).toEqual([
                "coût", "arme", "script", "jets annexes",
                "dégâts", "soins",
                "pioche", "reprise en défausse", "reprise au deck", "destruction", "duplication", "encart",
                "sbire",
                "formules d'effets",
                "préchargement FX", "résultat",
                "effets consommés", "effets posés", "pv du lanceur",
                "orientation", "fx", "pv des cibles",
                "chat", "journal"
            ]);

            delete globalThis.__playOrder;
            socket.executeAsGM.mockReset();
            registerResultPresenter(null);
            spies.forEach(spy => spy.mockRestore());
        });

        it("les PV n'arrivent qu'une fois l'affichage du résultat terminé", async () => {
            let presented = false;
            let presentedWhenApplied;
            registerResultPresenter(async () => {
                await new Promise(resolve => setTimeout(resolve, 5));
                presented = true;
            });
            socket.executeAsGM.mockImplementation((name) => {
                if (name === "applyActorHpModification") {
                    presentedWhenApplied = presented;
                }
            });
            // Le vrai lanceur remplit le rapport EN MÊME TEMPS qu'il rend ses
            // résultats : sans cela le rapport reste vide, et une résolution vide
            // n'ouvre légitimement aucune fenêtre.
            Damage.buildDamageDiceLauncher.mockImplementationOnce(async (actor, content, report) => {
                report.addResult({
                    targetTokenId: "token1", targetName: "Cible", value: 5,
                    type: "damageFQ", critical: false, evasion: false
                });
                return [{targetTokenId: "token1", value: 5, type: "damageFQ"}];
            });

            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});

            expect(presentedWhenApplied).toBe(true);
            registerResultPresenter(null);
        });

        // Ce que ce test verrouille : l'encart 🃏 est une attente de JOUEUR, et il
        // était attendu au milieu de la résolution. Une frappe runique ne montrait
        // donc rien et ne posait ses dégâts qu'une fois les runes choisies. Il part
        // sans être attendu : le voile s'ouvre pendant que la carte se termine.
        it("encart 🃏 : la carte ne l'attend pas, résultat et points de vie tombent sans lui", async () => {
            const order = [];
            let releaseSelection;
            registerResultPresenter(async () => {
                order.push("résultat");
            });
            socket.executeAsGM.mockImplementation(name => {
                if (name === "applyActorHpModification") {
                    order.push("pv");
                }
            });
            // Un voile que personne ne valide : la carte doit se terminer quand même.
            const selection = vi.spyOn(CardSelection, "playCardSelection").mockImplementation(() => {
                order.push("encart lancé");
                return new Promise(resolve => {
                    releaseSelection = resolve;
                });
            });
            Damage.buildDamageDiceLauncher.mockImplementationOnce(async (actor, content, report) => {
                report.addResult({
                    targetTokenId: "token1", targetName: "Cible", value: 5,
                    type: "damageFQ", critical: false, evasion: false
                });
                return [{targetTokenId: "token1", value: 5, type: "damageFQ"}];
            });
            const cardContent = makeChoice({
                damage: "1d6", chooseCardsList: "fq-card-engine.decks-pattern-fq8.Deck.Carte",
                chooseCardsCount: "1"
            });

            await CardResolution.resolve(cardContent, makeCard(), {});

            // La sélection est partie en premier et court toujours : la carte est
            // allée au bout sans elle.
            expect(order).toEqual(["encart lancé", "résultat", "pv"]);
            expect(selection.mock.calls[0][0]).toBe(cardContent);
            releaseSelection(null);
            registerResultPresenter(null);
        });

        // Le joueur choisit bien après la fin de la carte. Ce qui suit son choix
        // — où ranger les cartes, pour qui les jouer — lisait alors l'acteur de
        // la barre de main active, qui n'est pas forcément celui de la carte
        // pour celui qui tient plusieurs mains.
        it("encart 🃏 : il garde l'acteur de SA carte, même une fois la carte finie", async () => {
            const otherHero = {...game.user.character, id: "autre-heros", _id: "autre-heros", name: "Autre héros"};
            let releaseSelection;
            let actorAfterChoice;
            vi.spyOn(CardSelection, "playCardSelection").mockImplementation(async () => {
                await new Promise(resolve => {
                    releaseSelection = resolve;
                });
                actorAfterChoice = Constants.actorCurrent;
            });
            const cardContent = makeChoice({
                chooseCardsList: "fq-card-engine.decks-pattern-fq8.Deck.Carte", chooseCardsCount: "1"
            });

            await ActorContext.runAs(otherHero, () => CardResolution.resolve(cardContent, makeCard(), {}));
            // La carte est finie, le voile attend toujours le joueur.
            releaseSelection();
            await new Promise(resolve => setImmediate(resolve));

            expect(actorAfterChoice).toBe(otherHero);
            // Le choix fait, plus personne n'agit.
            expect(Constants.actorCurrent).toBe(game.user.character);
        });

        it("encart 🃏 qui échoue : la carte se résout quand même, le rejet est seulement journalisé", async () => {
            const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
            vi.spyOn(CardSelection, "playCardSelection").mockRejectedValue(new Error("voile cassé"));
            Damage.buildDamageDiceLauncher.mockImplementationOnce(async (actor, content, report) => {
                report.addResult({
                    targetTokenId: "token1", targetName: "Cible", value: 5,
                    type: "damageFQ", critical: false, evasion: false
                });
                return [{targetTokenId: "token1", value: 5, type: "damageFQ"}];
            });

            await CardResolution.resolve(
                makeChoice({damage: "1d6", chooseCardsList: "pack.deck.carte", chooseCardsCount: "1"}),
                makeCard(), {});

            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification", "token1", 5, "damageFQ", CARD_STAMP);
            expect(consoleError).toHaveBeenCalledWith(expect.any(Error));
        });

        it("sans encart 🃏 : aucune proposition n'est déclenchée", async () => {
            const selection = vi.spyOn(CardSelection, "playCardSelection").mockResolvedValue(null);

            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});

            expect(selection).not.toHaveBeenCalled();
        });

        it("un affichage défaillant ne retient pas les dégâts", async () => {
            vi.spyOn(console, "error").mockImplementation(() => {});
            registerResultPresenter(async () => {
                throw new Error("le calque a explosé");
            });
            // Le vrai lanceur remplit le rapport EN MÊME TEMPS qu'il rend ses
            // résultats : sans cela le rapport reste vide, et une résolution vide
            // n'ouvre légitimement aucune fenêtre.
            Damage.buildDamageDiceLauncher.mockImplementationOnce(async (actor, content, report) => {
                report.addResult({
                    targetTokenId: "token1", targetName: "Cible", value: 5,
                    type: "damageFQ", critical: false, evasion: false
                });
                return [{targetTokenId: "token1", value: 5, type: "damageFQ"}];
            });

            await CardResolution.resolve(makeChoice({damage: "1d6"}), makeCard(), {});

            expect(socket.executeAsGM).toHaveBeenCalledWith("applyActorHpModification", "token1", 5, "damageFQ", CARD_STAMP);
            registerResultPresenter(null);
        });
    });

    describe("playApplyEffectsFormulas", () => {
        // ActiveEffect n'est pas fourni par tests/setup.js : posé localement et
        // nettoyé en afterEach (patron T-04-05).
        beforeEach(() => {
            globalThis.ActiveEffect = {implementation: {create: vi.fn()}};
        });

        afterEach(() => {
            globalThis.ActiveEffect = undefined;
        });

        it("match (self) : prépare l'effet sur le lanceur et rend ses messages, sans rien créer", async () => {
            const applyEffectsFormulas = {
                formula: "1d20",
                title: "Effet spécial",
                effects: [{
                    result: "10", self: true,
                    messages: [{key: "FQCARDENGINE.SomeMsg"}],
                    data: [{label: "Effet A", changes: []}]
                }]
            };

            const {messages, pending} = await CardEffect.playApplyEffectsFormulas(applyEffectsFormulas, makeChoice());

            // Rien n'est appliqué à la résolution : l'effet ne doit apparaître sur le
            // jeton qu'une fois le dé qui le déclenche montré au joueur.
            expect(ActiveEffect.implementation.create).not.toHaveBeenCalled();
            expect(messages).toEqual(expect.arrayContaining([expect.stringContaining("FQCARDENGINE.SomeMsg")]));
            expect(pending).not.toBeNull();

            await CardEffect.applyPendingEffects(pending);

            expect(ActiveEffect.implementation.create).toHaveBeenCalled();
            expect(socket.executeAsGM).not.toHaveBeenCalledWith("addEffectForTarget", expect.anything(), expect.anything());
        });

        it("match, cible (self=false + minReach défini) : applique l'effet à chaque cible via socket addEffectForTarget", async () => {
            const applyEffectsFormulas = {
                formula: "1d20",
                title: "T",
                effects: [{
                    result: "0", self: false,
                    messages: [],
                    data: [{label: "Effet Cible", changes: []}]
                }]
            };
            const cardContent = makeChoice({minReach: 1});

            const {pending} = await CardEffect.playApplyEffectsFormulas(applyEffectsFormulas, cardContent);
            await CardEffect.applyPendingEffects(pending);

            expect(socket.executeAsGM).toHaveBeenCalledWith("addEffectForTarget", expect.any(Object), "token1");
            expect(ActiveEffect.implementation.create).not.toHaveBeenCalled();
        });

        // Une cible porte son uuid, scène comprise : c'est lui qui part chez le
        // MJ, qui pose l'effet sans avoir à afficher la scène.
        it("l'effet d'une cible est demandé au MJ par la référence complète de son jeton", async () => {
            const applyEffectsFormulas = {
                formula: "1d20",
                title: "T",
                effects: [{
                    result: "0", self: false,
                    messages: [],
                    data: [{label: "Effet Cible", changes: []}]
                }]
            };
            const [target] = [...game.user.targets];
            target.document = {id: target.id, uuid: `Scene.salle.Token.${target.id}`};

            const {pending} = await CardEffect.playApplyEffectsFormulas(applyEffectsFormulas, makeChoice({minReach: 1}));
            await CardEffect.applyPendingEffects(pending);

            expect(socket.executeAsGM).toHaveBeenCalledWith("addEffectForTarget", expect.any(Object),
                `Scene.salle.Token.${target.id}`);
        });

        it("soin différé posé sur soi pendant son tour : il expire en fin de tour, après son tic", async () => {
            const savedCombat = game.combat;
            game.combat = {started: true, combatant: {actor: Constants.actorCurrent}};
            const applyEffectsFormulas = {
                // Le Roll simulé rend 10 : la formule d’effets tombe sur l’effet « 10 ».
                formula: "1d20", title: "Expansive Healing",
                effects: [{
                    result: "10", self: true, messages: [],
                    data: [{
                        name: "Expansive Healing",
                        changes: [{key: "system.fq.bonus.dot", value: "-(6+2*(@wis))", type: "add", priority: null}],
                        duration: {value: "1", units: "rounds"}
                    }]
                }]
            };

            const {pending} = await CardEffect.playApplyEffectsFormulas(applyEffectsFormulas, makeChoice());
            await CardEffect.applyPendingEffects(pending);

            expect(ActiveEffect.implementation.create).toHaveBeenCalledWith(
                expect.objectContaining({duration: expect.objectContaining({units: "rounds", expiry: "turnEnd"})}),
                {parent: Constants.actorCurrent});
            game.combat = savedCombat;
        });

        it("les cibles sont figées à la résolution, jamais relues au moment d'appliquer", async () => {
            const applyEffectsFormulas = {
                formula: "1d20",
                title: "T",
                effects: [{result: "0", self: false, messages: [], data: [{label: "E", changes: []}]}]
            };

            const {pending} = await CardEffect.playApplyEffectsFormulas(applyEffectsFormulas, makeChoice({minReach: 1}));
            // La sélection change pendant que l'animation tourne : elle ne doit plus peser.
            vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "tokenSurvenu"}]);
            await CardEffect.applyPendingEffects(pending);

            expect(socket.executeAsGM).toHaveBeenCalledWith("addEffectForTarget", expect.any(Object), "token1");
            expect(socket.executeAsGM).not.toHaveBeenCalledWith("addEffectForTarget", expect.anything(), "tokenSurvenu");
        });

        it("no match : aucun effet à appliquer, aucun message", async () => {
            const applyEffectsFormulas = {formula: "1d20", title: "T", effects: []};

            const {messages, pending} = await CardEffect.playApplyEffectsFormulas(applyEffectsFormulas, makeChoice());
            await CardEffect.applyPendingEffects(pending);

            expect(pending).toBeNull();
            expect(ActiveEffect.implementation.create).not.toHaveBeenCalled();
            expect(socket.executeAsGM).not.toHaveBeenCalledWith("addEffectForTarget", expect.anything(), expect.anything());
            expect(messages).toEqual([]);
        });

        describe("annonce du jet au rapport", () => {
            // Le `Roll` du socle rend le même total pour toute formule : le
            // résultat attendu d'un effet est lu ici tel qu'il est écrit.
            let resultSpy;

            beforeEach(() => {
                resultSpy = vi.spyOn(RollService, "rollResultSync").mockImplementation(value => Number(value));
            });

            afterEach(() => {
                resultSpy.mockRestore();
            });

            const constantFormula = (result = "1") => ({
                formula: "1", title: "Charge Bonus",
                effects: [{
                    result, self: true,
                    messages: [{key: "FQCARDENGINE.SomeMsg"}],
                    data: [{label: "Charge Bonus", changes: []}]
                }]
            });

            it("formule constante qui désigne un effet : l'effet est posé sans s'annoncer comme un jet", async () => {
                const report = new RollReport();

                const {messages, pending} = await CardEffect.playApplyEffectsFormulas(constantFormula(), makeChoice(), report);

                expect(report.extraRolls).toEqual([]);
                expect(pending.effects).toHaveLength(1);
                expect(messages).toEqual(expect.arrayContaining([expect.stringContaining("FQCARDENGINE.SomeMsg")]));
            });

            it("formule constante qui ne désigne aucun effet : la ligne reste, seul indice d'une carte mal écrite", async () => {
                const report = new RollReport();

                const {pending} = await CardEffect.playApplyEffectsFormulas(constantFormula("2"), makeChoice(), report);

                expect(pending).toBeNull();
                expect(report.extraRolls).toEqual([
                    expect.objectContaining({title: "Charge Bonus", formula: "1", total: 1, hit: false})
                ]);
            });

            it("formule à dés : le jet est annoncé avec son issue", async () => {
                const report = new RollReport();
                const dice = {...constantFormula("10"), formula: "1d20"};

                await CardEffect.playApplyEffectsFormulas(dice, makeChoice(), report);

                expect(report.extraRolls).toEqual([
                    expect.objectContaining({title: "Charge Bonus", formula: "1d20", total: 10, hit: true})
                ]);
            });
        });

        describe("choix à sauvegarde : effets réservés aux cibles qui la ratent", () => {
            /**
             * Un rapport où « tA » a réussi sa sauvegarde et « tB » l'a ratée.
             *
             * @returns {RollReport} Le rapport.
             */
            function savesReport() {
                const report = new RollReport();
                report.addHit({targetTokenId: "tA", targetName: "A", kind: "save", roll: 18, modifier: 0,
                    total: 18, threshold: 12, defended: true});
                report.addHit({targetTokenId: "tB", targetName: "B", kind: "save", roll: 3, modifier: 0,
                    total: 3, threshold: 12, defended: false});
                return report;
            }

            const formula = ({self = false, messages = []} = {}) => ({
                formula: "1d20", title: "T",
                effects: [{result: "0", self, messages, data: [{label: "E", changes: []}]}]
            });

            /** Un choix qui vise autrui et demande une sauvegarde. */
            const saveChoice = () => makeChoice({minReach: 1, hitType: "save"});

            it("ne vise que les cibles qui ont raté leur sauvegarde", async () => {
                vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "tA"}, {id: "tB"}]);

                const {pending} = await CardEffect.playApplyEffectsFormulas(formula(), saveChoice(), savesReport());
                await CardEffect.applyPendingEffects(pending);

                expect(socket.executeAsGM).toHaveBeenCalledWith("addEffectForTarget", expect.any(Object), "tB");
                expect(socket.executeAsGM).not.toHaveBeenCalledWith("addEffectForTarget", expect.anything(), "tA");
            });

            it("une cible sans sauvegarde consignée n'a rien pu opposer : elle subit l'effet", async () => {
                vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "tC"}]);

                const {pending} = await CardEffect.playApplyEffectsFormulas(formula(), saveChoice(), savesReport());
                await CardEffect.applyPendingEffects(pending);

                expect(socket.executeAsGM).toHaveBeenCalledWith("addEffectForTarget", expect.any(Object), "tC");
            });

            it("formule constante, toutes les cibles ont sauvegardé : aucun jet annoncé, leurs sauvegardes le disent", async () => {
                vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "tA"}]);
                // Le résultat attendu de l'effet est lu tel qu'il est écrit, et non
                // remplacé par le total unique du `Roll` du socle.
                const resultSpy = vi.spyOn(RollService, "rollResultSync").mockImplementation(value => Number(value));
                const report = savesReport();
                const constant = {...formula(), formula: "1", effects: [{...formula().effects[0], result: "1"}]};

                try {
                    const {pending} = await CardEffect.playApplyEffectsFormulas(constant, saveChoice(), report);

                    expect(pending).toBeNull();
                    expect(report.extraRolls).toEqual([]);
                } finally {
                    resultSpy.mockRestore();
                }
            });

            it("toutes les cibles ont sauvegardé : ni effet, ni message, et le jet est dit sans effet", async () => {
                vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "tA"}]);
                const report = savesReport();

                const {messages, pending} = await CardEffect.playApplyEffectsFormulas(
                    formula({messages: [{key: "FQCARDENGINE.SomeMsg"}]}), saveChoice(), report);

                expect(pending).toBeNull();
                expect(messages).toEqual([]);
                expect(report.extraRolls[0].hit).toBe(false);
            });

            it("un choix sans sauvegarde applique ses effets à toutes ses cibles", async () => {
                vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "tA"}, {id: "tB"}]);

                const {pending} = await CardEffect.playApplyEffectsFormulas(formula(), makeChoice({minReach: 1}),
                    savesReport());
                await CardEffect.applyPendingEffects(pending);

                expect(socket.executeAsGM).toHaveBeenCalledWith("addEffectForTarget", expect.any(Object), "tA");
                expect(socket.executeAsGM).toHaveBeenCalledWith("addEffectForTarget", expect.any(Object), "tB");
            });

            it("un effet sur le lanceur n'attend aucune sauvegarde", async () => {
                vi.spyOn(Constants, "myTargets").mockReturnValue([{id: "tA"}]);

                const {pending} = await CardEffect.playApplyEffectsFormulas(formula({self: true}), saveChoice(),
                    savesReport());
                await CardEffect.applyPendingEffects(pending);

                expect(ActiveEffect.implementation.create).toHaveBeenCalled();
            });

            it("consigne au rapport les effets posés sur chaque cible qui a raté, répétitions comptées", async () => {
                vi.spyOn(Constants, "myTargets").mockReturnValue([
                    {id: "tA", name: "A", document: {name: "A"}}, {id: "tB", name: "B", document: {name: "B"}}
                ]);
                const report = savesReport();
                const repeated = {formula: "1d20", title: "T", effects: [{result: "0", self: false, messages: [],
                    data: [{name: "Interruption", changes: []}, {name: "Interruption", changes: []}]}]};

                await CardEffect.playApplyEffectsFormulas(repeated, saveChoice(), report);

                expect(report.effects).toEqual([expect.objectContaining({
                    targetTokenId: "tB", effects: [{label: "Interruption", count: 2}]
                })]);
            });
        });
    });

    describe("prepareDataFromCard — coûts et bonus restants", () => {
        it("résout hp/action/mana/zeal/draw/drop/bonusCrit/bonusEva par jets de dés", async () => {
            const cardContent = {
                hp: "1d6", action: "1", mana: "1", zeal: "1",
                draw: "1", drop: "1", bonusCrit: "1", bonusEva: "1"
            };

            await CardEffect.prepareDataFromCard(cardContent);

            expect(cardContent.hp).toBe(10);
            expect(cardContent.action).toBe(10);
            expect(cardContent.mana).toBe(10);
            expect(cardContent.zeal).toBe(10);
            expect(cardContent.draw).toBe(10);
            expect(cardContent.drop).toBe(10);
            expect(cardContent.bonusCrit).toBe(10);
            expect(cardContent.bonusEva).toBe(10);
        });

        it("maxReach ajoute le bonus de portée de l'acteur (Constants.actorFQ.bonus.range)", async () => {
            // minReach doit être présent : la branche évalue minReach ET maxReach
            // dès que l'un des deux est truthy (fq-utils.js:356-358).
            game.user.character.system.fq.bonus.range = 3;
            const cardContent = {minReach: "1", maxReach: "1"};

            await CardEffect.prepareDataFromCard(cardContent);

            expect(cardContent.minReach).toBe(10);
            expect(cardContent.maxReach).toBe(13); // 10 (roll déterministe) + 3 (bonus.range)
        });

        it("une portée sans limite garde son mot-clé : ni jet, ni bonus de portée", async () => {
            game.user.character.system.fq.bonus.range = 3;
            const cardContent = {minReach: "1", maxReach: "infini"};

            await CardEffect.prepareDataFromCard(cardContent);

            expect(cardContent.minReach).toBe(10);
            expect(cardContent.maxReach).toBe("infini");
        });

        it("un nombre de cibles sans limite garde son mot-clé", async () => {
            const cardContent = {minReach: "1", maxReach: "2", nbTargets: "infini"};

            await CardEffect.prepareDataFromCard(cardContent);

            expect(cardContent.nbTargets).toBe("infini");
        });

        it("l'ancienne écriture est ramenée au mot-clé, au lieu d'un grand nombre + bonus", async () => {
            game.user.character.system.fq.bonus.range = 3;
            const cardContent = {minReach: "1", maxReach: "999999999", nbTargets: "9999"};

            await CardEffect.prepareDataFromCard(cardContent);

            expect(cardContent.maxReach).toBe("infini");
            expect(cardContent.nbTargets).toBe("infini");
        });

        it("le contenu préparé traverse JSON sans perdre sa portée (journal de combat, socket)", async () => {
            const cardContent = {minReach: "1", maxReach: "infini", nbTargets: "infini"};

            await CardEffect.prepareDataFromCard(cardContent);
            const logged = JSON.parse(JSON.stringify(cardContent));

            expect(logged.maxReach).toBe("infini");
            expect(logged.nbTargets).toBe("infini");
        });
    });

    describe("checkIfCanUseCard — branches combat et validations", () => {
        beforeEach(() => {
            game.combat = null;
            ResourceHandler.checkResources.mockReturnValue(true);
        });

        it("passif déjà rejoué ce round : renvoie false et publie WarningMsgCardAlreadyPlayedThisTurn", () => {
            game.combat = {round: 3};
            const cardContent = makeChoice({replayable: "passif", hasBeenPlayed: true, playedRound: "3"});

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard());

            expect(result).toBe(false);
            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("FQCARDENGINE.WarningMsgCardAlreadyPlayedThisTurn")
            }));
        });

        // Le blocage ne dépend plus du seul `replayable: "passif"` : une carte
        // éphémère générée déjà marquée jouée arrive en main épuisée pour le round
        // de sa création, et redevient jouable au round suivant.
        it("choix éphémère déjà joué ce round : renvoie false", () => {
            game.combat = {round: 3};
            const cardContent = makeChoice({replayable: "ephemere", hasBeenPlayed: true, playedRound: "3"});

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard());

            expect(result).toBe(false);
        });

        it("choix éphémère joué à un round antérieur : redevient jouable", () => {
            game.combat = {round: 4};
            const cardContent = makeChoice({replayable: "ephemere", hasBeenPlayed: true, playedRound: "3"});

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard());

            expect(result).toBe(true);
        });

        // Garde-fou : un `replayable` NUMÉRIQUE porte des charges. La carte est
        // marquée jouée à chaque usage mais doit rester rejouable dans le tour où
        // elle vient de l'être, tant qu'il lui reste des charges.
        it("carte à charges déjà jouée ce round : reste jouable", () => {
            game.combat = {round: 3};
            const cardContent = makeChoice({replayable: "2", hasBeenPlayed: true, playedRound: "3"});

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard());

            expect(result).toBe(true);
        });

        it("carte réactive jouée pendant le tour de son porteur : renvoie false et publie WarningMsgPlayReactiveCard", () => {
            game.combat = {round: 1, combatant: {actor: {id: "userCharacterId"}}};
            const cardContent = makeChoice({reactive: true});

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard());

            expect(result).toBe(false);
            expect(ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({
                content: expect.stringContaining("FQCARDENGINE.WarningMsgPlayReactiveCard")
            }));
        });

        it("carte réactive déjà jugée au déclenchement : ni la règle du tour ni ses conditions ne sont rejugées", () => {
            game.combat = {round: 1, combatant: {actor: {id: "userCharacterId"}}};
            const cardContent = makeChoice({reactive: true, customEvals: [{script: "false", errorMessages: []}]});

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard(), undefined, {judged: true});

            expect(result).toBe(true);
            expect(ChatMessage.create).not.toHaveBeenCalled();
            expect(ResourceHandler.checkResources).toHaveBeenCalledTimes(1);
        });

        it("carte déjà jugée : les réserves, elles, sont toujours contrôlées", () => {
            game.combat = {round: 1, combatant: {actor: {id: "userCharacterId"}}};
            ResourceHandler.checkResources.mockReturnValue(false);

            expect(CardEffect.checkIfCanUseCard(makeChoice({reactive: true}), makeCard(), undefined, {judged: true}))
                .toBe(false);
        });

        it("carte réactive jouée hors du tour de son porteur : reste jouable", () => {
            game.combat = {round: 1, combatant: {actor: {id: "someoneElse"}}};
            const cardContent = makeChoice({reactive: true});

            expect(CardEffect.checkIfCanUseCard(cardContent, makeCard())).toBe(true);
        });

        // Un combat dont l'initiative n'est pas encore lancée n'a PAS de combattant
        // actif : le garde de jouabilité doit répondre comme le halo de la main
        // (`isReactiveReady`) — personne ne joue son tour, donc rien ne bloque.
        it("carte réactive dans un combat sans combattant actif : reste jouable, sans erreur", () => {
            game.combat = {round: 1};
            const cardContent = makeChoice({reactive: true});

            expect(CardEffect.checkIfCanUseCard(cardContent, makeCard())).toBe(true);
        });

        // v2.0.2 : le moteur ne contrôle PLUS DU TOUT le ciblage. Tout le contrôle
        // (Default ET Skeletons) est remonté en amont, dans playValidatedCard, avant
        // callBackplayCard (via ResourceHandler.evaluateTargeting).
        it("le moteur ne bloque plus sur le ciblage : une carte à portée n'est pas rejetée par checkIfCanUseCard", () => {
            ResourceHandler.checkResources.mockReturnValue(true);
            const cardContent = makeChoice({minReach: 1, maxReach: 3, nbTargets: 1, targetType: "Default"});

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard());

            expect(result).toBe(true);
        });

        it("pioche insuffisante : publie WarningMsgNotEnoughDraw et renvoie false", () => {
            const card = makeCard({source: {cards: {size: 1}, drawnCards: []}});
            const cardContent = makeChoice({draw: 2});

            const result = CardEffect.checkIfCanUseCard(cardContent, card);

            expect(result).toBe(false);
            expect(ResourceHandler.createUserWarningMessage).toHaveBeenCalledWith(
                "FQCARDENGINE.WarningMsgNotEnoughDraw", game.user.character
            );
        });

        it("cas nominal : aucune condition bloquante, renvoie le résultat de checkResources", () => {
            const cardContent = makeChoice();

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard());

            expect(result).toBe(true);
            expect(ResourceHandler.checkResources).toHaveBeenCalledWith(cardContent, game.user.character);
        });

        // Ce que les tests suivants verrouillent : une copie GÉNÉRÉE naît sans
        // origine, donc sans `source`. Son deck paraissait vide, et toute rune qui
        // fait piocher (les trois Runes du crible) était déclarée injouable — elle
        // ne partait jamais en jeu immédiat, sans que rien n'explique pourquoi.
        it("carte générée qui fait piocher : le deck du joueur fait foi, la carte reste jouable", () => {
            const deck = {cards: {size: 8}, drawnCards: []};
            vi.spyOn(TradingCards, "getFirstDeck").mockReturnValue(deck);
            const cardContent = makeChoice({draw: 2});

            const result = CardEffect.checkIfCanUseCard(cardContent, makeCard({source: null}));

            expect(result).toBe(true);
            expect(ResourceHandler.createUserWarningMessage).not.toHaveBeenCalled();
        });

        it("carte générée sans deck du joueur : la pioche reste refusée", () => {
            vi.spyOn(TradingCards, "getFirstDeck").mockReturnValue(undefined);
            const cardContent = makeChoice({draw: 1});

            expect(CardEffect.checkIfCanUseCard(cardContent, makeCard({source: null}))).toBe(false);
        });

        it("carte ordinaire : c'est toujours SON deck qui est compté, pas celui du joueur", () => {
            const playerDeck = {cards: {size: 40}, drawnCards: []};
            vi.spyOn(TradingCards, "getFirstDeck").mockReturnValue(playerDeck);
            const cardContent = makeChoice({draw: 5});

            // Deck d'origine trop court : la carte reste injouable malgré le deck du joueur.
            const result = CardEffect.checkIfCanUseCard(cardContent,
                makeCard({source: {cards: {size: 2}, drawnCards: []}}));

            expect(result).toBe(false);
        });
    });

    describe("drawDeckOf — le deck dont une carte fait piocher", () => {
        it("carte ordinaire : son deck d'origine", () => {
            const source = {id: "deck-1"};

            expect(CardEffect.drawDeckOf(makeCard({source}))).toBe(source);
        });

        it("carte générée (sans origine) : le deck FQ du joueur", () => {
            const deck = {id: "deck-joueur"};
            vi.spyOn(TradingCards, "getFirstDeck").mockReturnValue(deck);

            expect(CardEffect.drawDeckOf(makeCard({source: null}))).toBe(deck);
        });

        it("ni origine ni deck de joueur : null, jamais undefined", () => {
            vi.spyOn(TradingCards, "getFirstDeck").mockReturnValue(undefined);

            expect(CardEffect.drawDeckOf(makeCard({source: null}))).toBeNull();
            expect(CardEffect.drawDeckOf(undefined)).toBeNull();
        });
    });

    // ─── Tâche 3 : helpers restants (X/Y, résolution d'attributs, purs) ────────

    describe("getXYValue", () => {
        it("nbTargets : renvoie la longueur des cibles (0 si vide)", async () => {
            expect(await CardEffect.getXYValue("nbTargets", [])).toBe(0);
            expect(await CardEffect.getXYValue("nbTargets", [{}, {}])).toBe(2);
        });

        it("reach avec une seule cible : délègue à Geometry.distanceBetweenTokens", async () => {
            Geometry.distanceBetweenTokens.mockReturnValue(4);
            const target = {document: {x: 0, y: 5, width: 1, height: 1}};

            const result = await CardEffect.getXYValue("reach", [target]);

            expect(result).toBe(4);
            expect(Geometry.distanceBetweenTokens).toHaveBeenCalledWith(
                expect.objectContaining({x: 5, y: 5}), target
            );
        });

        it("SCRIPT: : évalue le script après le préfixe", async () => {
            const result = await CardEffect.getXYValue("SCRIPT:2+2", []);
            expect(result).toBe(4);
        });

        // Une valeur X/Y se calcule aussi hors d'un jeu (ciblage) : son script
        // ne reçoit que les globaux, ni les variables de cette méthode.
        it("SCRIPT: : ne voit ni les variables du moteur, ni la carte", async () => {
            const result = await CardEffect.getXYValue(
                "SCRIPT:[typeof myTargets, typeof value, typeof cardContent].every(t => t === \"undefined\") ? 7 : -1", []);
            expect(result).toBe(7);
        });

        it("SCRIPT: qui lève une exception (ex. game.combat null) : renvoie 0 sans planter", async () => {
            const result = await CardEffect.getXYValue("SCRIPT:game.combat.flags.fq.logs", []);
            expect(result).toBe(0);
        });

        it("SCRIPT: dont le résultat n'est pas un nombre fini (undefined/NaN) : renvoie 0", async () => {
            expect(await CardEffect.getXYValue("SCRIPT:undefined", [])).toBe(0);
            expect(await CardEffect.getXYValue("SCRIPT:-2*undefined", [])).toBe(0);
        });

        it("défaut : délègue à getNestedAttribute sur le système du personnage", async () => {
            game.user.character.system.attributes.hp = {value: "5"};

            const result = await CardEffect.getXYValue("attributes.hp.value", []);

            expect(result).toBe(10); // rollResultSync("5") -> total déterministe
        });
    });

    describe("getNestedAttribute", () => {
        it("clé vide : renvoie 0", async () => {
            expect(await CardEffect.getNestedAttribute({foo: "bar"}, "")).toBe(0);
        });

        it("chemin présent : renvoie le total du jet (roll déterministe)", async () => {
            expect(await CardEffect.getNestedAttribute({a: {b: "3"}}, "a.b")).toBe(10);
        });

        it("chemin absent : renvoie 0", async () => {
            expect(await CardEffect.getNestedAttribute({a: {}}, "a.c")).toBe(0);
        });

        it("maillon intermédiaire null : renvoie 0 sans lever", async () => {
            expect(() => CardEffect.getNestedAttribute({a: null}, "a.b")).not.toThrow();
            expect(await CardEffect.getNestedAttribute({a: null}, "a.b")).toBe(0);
        });

        it("objet racine null/undefined (personnage absent) : renvoie 0 sans lever", async () => {
            expect(await CardEffect.getNestedAttribute(undefined, "a.b")).toBe(0);
            expect(await CardEffect.getNestedAttribute(null, "a")).toBe(0);
        });

        it("valeur finale résolue à null : renvoie 0 sans lever", async () => {
            expect(await CardEffect.getNestedAttribute({a: {b: null}}, "a.b")).toBe(0);
        });
    });

    describe("recalculatedWithWYValue", () => {
        it("remplace XXX/YYY dans les chaînes imbriquées, laisse les non-chaînes intactes", () => {
            const cardContent = {
                top: "XXX dégâts, YYY portée",
                nested: {inner: "encore XXX"},
                untouched: 42,
                flag: true
            };

            CardEffect.recalculatedWithWYValue(cardContent, 5, 3);

            expect(cardContent.top).toBe("5 dégâts, 3 portée");
            expect(cardContent.nested.inner).toBe("encore 5");
            expect(cardContent.untouched).toBe(42);
            expect(cardContent.flag).toBe(true);
        });
    });

    describe("stringifyObjValue", () => {
        it("convertit récursivement les valeurs primitives en chaînes", () => {
            const result = CardEffect.stringifyObjValue({a: 1, b: true, nested: {c: 2}});

            expect(result.a).toBe("1");
            expect(result.b).toBe("true");
            expect(result.nested.c).toBe("2");
        });
    });

    describe("hasAbilitiesBonus / replaceAbilitiesBonus", () => {
        beforeEach(() => {
            game.user.character.system.abilities = {
                str: {mod: 2}, dex: {mod: 0}, con: {mod: -1},
                int: {mod: 0}, wis: {mod: 0}, cha: {mod: 0}
            };
        });

        it("replaceAbilitiesBonus substitue chaque référence @xxx par le modificateur correspondant", () => {
            const result = RollService.replaceAbilitiesBonus("@str/@dex/@con/@int/@wis/@cha");
            expect(result).toBe("2/0/-1/0/0/0");
        });

        it("hasAbilitiesBonus : true si au moins une référence a un modificateur strictement positif", () => {
            expect(RollService.hasAbilitiesBonus("bonus @str")).toBe(true);
        });

        it("hasAbilitiesBonus : false si aucune référence n'a de modificateur positif", () => {
            expect(RollService.hasAbilitiesBonus("bonus @dex @con")).toBe(false);
        });

        it("hasAbilitiesBonus : false sans lever sur une valeur non-string (carte à 0 choix → undefined)", () => {
            expect(() => RollService.hasAbilitiesBonus(undefined)).not.toThrow();
            expect(RollService.hasAbilitiesBonus(undefined)).toBe(false);
            expect(RollService.hasAbilitiesBonus(null)).toBe(false);
        });

        it("hasAbilitiesBonus : false sans lever quand l'utilisateur n'a aucun personnage assigné (MJ)", () => {
            const character = game.user.character;
            game.user.character = undefined;
            try {
                expect(() => RollService.hasAbilitiesBonus("@dex")).not.toThrow();
                expect(RollService.hasAbilitiesBonus("@dex")).toBe(false);
                expect(RollService.hasAbilitiesBonus("@str")).toBe(false);
            } finally {
                game.user.character = character;
            }
        });

        it("replaceAbilitiesBonus : substitue 0 quand l'utilisateur n'a aucun personnage assigné (MJ)", () => {
            const character = game.user.character;
            game.user.character = undefined;
            try {
                expect(RollService.replaceAbilitiesBonus("@str/@dex")).toBe("0/0");
            } finally {
                game.user.character = character;
            }
        });
    });

    describe("getNbValideMinionLocationSelected / getNbMinionLocationSelected", () => {
        it("getNbMinionLocationSelected compte tous les emplacements sélectionnés (occupés ou non)", () => {
            const fd = {minionUp: true, minionDown: true, minionLeft: false, minionRight: true};
            expect(Minion.getNbMinionLocationSelected(fd)).toBe(3);
        });

        it("getNbValideMinionLocationSelected exclut les emplacements occupés (Geometry.locationIsOccupied)", () => {
            Geometry.locationIsOccupied.mockImplementation(loc => loc === "up");
            const fd = {minionUp: true, minionDown: true, minionLeft: true, minionRight: false};

            const result = Minion.getNbValideMinionLocationSelected(fd);

            expect(result).toBe(2); // up exclu (occupé) ; down + left valides
            expect(Geometry.locationIsOccupied).toHaveBeenCalledWith("up");
        });
    });

    describe("deepCopy", () => {
        it("primitive/null renvoyés tels quels", () => {
            expect(ObjectUtils.deepCopy(null)).toBeNull();
            expect(ObjectUtils.deepCopy(42)).toBe(42);
            expect(ObjectUtils.deepCopy("abc")).toBe("abc");
        });

        it("copie un tableau en profondeur : mutation de la copie n'affecte pas l'original", () => {
            const original = [{a: 1}, {a: 2}];
            const copy = ObjectUtils.deepCopy(original);

            copy[0].a = 999;

            expect(original[0].a).toBe(1);
            expect(copy).toEqual([{a: 999}, {a: 2}]);
        });

        it("copie un objet en profondeur : mutation de la copie n'affecte pas l'original", () => {
            const original = {nested: {value: 1}};
            const copy = ObjectUtils.deepCopy(original);

            copy.nested.value = 999;

            expect(original.nested.value).toBe(1);
        });
    });

    describe("translateMessages", () => {
        it("liste vide/undefined : renvoie []", () => {
            expect(CardEffect.translateMessages(undefined)).toEqual([]);
            expect(CardEffect.translateMessages([])).toEqual([]);
        });

        it("message avec arg JSON : appelle game.i18n.format avec l'objet parsé", () => {
            const messages = [{key: "FQCARDENGINE.SomeKey", arg: JSON.stringify({value: 5})}];

            CardEffect.translateMessages(messages);

            expect(game.i18n.format).toHaveBeenCalledWith("FQCARDENGINE.SomeKey", {value: 5});
        });

        it("message sans arg : appelle game.i18n.format avec un objet vide", () => {
            const messages = [{key: "FQCARDENGINE.NoArg"}];

            CardEffect.translateMessages(messages);

            expect(game.i18n.format).toHaveBeenCalledWith("FQCARDENGINE.NoArg", {});
        });
    });

    describe("rewriteCardContent", () => {
        it("fusionne newValue dans chaque choix (stringifié) et met à jour la carte", () => {
            const card = {update: vi.fn()};
            const cardContents = [{a: 1}];

            CardEffect.rewriteCardContent(card, cardContents, {b: 2});

            expect(card.update).toHaveBeenCalledWith({
                "system.fq.choices": [{a: "1", b: "2"}]
            });
        });
    });

    describe("getRandomFileFromFolder", () => {
        // foundry.applications.apps n'existe pas dans tests/setup.js : posé
        // localement et nettoyé en afterEach (patron T-04-05).
        beforeEach(() => {
            globalThis.foundry.applications.apps = {
                FilePicker: {implementation: {browse: vi.fn()}}
            };
        });

        afterEach(() => {
            delete globalThis.foundry.applications.apps;
        });

        it("renvoie un fichier de la liste retournée par browse", async () => {
            foundry.applications.apps.FilePicker.implementation.browse.mockResolvedValue({files: ["a.png", "b.png"]});

            const result = await ObjectUtils.getRandomFileFromFolder("modules/fq/images");

            expect(["a.png", "b.png"]).toContain(result);
        });

        it("liste vide : renvoie null", async () => {
            foundry.applications.apps.FilePicker.implementation.browse.mockResolvedValue({files: []});

            const result = await ObjectUtils.getRandomFileFromFolder("modules/fq/images");

            expect(result).toBeNull();
        });

        it("browse qui rejette : logue l'erreur et renvoie null", async () => {
            const spy = vi.spyOn(console, "error").mockImplementation(() => {
            });
            foundry.applications.apps.FilePicker.implementation.browse.mockRejectedValue(new Error("boom"));

            const result = await ObjectUtils.getRandomFileFromFolder("modules/fq/images");

            expect(result).toBeNull();
            expect(spy).toHaveBeenCalled();

            spy.mockRestore();
        });
    });
});
