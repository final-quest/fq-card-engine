import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandBars from "../../src/domain/interface/window/hand-bars.js";
import HandBoard from "../../src/domain/interface/window/hand-board.js";
import HandLayout from "../../src/domain/interface/window/hand-layout.js";
import ActorContext from "../../src/domain/actor-context.js";

/**
 * Couvre le clamp d'une seule barre pour un joueur non-MJ dans
 * `updateHandCount` (D1-05) : un joueur n'a jamais plus d'une barre, quelle
 * que soit la valeur demandée, alors que le MJ conserve le multi-barres
 * (plafonné à `handMax`).
 */

// `HandBoard` construit du jQuery réel dans son constructeur (absent des mocks
// de tests/setup.js) : on le remplace par une fabrique renvoyant un objet
// simple portant une méthode `remove`, pour que `updateHandCount` puisse en
// créer sans jamais toucher au DOM. Le vrai constructeur s'inscrit lui-même
// dans `handBarList` (source d'enregistrement unique) : le mock reproduit
// ce comportement, sans quoi un défaut qui compterait les barres deux fois
// resterait invisible à la suite de tests.
//
// `actorFlag` est un statique de la vraie classe, que `setHandActors` lit pour
// retenir l'acteur d'une barre pas encore née : le mock le porte tel quel.
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({
    default: Object.assign(vi.fn(function () {
        const instance = {remove: vi.fn()};
        globalThis.FqCardEngineModule.handBarList.push(instance);
        return instance;
    }), {actorFlag: id => "ActorID-" + id})
}));

const MODULE_NAME = "fq-card-engine";

let previousModule;

beforeEach(() => {
    previousModule = globalThis.FqCardEngineModule;
    globalThis.FqCardEngineModule = {
        moduleName: MODULE_NAME,
        handBarList: [{id: 0, playerBarCount: 0, updatePlayerBarCount: vi.fn()}],
        restore: vi.fn(),
        sortHandBars: vi.fn(),
        handMax: 10
    };

    game.user = {isGM: true};

    // Le mock de HandBoard est partagé au niveau module (vi.mock hissé) : sans
    // ce clear, le compteur d'appels d'un test précédent fausserait les
    // assertions `toHaveBeenCalledTimes` du bloc `updateHandCount`.
    HandBoard.mockClear();
});

afterEach(() => {
    globalThis.FqCardEngineModule = previousModule;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe("updateHandCount", () => {
    it("après un retrait, les barres restées sans acteur se restaurent : elles recueillent les personnages libérés", () => {
        const settled = {id: 0, currentActor: {id: "a"}, restore: vi.fn(), remove: vi.fn()};
        const empty = {id: 1, restore: vi.fn(), remove: vi.fn()};
        const gone = {id: 2, currentActor: {id: "b"}, restore: vi.fn(), remove: vi.fn()};
        FqCardEngineModule.handBarList = [settled, empty, gone];

        HandBars.updateHandCount(2);

        expect(gone.remove).toHaveBeenCalledTimes(1);
        expect(empty.restore).toHaveBeenCalledTimes(1);
        expect(settled.restore).not.toHaveBeenCalled();
        expect(gone.restore).not.toHaveBeenCalled();
    });

    it("crée le nombre de barres demandé pour le MJ (multi-barres conservé)", () => {
        game.user.isGM = true;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(3);

        expect(HandBoard).toHaveBeenCalledTimes(3);
        expect(FqCardEngineModule.handBarList.length).toBe(3);
    });

    // Les mains appartiennent aux personnages : un joueur qui en mène plusieurs a
    // autant de barres que de personnages, et non plus une seule.
    it("crée autant de barres pour un joueur que pour le MJ", () => {
        game.user.isGM = false;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(3);

        expect(HandBoard).toHaveBeenCalledTimes(3);
        expect(FqCardEngineModule.handBarList.length).toBe(3);
    });

    it("complète les barres d'un joueur qui en a déjà une", () => {
        game.user.isGM = false;
        FqCardEngineModule.handBarList = [{id: 0, remove: vi.fn()}];

        HandBars.updateHandCount(3);

        expect(HandBoard).toHaveBeenCalledTimes(2);
        expect(FqCardEngineModule.handBarList.length).toBe(3);
    });

    it("plafonne le nombre de barres du MJ à handMax", () => {
        game.user.isGM = true;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(15);

        expect(FqCardEngineModule.handBarList.length).toBe(FqCardEngineModule.handMax);
    });

    it("n'enregistre chaque barre créée qu'une seule fois", () => {
        game.user.isGM = true;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(1);

        expect(FqCardEngineModule.handBarList.length).toBe(1);
        expect(FqCardEngineModule.handBarList[0]).toBe(HandBoard.mock.results[0].value);
    });

    it("un second appel avec la même valeur ne retire ni n'ajoute aucune barre", () => {
        game.user.isGM = true;
        FqCardEngineModule.handBarList = [];

        HandBars.updateHandCount(2);
        const barres = [...FqCardEngineModule.handBarList];

        HandBars.updateHandCount(2);

        expect(FqCardEngineModule.handBarList.length).toBe(2);
        for (const barre of barres) {
            expect(barre.remove).not.toHaveBeenCalled();
        }
    });
});

/**
 * Couvre `ensurePlayableBars` / `refreshPlayableBars` : un joueur a une barre
 * par personnage qu'il possède, créée d'office, et garde + et − pour en
 * afficher une de plus ou de moins — sous « Limitation des droits du joueur »
 * comme sans.
 */
describe("ensurePlayableBars — une barre par personnage du joueur", () => {
    let previousLimit;

    /**
     * Pose le joueur, ses personnages jouables et ses barres déjà définies.
     *
     * @param {object} state
     * @param {number} state.playable         - Le nombre de personnages jouables.
     * @param {number} state.bars             - Le nombre de barres définies.
     * @param {boolean} [state.isGM]          - L'utilisateur est-il MJ ?
     * @param {boolean} [state.limited]       - La limitation des droits est-elle active ?
     *
     * @returns {void}
     */
    function given({playable, bars, isGM = false, limited = false}) {
        game.user = {isGM};
        CONFIG.FqCardEngine.options.playerLimitCardsRight = limited;
        vi.spyOn(ActorContext, "playableActors")
            .mockReturnValue(Array.from({length: playable}, (_, i) => ({id: "hero" + i})));
        FqCardEngineModule.handBarList = Array.from({length: bars}, (_, id) => ({id, restore: vi.fn()}));
        game.settings.set = vi.fn();
        game.settings.get = vi.fn(() => 0);
    }

    beforeEach(() => {
        previousLimit = CONFIG.FqCardEngine.options.playerLimitCardsRight;
    });

    afterEach(() => {
        CONFIG.FqCardEngine.options.playerLimitCardsRight = previousLimit;
    });

    it("crée les barres qui manquent au joueur", () => {
        given({playable: 3, bars: 1});

        expect(HandBars.ensurePlayableBars()).toBe(2);
        expect(game.settings.set).toHaveBeenCalledWith(MODULE_NAME, "HandCount", 3);
    });

    it("ne touche à rien quand le joueur a déjà son compte", () => {
        given({playable: 2, bars: 2});

        expect(HandBars.ensurePlayableBars()).toBe(0);
        expect(game.settings.set).not.toHaveBeenCalled();
    });

    it("laisse au joueur ses barres en plus, droits limités ou non : c'est son choix", () => {
        given({playable: 1, bars: 3});
        expect(HandBars.ensurePlayableBars()).toBe(0);

        given({playable: 1, bars: 3, limited: true});
        expect(HandBars.ensurePlayableBars()).toBe(0);

        given({playable: 0, bars: 2, limited: true});
        expect(HandBars.ensurePlayableBars()).toBe(0);
        expect(game.settings.set).not.toHaveBeenCalled();
    });

    it("sous limitation des droits : crée quand même les barres qui manquent", () => {
        given({playable: 3, bars: 1, limited: true});

        expect(HandBars.ensurePlayableBars()).toBe(2);
        expect(game.settings.set).toHaveBeenCalledWith(MODULE_NAME, "HandCount", 3);
    });

    it("plafonne à handMax", () => {
        given({playable: 14, bars: 1});

        HandBars.ensurePlayableBars();

        expect(game.settings.set).toHaveBeenCalledWith(MODULE_NAME, "HandCount", 10);
    });

    it("ne fait rien pour le MJ, qui possède tous les personnages du monde", () => {
        given({playable: 6, bars: 1, isGM: true});

        expect(HandBars.ensurePlayableBars()).toBe(0);
        expect(game.settings.set).not.toHaveBeenCalled();
    });

    it("crée une barre pour le héros du groupe quand la seule barre tient un personnage CHOISI hors du groupe", () => {
        given({playable: 0, bars: 0});
        const old = {id: "ancien"};
        const hero = {id: "nouveau"};
        vi.spyOn(ActorContext, "adoptableActors").mockReturnValue([hero]);
        vi.spyOn(ActorContext, "isPlayable").mockImplementation(actor => actor === old || actor === hero);
        FqCardEngineModule.handBarList = [{id: 0, currentActor: old}];

        expect(HandBars.ensurePlayableBars()).toBe(1);
        expect(game.settings.set).toHaveBeenCalledWith(MODULE_NAME, "HandCount", 2);
    });

    it("ne crée rien quand une barre vide peut recueillir le héros resté sans barre", () => {
        given({playable: 0, bars: 0});
        const old = {id: "ancien"};
        const hero = {id: "nouveau"};
        vi.spyOn(ActorContext, "adoptableActors").mockReturnValue([hero]);
        vi.spyOn(ActorContext, "isPlayable").mockImplementation(actor => actor === old || actor === hero);
        FqCardEngineModule.handBarList = [{id: 0, currentActor: old}, {id: 1}];

        expect(HandBars.ensurePlayableBars()).toBe(0);
        expect(game.settings.set).not.toHaveBeenCalled();
    });

    it("compte ce qu'une barre a mémorisé tant qu'elle n'a pas restauré son acteur", () => {
        given({playable: 0, bars: 0});
        const hero = {id: "nouveau", isOwner: true};
        vi.stubGlobal("fromUuidSync", uuid => (uuid === "Actor.nouveau" ? hero : undefined));
        vi.spyOn(ActorContext, "adoptableActors").mockReturnValue([hero]);
        vi.spyOn(ActorContext, "isPlayable").mockImplementation(actor => actor === hero);
        FqCardEngineModule.handBarList = [{id: 0, getStoredActorID: () => "nouveau"}];

        expect(HandBars.ensurePlayableBars()).toBe(0);
    });

    it("refreshPlayableBars : une barre qui n'avait fait qu'adopter son héros se restaure, le groupe ayant pu changer", () => {
        given({playable: 2, bars: 0});
        const hero = {id: "ancien"};
        vi.spyOn(ActorContext, "isPlayable").mockReturnValue(true);
        const adopted = {id: 0, currentActor: hero, _adopted: true, restore: vi.fn()};
        const chosen = {id: 1, currentActor: hero, _adopted: false, restore: vi.fn()};
        FqCardEngineModule.handBarList = [adopted, chosen];
        FqCardEngineModule.ensurePlayableBars = vi.fn();

        HandBars.refreshPlayableBars();

        expect(adopted.restore).toHaveBeenCalledTimes(1);
        expect(chosen.restore).not.toHaveBeenCalled();
    });

    it("refreshPlayableBars : restaure les barres sans personnage jouable, puis refait le compte", () => {
        given({playable: 2, bars: 0});
        const kept = {id: "garde"};
        const lost = {id: "perdu"};
        vi.spyOn(ActorContext, "isPlayable").mockImplementation(actor => actor === kept);
        const empty = {id: 0, restore: vi.fn()};
        const orphan = {id: 1, currentActor: lost, restore: vi.fn()};
        const settled = {id: 2, currentActor: kept, restore: vi.fn()};
        FqCardEngineModule.handBarList = [empty, orphan, settled];
        FqCardEngineModule.ensurePlayableBars = vi.fn();

        HandBars.refreshPlayableBars();

        expect(empty.restore).toHaveBeenCalledTimes(1);
        expect(orphan.restore).toHaveBeenCalledTimes(1);
        expect(settled.restore).not.toHaveBeenCalled();
        expect(FqCardEngineModule.ensurePlayableBars).toHaveBeenCalledTimes(1);
    });

    it("sous limitation des droits : + et − restent au joueur", () => {
        given({playable: 1, bars: 2, limited: true});
        FqCardEngineModule.visibleHandCount = vi.fn(() => 2);
        FqCardEngineModule.setVisibleHandCount = vi.fn();

        HandBars.showMoreHandBars();
        HandBars.showFewerHandBars();

        expect(game.settings.set).toHaveBeenCalledWith(MODULE_NAME, "HandCount", 3);
        expect(FqCardEngineModule.setVisibleHandCount).toHaveBeenCalledWith(1);
    });

    it("droits libres : + définit une barre de plus, − en masque une", () => {
        given({playable: 1, bars: 2});
        FqCardEngineModule.visibleHandCount = vi.fn(() => 2);
        FqCardEngineModule.setVisibleHandCount = vi.fn();

        HandBars.showMoreHandBars();
        HandBars.showFewerHandBars();

        expect(game.settings.set).toHaveBeenCalledWith(MODULE_NAME, "HandCount", 3);
        expect(FqCardEngineModule.setVisibleHandCount).toHaveBeenCalledWith(1);
    });
});

/**
 * Couvre `setHandActors` : une barre par acteur pour l'utilisateur courant,
 * l'acteur de chacune retenu AVANT que le réglage ne crée les barres — l'entrée
 * des modules qui composent un groupe (FQ Arcades), qui n'ont à connaître ni le
 * drapeau d'une barre ni le réglage du nombre de barres.
 */
describe("setHandActors — une barre par acteur", () => {
    /** Ce qui s'écrit chez l'utilisateur, dans l'ordre : drapeaux et réglage. */
    let written;

    const hero = (id) => ({id, name: id});
    const bar = (id) => ({id, setActorOption: vi.fn()});

    beforeEach(() => {
        written = [];
        game.user = {
            isGM: true,
            setFlag: vi.fn(async (scope, key, value) => {
                written.push(["flag", scope, key, value]);
            })
        };
        game.settings.set = vi.fn(async (scope, key, value) => {
            written.push(["setting", scope, key, value]);
        });
        FqCardEngineModule.handBarList = [bar(0), bar(1), bar(2)];
    });

    it("retient l'acteur de chaque barre avant de fixer le nombre de barres", async () => {
        await HandBars.setHandActors([hero("a"), hero("b")]);

        expect(written).toEqual([
            ["flag", MODULE_NAME, "ActorID-0", "a"],
            ["flag", MODULE_NAME, "ActorID-1", "b"],
            ["setting", MODULE_NAME, "HandCount", 2]
        ]);
    });

    it("désigne son acteur à chaque barre déjà là, dans l'ordre donné", async () => {
        const [a, b] = [hero("a"), hero("b")];
        const bars = FqCardEngineModule.handBarList;

        const report = await HandBars.setHandActors([a, b]);

        expect(bars[0].setActorOption).toHaveBeenCalledWith(a);
        expect(bars[1].setActorOption).toHaveBeenCalledWith(b);
        expect(bars[2].setActorOption).not.toHaveBeenCalled();
        expect(report).toEqual({bars: 2, dropped: 0});
    });

    it("retrouve une barre à son indice, pas à son rang dans la liste", async () => {
        const [first, second] = [bar(0), bar(1)];
        FqCardEngineModule.handBarList = [second, first];
        const a = hero("a");

        await HandBars.setHandActors([a]);

        expect(first.setActorOption).toHaveBeenCalledWith(a);
        expect(second.setActorOption).not.toHaveBeenCalled();
    });

    it("accepte des ids comme des acteurs, et écarte ce qui n'en est pas", async () => {
        const a = hero("a");
        vi.stubGlobal("fromUuidSync", vi.fn((uuid) => (uuid === "Actor.a" ? a : undefined)));

        const report = await HandBars.setHandActors(["a", "inconnu", null, {}]);

        expect(written.at(-1)).toEqual(["setting", MODULE_NAME, "HandCount", 1]);
        expect(FqCardEngineModule.handBarList[0].setActorOption).toHaveBeenCalledWith(a);
        expect(report).toEqual({bars: 1, dropped: 0});
    });

    it("plafonne à handMax, et dit combien d'acteurs restent sans barre", async () => {
        FqCardEngineModule.handMax = 2;

        const report = await HandBars.setHandActors([hero("a"), hero("b"), hero("c")]);

        expect(written.at(-1)).toEqual(["setting", MODULE_NAME, "HandCount", 2]);
        expect(game.user.setFlag).toHaveBeenCalledTimes(2);
        expect(report).toEqual({bars: 2, dropped: 1});
    });

    it("tient une liste vide pour une demande : plus aucune barre", async () => {
        const report = await HandBars.setHandActors([]);

        expect(written).toEqual([["setting", MODULE_NAME, "HandCount", 0]]);
        expect(report).toEqual({bars: 0, dropped: 0});
    });

    it("remise à zéro : les barres au-delà du groupe oublient le héros qu'elles retenaient", async () => {
        const stored = {"ActorID-0": "old-a", "ActorID-2": "old-c", "ActorID-3": "old-d"};
        game.user.getFlag = vi.fn((scope, key) => stored[key]);
        game.user.unsetFlag = vi.fn(async (scope, key) => {
            written.push(["unset", scope, key]);
        });

        await HandBars.setHandActors([hero("a"), hero("b")]);

        expect(written).toEqual([
            ["flag", MODULE_NAME, "ActorID-0", "a"],
            ["flag", MODULE_NAME, "ActorID-1", "b"],
            ["unset", MODULE_NAME, "ActorID-2"],
            ["unset", MODULE_NAME, "ActorID-3"],
            ["setting", MODULE_NAME, "HandCount", 2]
        ]);
    });

    it("n'affiche que les barres demandées, APRÈS le nombre de barres qui remet l'affichage à toutes", async () => {
        await HandBars.setHandActors([hero("a"), hero("b"), hero("c")], {visible: 1});

        expect(written.slice(-2)).toEqual([
            ["setting", MODULE_NAME, "HandCount", 3],
            ["setting", MODULE_NAME, "HandVisibleCount", 1]
        ]);
    });

    it("un affichage borné qui couvre toutes les barres, ou absent, n'écrit rien de plus", async () => {
        await HandBars.setHandActors([hero("a")], {visible: 1});
        await HandBars.setHandActors([hero("a"), hero("b")], {visible: 0});
        await HandBars.setHandActors([hero("a"), hero("b")]);

        expect(written.filter(entry => entry[2] === "HandVisibleCount")).toEqual([]);
    });

    it("ne compte pas une barre qui n'est pas encore née : elle se restaurera de son drapeau", async () => {
        FqCardEngineModule.handBarList = [bar(0)];

        const report = await HandBars.setHandActors([hero("a"), hero("b")]);

        expect(game.user.setFlag).toHaveBeenCalledWith(MODULE_NAME, "ActorID-1", "b");
        expect(report).toEqual({bars: 1, dropped: 0});
    });
});

/**
 * Couvre l'ordre des barres à l'écran : en combat, l'acteur dont c'est le tour
 * descend tout en bas de la pile et les autres combattants s'empilent au-dessus
 * de lui dans l'ordre du tour ; hors combat, les barres gardent l'ordre de leurs
 * indices.
 */
describe("ensureCombatBars — une barre par combattant que l'utilisateur peut jouer", () => {
    /** Ce qui s'écrit chez l'utilisateur, dans l'ordre : drapeaux et réglage. */
    let written;
    /** Les acteurs que l'utilisateur peut jouer. */
    let playable;

    const hero = (id) => ({id, name: id});
    const bar = (id, actor) => ({id, currentActor: actor, setActorOption: vi.fn()});
    const fight = (...actors) => ({started: true, combatants: actors.map(actor => ({actor}))});

    beforeEach(() => {
        written = [];
        playable = new Set();
        game.user = {
            isGM: true,
            setFlag: vi.fn(async (scope, key, value) => {
                written.push(["flag", scope, key, value]);
            })
        };
        game.settings.set = vi.fn(async (scope, key, value) => {
            written.push(["setting", scope, key, value]);
        });
        vi.spyOn(ActorContext, "isPlayable").mockImplementation(actor => !!actor && playable.has(actor.id));
    });

    it("ne touche à rien quand chaque combattant jouable a déjà sa barre", async () => {
        const [monk, mage] = [hero("monk"), hero("mage")];
        playable = new Set(["monk", "mage"]);
        FqCardEngineModule.handBarList = [bar(0, mage), bar(1, monk)];

        expect(await HandBars.ensureCombatBars(fight(mage, monk))).toBe(0);
        expect(written).toEqual([]);
    });

    it("donne une barre vide au combattant qui n'en a pas", async () => {
        const [monk, mage] = [hero("monk"), hero("mage")];
        playable = new Set(["monk", "mage"]);
        const bars = [bar(0, mage), bar(1)];
        FqCardEngineModule.handBarList = bars;

        expect(await HandBars.ensureCombatBars(fight(mage, monk))).toBe(1);
        expect(written).toEqual([["flag", MODULE_NAME, "ActorID-1", "monk"]]);
        expect(bars[1].setActorOption).toHaveBeenCalledWith(monk);
        expect(bars[0].setActorOption).not.toHaveBeenCalled();
    });

    it("reprend la barre d'un personnage qui ne combat pas, après les barres vides", async () => {
        const [old, monk, mage] = [hero("old"), hero("monk"), hero("mage")];
        playable = new Set(["old", "monk", "mage"]);
        const bars = [bar(0, old), bar(1)];
        FqCardEngineModule.handBarList = bars;

        expect(await HandBars.ensureCombatBars(fight(mage, monk))).toBe(2);
        expect(bars[1].setActorOption).toHaveBeenCalledWith(mage);
        expect(bars[0].setActorOption).toHaveBeenCalledWith(monk);
        expect(game.settings.set).not.toHaveBeenCalled();
    });

    it("fait naître une barre faute de barre libre, son acteur retenu avant", async () => {
        const [monk, mage] = [hero("monk"), hero("mage")];
        playable = new Set(["monk", "mage"]);
        FqCardEngineModule.handBarList = [bar(0, mage)];

        expect(await HandBars.ensureCombatBars(fight(mage, monk))).toBe(1);
        expect(written).toEqual([
            ["flag", MODULE_NAME, "ActorID-1", "monk"],
            ["setting", MODULE_NAME, "HandCount", 2]
        ]);
    });

    it("laisse de côté les combattants que l'utilisateur ne peut pas jouer", async () => {
        const [monk, sprite] = [hero("monk"), hero("sprite")];
        playable = new Set(["monk"]);
        FqCardEngineModule.handBarList = [bar(0, monk)];

        expect(await HandBars.ensureCombatBars(fight(sprite, monk))).toBe(0);
        expect(written).toEqual([]);
    });

    it("ne reprend pas la barre d'un combattant, même tenu deux fois", async () => {
        const [monk, mage] = [hero("monk"), hero("mage")];
        playable = new Set(["monk", "mage"]);
        const bars = [bar(0, monk), bar(1, monk)];
        FqCardEngineModule.handBarList = bars;

        expect(await HandBars.ensureCombatBars(fight(mage, monk))).toBe(1);
        expect(bars[0].setActorOption).not.toHaveBeenCalled();
        expect(bars[1].setActorOption).not.toHaveBeenCalled();
        expect(written.at(-1)).toEqual(["setting", MODULE_NAME, "HandCount", 3]);
    });

    it("lit ce qu'une barre en train de naître a mémorisé", async () => {
        const monk = hero("monk");
        playable = new Set(["monk"]);
        vi.stubGlobal("fromUuidSync", vi.fn((uuid) => (uuid === "Actor.monk" ? monk : undefined)));
        FqCardEngineModule.handBarList = [{id: 0, getStoredActorID: () => "monk", setActorOption: vi.fn()}];

        expect(await HandBars.ensureCombatBars(fight(monk))).toBe(0);
    });

    it("plafonne à handMax", async () => {
        const [a, b, c] = [hero("a"), hero("b"), hero("c")];
        playable = new Set(["a", "b", "c"]);
        FqCardEngineModule.handMax = 2;
        FqCardEngineModule.handBarList = [bar(0, a)];

        expect(await HandBars.ensureCombatBars(fight(a, b, c))).toBe(1);
        expect(written.at(-1)).toEqual(["setting", MODULE_NAME, "HandCount", 2]);
    });

    it("ne fait rien tant que le combat n'a pas démarré", async () => {
        const monk = hero("monk");
        playable = new Set(["monk"]);
        FqCardEngineModule.handBarList = [bar(0)];

        expect(await HandBars.ensureCombatBars({started: false, combatants: [{actor: monk}]})).toBe(0);
        expect(await HandBars.ensureCombatBars(null)).toBe(0);
        expect(written).toEqual([]);
    });
});

describe("provideCombatBars — une fois par combat", () => {
    let previousCombat;

    beforeEach(() => {
        previousCombat = game.combat;
        FqCardEngineModule.ensureCombatBars = vi.fn(async () => 1);
    });

    afterEach(() => {
        game.combat = previousCombat;
    });

    it("pourvoit le combat affiché dès qu'il a démarré, et une seule fois", async () => {
        const combat = {started: false};
        game.combat = combat;

        expect(await HandBars.provideCombatBars(combat)).toBe(0);
        combat.started = true;
        expect(await HandBars.provideCombatBars(combat)).toBe(1);
        expect(await HandBars.provideCombatBars(combat)).toBe(0);
        expect(FqCardEngineModule.ensureCombatBars).toHaveBeenCalledTimes(1);
    });

    it("ignore un combat qui n'est pas celui que l'utilisateur regarde", async () => {
        game.combat = {started: true};

        expect(await HandBars.provideCombatBars({started: true})).toBe(0);
        expect(FqCardEngineModule.ensureCombatBars).not.toHaveBeenCalled();
    });

    it("à défaut de combat donné, prend celui que l'utilisateur regarde", async () => {
        game.combat = {started: true};

        expect(await HandBars.provideCombatBars()).toBe(1);
        expect(FqCardEngineModule.ensureCombatBars).toHaveBeenCalledWith(game.combat);
    });
});

describe("handBarRank / sortHandBars — l'ordre des barres suit le combat", () => {

    /** Une barre de main minimale : un indice, un acteur, un élément de DOM. */
    function makeBar(id, actorId) {
        const element = document.createElement("div");
        element.className = "fq-hand";
        element.dataset.bar = String(id);
        return {id, currentActor: actorId ? {id: actorId} : undefined, html: [element]};
    }

    /** Installe un combat dont les tours portent les acteurs donnés. */
    function givenCombat(actorIds, turn) {
        game.combat = {
            turn,
            turns: actorIds.map(id => ({actor: {id}}))
        };
    }

    /** Monte les barres dans le conteneur du plateau, dans l'ordre donné. */
    function mountBars(bars) {
        const container = document.createElement("div");
        container.id = "fq-card-engine-hands-container";
        document.body.appendChild(container);
        bars.forEach(bar => container.appendChild(bar.html[0]));
        FqCardEngineModule.handBarList = bars;
        FqCardEngineModule.handBarRank = HandBars.handBarRank;
        FqCardEngineModule.handBarPriority = HandBars.handBarPriority;
        FqCardEngineModule.visibleHandCount = HandBars.visibleHandCount;
        FqCardEngineModule.applyHandVisibility = HandBars.applyHandVisibility;
        return container;
    }

    beforeEach(() => {
        document.body.innerHTML = "";
        game.combat = null;
    });

    it("hors combat : toutes les barres au même palier, dans l'ordre de leurs indices", () => {
        expect(HandBars.handBarRank(makeBar(2, "a"))).toEqual({tier: 0, order: 2});
        expect(HandBars.handBarRank(makeBar(0, "b"))).toEqual({tier: 0, order: 0});
    });

    it("en combat : l'acteur du tour reçoit le dernier rang, celui qui suit juste au-dessus", () => {
        givenCombat(["a", "b", "c", "d"], 1);

        // Le tour est à « b » : il ferme la pile, « c » (le suivant) vient juste
        // au-dessus, puis « d », puis « a » tout en haut.
        expect(HandBars.handBarRank(makeBar(0, "b"))).toEqual({tier: 1, order: 3});
        expect(HandBars.handBarRank(makeBar(1, "c"))).toEqual({tier: 1, order: 2});
        expect(HandBars.handBarRank(makeBar(2, "d"))).toEqual({tier: 1, order: 1});
        expect(HandBars.handBarRank(makeBar(3, "a"))).toEqual({tier: 1, order: 0});
    });

    it("un acteur qui ne combat pas, ou une barre sans acteur, reste au-dessus des combattants", () => {
        givenCombat(["a", "b"], 0);

        expect(HandBars.handBarRank(makeBar(0, "hors-combat"))).toEqual({tier: 0, order: 0});
        expect(HandBars.handBarRank(makeBar(1, undefined))).toEqual({tier: 0, order: 1});
    });

    it("un combat qui n'a pas commencé n'a pas de tour : l'ordre naturel vaut pour tous", () => {
        givenCombat(["a", "b"], null);

        expect(HandBars.handBarRank(makeBar(0, "a"))).toEqual({tier: 0, order: 0});
    });

    it("déplace la barre de l'acteur dont c'est le tour en bas de la pile", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mountBars(bars);
        givenCombat(["a", "b", "c"], 0);

        HandBars.sortHandBars();

        // Le tour est à « a » : il ferme la pile, et « b » (le suivant) passe
        // juste au-dessus de lui.
        expect(Array.from(container.children).map(el => el.dataset.bar)).toEqual(["2", "1", "0"]);
    });

    it("ne détache aucune barre quand l'ordre affiché est déjà le bon", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b")];
        const container = mountBars(bars);
        givenCombat(["a", "b"], 1);
        const appendChild = vi.spyOn(container, "appendChild");

        // Le tour est à « b », dont la barre ferme déjà la pile : rien à faire.
        HandBars.sortHandBars();

        expect(appendChild).not.toHaveBeenCalled();
        expect(Array.from(container.children).map(el => el.dataset.bar)).toEqual(["0", "1"]);
    });

    it("ne touche à rien quand une seule barre est affichée", () => {
        const bars = [makeBar(0, "a")];
        const container = mountBars(bars);
        givenCombat(["a"], 0);
        const appendChild = vi.spyOn(container, "appendChild");

        HandBars.sortHandBars();

        expect(appendChild).not.toHaveBeenCalled();
    });
});

/**
 * Couvre l'affichage partiel des barres : + et − ne détruisent plus de main, ils
 * en montrent ou en masquent, et la ou les barres affichées suivent le tour de
 * combat — avec une seule barre visible, c'est celle de l'acteur qui joue.
 */
describe("applyHandVisibility — les barres affichées suivent le tour", () => {

    /** Une barre de main minimale, avec son élément de DOM. */
    function makeBar(id, actorId) {
        const element = document.createElement("div");
        element.className = "fq-hand";
        element.dataset.bar = String(id);
        return {
            id,
            currentActor: actorId ? {id: actorId} : undefined,
            html: [element],
            refitCardDescriptions: vi.fn(),
        };
    }

    /** Installe un combat dont les tours portent les acteurs donnés. */
    function givenCombat(actorIds, turn) {
        game.combat = {turn, turns: actorIds.map(id => ({actor: {id}}))};
    }

    /** Monte les barres et règle le nombre de barres affichées. */
    function mount(bars, visibleCount) {
        const container = document.createElement("div");
        container.id = "fq-card-engine-hands-container";
        document.body.appendChild(container);
        bars.forEach(bar => container.appendChild(bar.html[0]));
        FqCardEngineModule.handBarList = bars;
        FqCardEngineModule.handBarRank = HandBars.handBarRank;
        FqCardEngineModule.handBarPriority = HandBars.handBarPriority;
        FqCardEngineModule.visibleHandCount = HandBars.visibleHandCount;
        FqCardEngineModule.applyHandVisibility = HandBars.applyHandVisibility;
        game.settings.get = vi.fn((module, key) =>
            key === "HandVisibleCount" ? visibleCount : undefined);
        return container;
    }

    /** Les indices des barres visibles, dans l'ordre du DOM. */
    function shown(container) {
        return Array.from(container.children)
            .filter(el => !el.classList.contains("fq-hand--off"))
            .map(el => el.dataset.bar);
    }

    beforeEach(() => {
        document.body.innerHTML = "";
        game.combat = null;
    });

    it("une seule barre affichée : c'est celle de l'acteur dont c'est le tour", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 1);
        givenCombat(["a", "b", "c"], 1);

        HandBars.applyHandVisibility();

        expect(shown(container)).toEqual(["1"]);
    });

    it("au tour suivant, c'est l'autre main qui s'affiche", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 1);
        givenCombat(["a", "b", "c"], 1);
        HandBars.applyHandVisibility();

        game.combat.turn = 2;
        HandBars.applyHandVisibility();

        expect(shown(container)).toEqual(["2"]);
    });

    it("deux barres affichées : l'acteur du tour et celui qui joue ensuite", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 2);
        givenCombat(["a", "b", "c"], 2);

        HandBars.applyHandVisibility();

        // Le tour est à « c » ; « a » joue juste après lui, « b » attend.
        expect(shown(container)).toEqual(["0", "2"]);
    });

    it("la barre masquée garde son acteur et son contenu : rien n'est détruit", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b")];
        mount(bars, 1);
        givenCombat(["a", "b"], 0);

        HandBars.applyHandVisibility();

        expect(bars[1].currentActor).toEqual({id: "b"});
        expect(bars[1].html[0].isConnected).toBe(true);
    });

    it("une barre qui reparaît réajuste les descriptions de ses cartes", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b")];
        mount(bars, 1);
        givenCombat(["a", "b"], 0);
        HandBars.applyHandVisibility();
        expect(bars[1].refitCardDescriptions).not.toHaveBeenCalled();

        game.combat.turn = 1;
        HandBars.applyHandVisibility();

        expect(bars[1].refitCardDescriptions).toHaveBeenCalledTimes(1);
    });

    it("hors combat : les premières barres pourvues d'un acteur passent devant", () => {
        const bars = [makeBar(0, undefined), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 2);

        HandBars.applyHandVisibility();

        expect(shown(container)).toEqual(["1", "2"]);
    });

    it("0 ou aucune valeur : toutes les barres sont affichées", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        const container = mount(bars, 0);
        givenCombat(["a", "b", "c"], 1);

        HandBars.applyHandVisibility();

        expect(shown(container)).toEqual(["0", "1", "2"]);
    });
});

describe("sortHandBars — disposition « main principale » : la dernière barre de la pile passe devant", () => {

    /** Une barre de main minimale, avec son élément de DOM. */
    function makeBar(id, actorId) {
        const element = document.createElement("div");
        element.className = "fq-hand";
        element.dataset.bar = String(id);
        return {id, currentActor: {id: actorId}, html: [element], refitCardDescriptions: vi.fn()};
    }

    /** Monte les barres et règle la disposition du joueur. */
    function mount(bars, layout) {
        const container = document.createElement("div");
        container.id = "fq-card-engine-hands-container";
        document.body.appendChild(container);
        bars.forEach(bar => container.appendChild(bar.html[0]));
        FqCardEngineModule.handBarList = bars;
        FqCardEngineModule.handBarRank = HandBars.handBarRank;
        FqCardEngineModule.handBarPriority = HandBars.handBarPriority;
        FqCardEngineModule.visibleHandCount = HandBars.visibleHandCount;
        FqCardEngineModule.applyHandVisibility = HandBars.applyHandVisibility;
        game.settings.get = vi.fn((module, key) => key === HandLayout.SETTING ? layout : undefined);
    }

    /** Le rôle de chaque barre. */
    function roles(bars) {
        return bars.map(bar => bar.html[0].classList.contains("fq-hand--main") ? "main"
            : bar.html[0].classList.contains("fq-hand--mini") ? "mini" : "—");
    }

    beforeEach(() => {
        document.body.innerHTML = "";
        document.body.className = "";
        game.combat = null;
        HandLayout.reset();
    });

    afterEach(() => {
        game.combat = null;
    });

    it("en combat : la main du personnage dont c'est le tour est devant, les autres en miniature", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        mount(bars, HandLayout.FOCUS);
        game.combat = {started: true, turn: 0, turns: ["a", "b", "c"].map(id => ({actor: {id}})), combatant: {actor: {id: "a"}}};

        HandBars.sortHandBars();

        expect(roles(bars)).toEqual(["main", "mini", "mini"]);
        expect(bars[0].html[0].classList.contains("fq-hand--turn")).toBe(true);
    });

    it("au tour suivant, la main suivante prend la place", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b"), makeBar(2, "c")];
        mount(bars, HandLayout.FOCUS);
        game.combat = {started: true, turn: 0, turns: ["a", "b", "c"].map(id => ({actor: {id}})), combatant: {actor: {id: "a"}}};
        HandBars.sortHandBars();

        game.combat.turn = 1;
        game.combat.combatant = {actor: {id: "b"}};
        HandBars.sortHandBars();

        expect(roles(bars)).toEqual(["mini", "main", "mini"]);
    });

    it("une seule barre : le tri n'a rien à ranger, mais elle passe tout de même devant", () => {
        const bars = [makeBar(0, "a")];
        mount(bars, HandLayout.FOCUS);

        HandBars.sortHandBars();

        expect(roles(bars)).toEqual(["main"]);
    });

    it("barres empilées : le tri ne désigne personne", () => {
        const bars = [makeBar(0, "a"), makeBar(1, "b")];
        mount(bars, HandLayout.STACK);

        HandBars.sortHandBars();

        expect(roles(bars)).toEqual(["—", "—"]);
    });
});
