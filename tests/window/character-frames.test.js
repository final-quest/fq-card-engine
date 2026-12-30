import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import CharacterFrames from "../../src/domain/interface/window/character-frames.js";
import HandBoard from "../../src/domain/interface/window/hand-board.js";
import HandLayout from "../../src/domain/interface/window/hand-layout.js";
import {HAND_TYPE} from "../../src/domain/trading/card-stacks.js";
import CostPreview from "../../src/domain/interface/window/cost-preview.js";

/**
 * Couvre les cadres de personnage : qui le panneau affiche (`roster`), ce que
 * dit chaque cadre (`model`), et la vie du panneau dans la page — pose, rendu,
 * déplacement, retrait. Le gabarit lui-même est rendu par Foundry : il est
 * remplacé ici par un rendu minimal qui garde les repères lus par le module.
 */

let world;
let settings;

/**
 * Construit un acteur pourvu de points de vie et de réserves FQ.
 *
 * @param {string} id        - Son identifiant.
 * @param {object} [options] - Ses traits.
 *
 * @returns {object} L'acteur.
 */
function makeActor(id, {
    name = id, type = "character", hp = {value: 18, max: 24}, action = {value: 7, max: 10},
    mana = {value: 2, max: 5}, zeal = {value: 3, max: 8}, death = {success: 0, failure: 0},
    hasPlayerOwner = true, statuses = [], fq = undefined
} = {}) {
    return {
        id, name, type, hasPlayerOwner, img: `${id}.png`, statuses: new Set(statuses),
        system: {attributes: {hp, death}, fq: fq === null ? undefined : (fq ?? {action, mana, zeal})}
    };
}

/**
 * Déclare les acteurs du monde, résolus par leur identifiant comme le fait
 * Foundry.
 *
 * @param {object[]} actors - Les acteurs.
 *
 * @returns {void}
 */
function givenActors(actors) {
    world = actors;
    globalThis.fromUuidSync = uuid => world.find(actor => `Actor.${actor.id}` === String(uuid));
}

/**
 * Désigne le groupe principal du monde par les identifiants de ses membres, ou
 * retire tout groupe principal.
 *
 * @param {?string[]} ids - Les membres, ou null pour un monde sans groupe.
 *
 * @returns {void}
 */
function givenParty(ids) {
    settings["dnd5e.primaryParty"] = ids ? {actor: {system: {members: {ids: new Set(ids)}}}} : undefined;
}

/**
 * Pose les barres de main de l'utilisateur.
 *
 * @param {...object} bars - Les barres (`{currentActor}`).
 *
 * @returns {void}
 */
function givenBars(...bars) {
    FqCardEngineModule.handBarList = bars;
}

/**
 * Remplace le rendu du gabarit par un rendu minimal : un cadre par acteur, avec
 * sa barre de vie à sa longueur de départ.
 *
 * @returns {object} L'espion du rendu.
 */
function stubTemplate() {
    foundry.applications.handlebars.renderTemplate = vi.fn(async (_template, data) => data.frames.map(frame =>
        `<div class="fq-frame" data-actor-id="${frame.id}">`
        + `<i data-frame-pct="${frame.hp.pct}" style="width: ${frame.hp.from}%"></i></div>`).join(""));
    return foundry.applications.handlebars.renderTemplate;
}

beforeEach(() => {
    settings = {};
    game.settings.get = vi.fn((module, key) => settings[`${module}.${key}`]);
    game.settings.set = vi.fn(async (module, key, value) => {
        settings[`${module}.${key}`] = value;
    });
    game.i18n.localize = vi.fn(key => key);
    game.i18n.format = vi.fn((key, data) => key + JSON.stringify(data));
    game.cards = [];
    // Par défaut, un combat démarré où tous les acteurs du monde sont engagés :
    // le panneau n'affiche personne hors combat.
    game.combat = {
        started: true,
        get combatants() {
            return world.map(actor => ({actor}));
        }
    };
    globalThis.FqCardEngineModule = {moduleName: "fq-card-engine", handBarList: []};
    givenActors([]);
    vi.spyOn(HandBoard, "actorColor").mockImplementation(actor => (actor ? `#${actor.id}` : ""));
    document.body.innerHTML = "<div id=\"interface\"></div>";
    stubTemplate();
});

afterEach(() => {
    CharacterFrames.unmount();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe("playedActors — les personnages que l'utilisateur joue", () => {
    it("ceux que tiennent ses barres de main, dans l'ordre des barres", () => {
        const fox = makeActor("fox"), wolf = makeActor("wolf");
        givenBars({currentActor: wolf}, {currentActor: fox});

        expect(CharacterFrames.playedActors()).toEqual([wolf, fox]);
    });

    it("un acteur tenu par deux barres n'est compté qu'une fois", () => {
        const fox = makeActor("fox");
        givenBars({currentActor: fox}, {currentActor: makeActor("fox")});

        expect(CharacterFrames.playedActors()).toEqual([fox]);
    });

    it("une barre sans acteur, ou retirée, ne joue personne", () => {
        givenBars({currentActor: undefined}, {currentActor: makeActor("gone"), _removed: true}, undefined);

        expect(CharacterFrames.playedActors()).toEqual([]);
    });

    it("aucune barre : personne", () => {
        FqCardEngineModule.handBarList = undefined;

        expect(CharacterFrames.playedActors()).toEqual([]);
    });
});

describe("partyActors — les héros de la partie en cours", () => {
    it("les membres du groupe principal, triés par nom", () => {
        givenActors([makeActor("b", {name: "Sefu"}), makeActor("a", {name: "Amseht"}), makeActor("c", {name: "Zed"})]);
        givenParty(["b", "a"]);

        expect(CharacterFrames.partyActors().map(actor => actor.name)).toEqual(["Amseht", "Sefu"]);
    });

    it("un membre sans réserves FQ, ou introuvable, est écarté", () => {
        givenActors([makeActor("a"), makeActor("cart", {fq: null})]);
        givenParty(["a", "cart", "ghost"]);

        expect(CharacterFrames.partyActors().map(actor => actor.id)).toEqual(["a"]);
    });

    it("un membre du groupe y figure même sans joueur propriétaire : c'est le groupe qui décide", () => {
        givenActors([makeActor("ally", {hasPlayerOwner: false, type: "npc"})]);
        givenParty(["ally"]);

        expect(CharacterFrames.partyActors().map(actor => actor.id)).toEqual(["ally"]);
    });

    it("monde sans groupe principal : les personnages de joueurs pourvus d'une main FQ", () => {
        givenActors([
            makeActor("hero"), makeActor("beast", {type: "npc"}),
            makeActor("orphan", {hasPlayerOwner: false}), makeActor("handless")
        ]);
        givenParty(null);
        game.cards = ["hero", "beast", "orphan"].map(owner => ({system: {fq: {type: HAND_TYPE, owner}}}));

        expect(CharacterFrames.partyActors().map(actor => actor.id)).toEqual(["hero"]);
    });

    it("deux mains pour un même personnage : il n'a qu'un cadre", () => {
        givenActors([makeActor("hero")]);
        givenParty(null);
        game.cards = [1, 2].map(() => ({system: {fq: {type: HAND_TYPE, owner: "hero"}}}));

        expect(CharacterFrames.partyActors()).toHaveLength(1);
    });
});

describe("roster — qui le panneau affiche", () => {
    it("d'abord les personnages joués, en grand, puis les alliés, en compact", () => {
        const fox = makeActor("fox", {name: "Amseht"});
        givenActors([fox, makeActor("cat", {name: "Pakhur"}), makeActor("owl", {name: "Sefu"})]);
        givenParty(["owl", "fox", "cat"]);
        givenBars({currentActor: fox});

        expect(CharacterFrames.roster().map(({actor, mine}) => [actor.name, mine]))
            .toEqual([["Amseht", true], ["Pakhur", false], ["Sefu", false]]);
    });

    it("un personnage joué n'est pas répété parmi les alliés", () => {
        const fox = makeActor("fox");
        givenActors([fox]);
        givenParty(["fox"]);
        givenBars({currentActor: fox});

        expect(CharacterFrames.roster()).toEqual([{actor: fox, mine: true}]);
    });

    it("un acteur joué hors du groupe — le monstre que tient une barre du MJ — a son grand cadre", () => {
        const bear = makeActor("bear", {type: "npc", hasPlayerOwner: false});
        givenActors([bear, makeActor("fox")]);
        givenParty(["fox"]);
        givenBars({currentActor: bear});

        expect(CharacterFrames.roster().map(({actor, mine}) => [actor.id, mine])).toEqual([["bear", true], ["fox", false]]);
    });

    it("aucune barre tenue : tous les héros en compact — la vue d'un MJ qui ne joue personne", () => {
        givenActors([makeActor("fox"), makeActor("cat")]);
        givenParty(["fox", "cat"]);

        expect(CharacterFrames.roster().every(entry => entry.mine === false)).toBe(true);
        expect(CharacterFrames.roster()).toHaveLength(2);
    });
});

describe("roster — le panneau ne montre que ceux qui combattent", () => {
    /** Deux héros du groupe, le premier joué par l'utilisateur. */
    function givenDuo() {
        const fox = makeActor("fox"), cat = makeActor("cat");
        givenActors([fox, cat]);
        givenParty(["fox", "cat"]);
        givenBars({currentActor: fox});
        return {fox, cat};
    }

    it.each([
        ["pas de combat", undefined],
        ["combat pas encore démarré", {started: false, combatants: [{actor: {id: "fox"}}, {actor: {id: "cat"}}]}]
    ])("%s : personne", (_label, combat) => {
        givenDuo();
        game.combat = combat;

        expect(CharacterFrames.roster()).toEqual([]);
    });

    it("le personnage joué resté hors du combat n'a pas de cadre", () => {
        const {cat} = givenDuo();
        game.combat = {started: true, combatants: [{actor: cat}]};

        expect(CharacterFrames.roster()).toEqual([{actor: cat, mine: false}]);
    });

    it("l'allié resté hors du combat n'a pas de cadre", () => {
        const {fox} = givenDuo();
        game.combat = {started: true, combatants: [{actor: fox}, {actor: null}, {}]};

        expect(CharacterFrames.roster()).toEqual([{actor: fox, mine: true}]);
    });

    it("un monstre du combat que l'utilisateur ne joue pas n'a pas de cadre", () => {
        const {fox, cat} = givenDuo();
        game.combat = {started: true, combatants: [{actor: fox}, {actor: cat}, {actor: makeActor("bear", {type: "npc"})}]};

        expect(CharacterFrames.roster().map(({actor}) => actor.id)).toEqual(["fox", "cat"]);
    });
});

describe("roster — disposition « main principale » : le grand cadre suit la main posée devant", () => {
    /** Trois personnages joués, la main du deuxième posée devant. */
    function givenThreePlayed() {
        const fox = makeActor("fox"), cat = makeActor("cat"), owl = makeActor("owl");
        givenActors([fox, cat, owl, makeActor("ally")]);
        givenParty(["fox", "cat", "owl", "ally"]);
        givenBars({currentActor: fox}, {currentActor: cat}, {currentActor: owl});
        vi.spyOn(HandLayout, "focused").mockReturnValue(true);
    }

    it("seul le personnage de la main principale garde le grand cadre, en tête", () => {
        givenThreePlayed();
        vi.spyOn(HandLayout, "mainActorId").mockReturnValue("cat");

        expect(CharacterFrames.roster().map(({actor, mine}) => [actor.id, mine]))
            .toEqual([["cat", true], ["fox", false], ["owl", false], ["ally", false]]);
    });

    it("la main posée devant n'a pas d'acteur : tous les cadres en compact", () => {
        givenThreePlayed();
        vi.spyOn(HandLayout, "mainActorId").mockReturnValue(null);

        expect(CharacterFrames.roster().map(({actor, mine}) => [actor.id, mine]))
            .toEqual([["fox", false], ["cat", false], ["owl", false], ["ally", false]]);
    });

    it("barres empilées : chaque personnage joué garde son grand cadre", () => {
        givenThreePlayed();
        HandLayout.focused.mockReturnValue(false);

        expect(CharacterFrames.roster().filter(entry => entry.mine).map(({actor}) => actor.id))
            .toEqual(["fox", "cat", "owl"]);
    });
});

describe("hitPoints — les points de vie d'un cadre", () => {
    it("valeur, maximum, part restante et palier", () => {
        expect(CharacterFrames.hitPoints(makeActor("a", {hp: {value: 18, max: 24}})))
            .toEqual({value: 18, max: 24, temp: 0, pct: 75, level: "high"});
    });

    it.each([
        [24, 24, 100, "high"], [13, 24, 54, "high"], [12, 24, 50, "mid"], [7, 24, 29, "mid"],
        [6, 24, 25, "low"], [1, 24, 4, "low"], [0, 24, 0, "low"]
    ])("%i / %i : %i %%, palier %s", (value, max, pct, level) => {
        expect(CharacterFrames.hitPoints(makeActor("a", {hp: {value, max}}))).toMatchObject({pct, level});
    });

    it("le maximum temporaire compte : c'est le maximum effectif qui est lu", () => {
        expect(CharacterFrames.hitPoints(makeActor("a", {hp: {value: 20, max: 24, effectiveMax: 30}})))
            .toMatchObject({max: 30, pct: 67});
    });

    it("points de vie temporaires : rapportés à part", () => {
        expect(CharacterFrames.hitPoints(makeActor("a", {hp: {value: 18, max: 24, temp: 5}})).temp).toBe(5);
    });

    it("valeurs aberrantes ou absentes : ramenées à zéro, jamais d'erreur", () => {
        expect(CharacterFrames.hitPoints(makeActor("a", {hp: {value: -3, max: "abc", temp: null}})))
            .toEqual({value: 0, max: 0, temp: 0, pct: 0, level: "low"});
        expect(CharacterFrames.hitPoints(undefined)).toEqual({value: 0, max: 0, temp: 0, pct: 0, level: "low"});
        expect(CharacterFrames.hitPoints(makeActor("a", {hp: {value: 40, max: 24}})).pct).toBe(100);
    });
});

describe("resources — les réserves d'un cadre", () => {
    it("points d'action, mana et zèle, dans cet ordre, avec leur compte", () => {
        const list = CharacterFrames.resources(makeActor("a"));

        expect(list.map(({key, value, max}) => [key, value, max]))
            .toEqual([["action", 7, 10], ["mana", 2, 5], ["zeal", 3, 8]]);
        expect(list[0].tooltip).toBe("FQCARDENGINE.ActionPoints : 7 / 10");
    });

    it("un pion par point, allumé tant que le point est là", () => {
        const [, mana] = CharacterFrames.resources(makeActor("a", {mana: {value: 2, max: 5}}));

        expect(mana.pips.map(pip => pip.on)).toEqual([true, true, false, false, false]);
    });

    it("au-delà de douze points : plus de pions, une jauge", () => {
        const [action] = CharacterFrames.resources(makeActor("a", {action: {value: 5, max: 20}}));
        const [limit] = CharacterFrames.resources(makeActor("a", {action: {value: 5, max: 12}}));

        expect(action.pips).toBeNull();
        expect(action.pct).toBe(25);
        expect(limit.pips).toHaveLength(12);
    });

    it("réserve à sec : marquée vide", () => {
        const list = CharacterFrames.resources(makeActor("a", {mana: {value: 0, max: 5}}));

        expect(list.map(reserve => reserve.empty)).toEqual([false, true, false]);
    });

    it("réserve sans maximum ni valeur : pas rendue", () => {
        const list = CharacterFrames.resources(makeActor("a", {mana: {value: 0, max: 0}, zeal: {}}));

        expect(list.map(reserve => reserve.key)).toEqual(["action"]);
    });

    it("valeur au-dessus du maximum : affichée telle quelle, tous les pions allumés", () => {
        const [action] = CharacterFrames.resources(makeActor("a", {action: {value: 12, max: 10}}));

        expect(action.value).toBe(12);
        expect(action.pips.every(pip => pip.on)).toBe(true);
        expect(action.pct).toBe(100);
    });

    it("acteur sans réserves FQ : aucune", () => {
        expect(CharacterFrames.resources(makeActor("a", {fq: null}))).toEqual([]);
        expect(CharacterFrames.resources(undefined)).toEqual([]);
    });

    it("réserve qui vient de bouger : dépense ou gain, d'après le rendu précédent", () => {
        const list = CharacterFrames.resources(makeActor("a"), {action: 10, mana: 1, zeal: 3});

        expect(list.map(reserve => reserve.changed)).toEqual(["down", "up", ""]);
    });

    it("premier rendu : rien n'a bougé", () => {
        expect(CharacterFrames.resources(makeActor("a")).map(reserve => reserve.changed)).toEqual(["", "", ""]);
    });
});

describe("model — ce que dit un cadre", () => {
    it("identité, couleur, points de vie et réserves de son acteur", () => {
        const frame = CharacterFrames.model(makeActor("fox", {name: "Amseht"}), {mine: true});

        expect(frame).toMatchObject({
            id: "fox", name: "Amseht", img: "fox.png", color: "#fox", mine: true,
            turn: false, tag: "", down: false, dead: false, saves: null
        });
        expect(frame.hp).toMatchObject({value: 18, max: 24, pct: 75, from: 75});
        expect(frame.resources).toHaveLength(3);
    });

    it("son tour, sur un personnage joué : « À toi de jouer »", () => {
        const frame = CharacterFrames.model(makeActor("fox"), {mine: true, turnActorId: "fox"});

        expect(frame.turn).toBe(true);
        expect(frame.tag).toBe("FQCARDENGINE.FrameYourTurn");
    });

    it("son tour, sur un allié : cerné, sans étiquette", () => {
        const frame = CharacterFrames.model(makeActor("cat"), {mine: false, turnActorId: "cat"});

        expect(frame.turn).toBe(true);
        expect(frame.tag).toBe("");
    });

    it("le tour d'un autre : rien", () => {
        expect(CharacterFrames.model(makeActor("fox"), {mine: true, turnActorId: "cat"}).turn).toBe(false);
    });

    it("à terre : titre « À terre » et jets de sauvegarde contre la mort", () => {
        const actor = makeActor("owl", {hp: {value: 0, max: 20}, death: {success: 1, failure: 2}});

        const frame = CharacterFrames.model(actor, {mine: false});

        expect(frame.down).toBe(true);
        expect(frame.dead).toBe(false);
        expect(frame.fallTitle).toBe("FQCARDENGINE.HandDownTitle");
        expect(frame.saves.success.map(mark => mark.on)).toEqual([true, false, false]);
        expect(frame.saves.failure.map(mark => mark.on)).toEqual([true, true, false]);
        expect(frame.saves.label).toBe("FQCARDENGINE.HandDeathSaves{\"success\":1,\"failure\":2,\"total\":3}");
    });

    it("à terre pendant son tour : l'étiquette « À toi de jouer » se tait", () => {
        const actor = makeActor("fox", {hp: {value: 0, max: 20}});

        const frame = CharacterFrames.model(actor, {mine: true, turnActorId: "fox"});

        expect(frame.turn).toBe(true);
        expect(frame.tag).toBe("");
    });

    it("trois échecs : mort", () => {
        const actor = makeActor("owl", {hp: {value: 0, max: 20}, death: {success: 0, failure: 3}});

        const frame = CharacterFrames.model(actor);

        expect(frame.dead).toBe(true);
        expect(frame.fallTitle).toBe("FQCARDENGINE.HandDeadTitle");
    });

    it("PNJ à terre : pas de jets de sauvegarde", () => {
        const frame = CharacterFrames.model(makeActor("bear", {type: "npc", hp: {value: 0, max: 30}}));

        expect(frame.down).toBe(true);
        expect(frame.saves).toBeNull();
    });

    it("la barre de vie part de la longueur affichée au rendu précédent", () => {
        const frame = CharacterFrames.model(makeActor("fox", {hp: {value: 6, max: 24}}), {previous: {hp: 75}});

        expect(frame.hp).toMatchObject({from: 75, pct: 25, level: "low"});
    });

    it("acteur sans nom ni portrait : cadre vide plutôt qu'erreur", () => {
        const frame = CharacterFrames.model({id: "x", system: {}});

        expect(frame).toMatchObject({name: "", img: "", down: false, resources: []});
    });
});

describe("model — les scores d'un cadre", () => {
    /** Un acteur pourvu de scores et d'un bonus de portée. */
    const scored = id => makeActor(id, {
        fq: {
            action: {value: 7, max: 10},
            attributes: {critical: 12, evasion: 8},
            bonus: {range: 2}
        }
    });

    it("grand cadre : une ligne de scores — critique, esquive, puis les bonus qu'il a", () => {
        const frame = CharacterFrames.model(scored("fox"), {mine: true});

        expect(frame.scores.map(score => [score.key, score.value, score.split])).toEqual([
            ["critical", 12, false], ["evasion", 8, false], ["range", 2, true]
        ]);
        expect(frame.scores[0].title).toBe("FQCARDENGINE.CriticalScore : 12");
        expect(frame.scoresTip).toBe("");
    });

    it("cadre compact : pas la place d'une ligne, les scores sont donnés en infobulle", () => {
        const frame = CharacterFrames.model(scored("cat"), {mine: false});

        expect(frame.scores).toEqual([]);
        expect(frame.scoresTip).toBe(
            "FQCARDENGINE.CriticalScore : 12 · FQCARDENGINE.EvasionScore : 8 · FQCARDENGINE.RangeBonus : 2"
        );
    });

    it("réglage décoché : ni ligne ni infobulle", () => {
        settings[`fq-card-engine.${CharacterFrames.SCORES_SETTING}`] = false;

        expect(CharacterFrames.model(scored("fox"), {mine: true}).scores).toEqual([]);
        expect(CharacterFrames.model(scored("cat"), {mine: false}).scoresTip).toBe("");
    });

    it("scoresEnabled : actif par défaut, tant que le réglage n'a pas de valeur", () => {
        expect(CharacterFrames.scoresEnabled()).toBe(true);

        settings[`fq-card-engine.${CharacterFrames.SCORES_SETTING}`] = false;

        expect(CharacterFrames.scoresEnabled()).toBe(false);
    });

    it("les scores partent au gabarit avec le reste du cadre", async () => {
        givenActors([scored("fox")]);
        givenBars({currentActor: world[0]});
        CharacterFrames.mount();

        await CharacterFrames.render();

        const [, data] = foundry.applications.handlebars.renderTemplate.mock.calls[0];
        expect(data.frames[0].scores.map(score => score.key)).toEqual(["critical", "evasion", "range"]);
    });
});

describe("clampPosition — le panneau reste attrapable", () => {
    const viewport = {width: 1000, height: 600};

    it("position dans la fenêtre : gardée, arrondie", () => {
        expect(CharacterFrames.clampPosition({x: 120.4, y: 64.6}, viewport)).toEqual({x: 120, y: 65});
    });

    it("jamais au-delà du bord haut ou gauche", () => {
        expect(CharacterFrames.clampPosition({x: -50, y: -9}, viewport)).toEqual({x: 0, y: 0});
    });

    it("à droite et en bas : assez visible pour saisir la poignée", () => {
        expect(CharacterFrames.clampPosition({x: 5000, y: 5000}, viewport))
            .toEqual({x: 1000 - CharacterFrames.KEEP_VISIBLE.x, y: 600 - CharacterFrames.KEEP_VISIBLE.y});
    });

    it("position ou fenêtre illisible : coin haut gauche", () => {
        expect(CharacterFrames.clampPosition(undefined, viewport)).toEqual({x: 0, y: 0});
        expect(CharacterFrames.clampPosition({x: "abc", y: NaN}, viewport)).toEqual({x: 0, y: 0});
        expect(CharacterFrames.clampPosition({x: 40, y: 40}, undefined)).toEqual({x: 0, y: 0});
    });
});

describe("le panneau dans la page", () => {
    const fox = makeActor("fox", {name: "Amseht"});
    const cat = makeActor("cat", {name: "Pakhur"});

    beforeEach(() => {
        givenActors([fox, cat]);
        givenParty(["fox", "cat"]);
        givenBars({currentActor: fox});
    });

    it("enabled : cadres affichés par défaut, masqués par le choix du joueur", () => {
        expect(CharacterFrames.enabled()).toBe(true);
        settings["fq-card-engine.ShowCharacterFrames"] = false;
        expect(CharacterFrames.enabled()).toBe(false);
        expect(game.settings.get).toHaveBeenCalledWith("fq-card-engine", "ShowCharacterFrames");
    });

    it("mount : le panneau entre dans #interface, avec sa poignée, son bouton et sa liste", () => {
        const root = CharacterFrames.mount();

        expect(root.parentElement.id).toBe("interface");
        expect(root.querySelector(".fq-frames-bar .fq-frames-grip .fq-move-pip")).not.toBeNull();
        expect(root.querySelector(".fq-frames-bar button.fq-frames-toggle svg")).not.toBeNull();
        expect(root.querySelector(".fq-frames-list")).not.toBeNull();
        expect(CharacterFrames.root()).toBe(root);
    });

    it("mount : sans #interface, le panneau va dans le corps de la page", () => {
        document.body.innerHTML = "";

        expect(CharacterFrames.mount().parentElement).toBe(document.body);
    });

    it("mount deux fois : un seul panneau", () => {
        const first = CharacterFrames.mount();

        expect(CharacterFrames.mount()).toBe(first);
        expect(document.querySelectorAll("#fq-character-frames")).toHaveLength(1);
    });

    it("mount : à la position par défaut, puis à celle que le joueur a gardée", () => {
        expect(CharacterFrames.mount().style.left).toBe("120px");
        expect(CharacterFrames.root().style.top).toBe("64px");
        CharacterFrames.unmount();

        settings["fq-card-engine.CharacterFramesX"] = 300;
        settings["fq-card-engine.CharacterFramesY"] = 210;

        const root = CharacterFrames.mount();
        expect([root.style.left, root.style.top]).toEqual(["300px", "210px"]);
    });

    it("mount : une position gardée hors de la fenêtre y est ramenée", () => {
        settings["fq-card-engine.CharacterFramesX"] = 99999;
        settings["fq-card-engine.CharacterFramesY"] = 99999;

        const root = CharacterFrames.mount();

        expect(root.style.left).toBe(`${window.innerWidth - CharacterFrames.KEEP_VISIBLE.x}px`);
        expect(root.style.top).toBe(`${window.innerHeight - CharacterFrames.KEEP_VISIBLE.y}px`);
    });

    it("render : un cadre par personnage, les joués d'abord", async () => {
        CharacterFrames.mount();

        await CharacterFrames.render();

        const ids = [...document.querySelectorAll(".fq-frame")].map(frame => frame.dataset.actorId);
        expect(ids).toEqual(["fox", "cat"]);
        expect(CharacterFrames.root().classList.contains("fq-frames--empty")).toBe(false);
        const [template, data] = foundry.applications.handlebars.renderTemplate.mock.calls[0];
        expect(template).toBe("modules/fq-card-engine/src/templates/board/character-frames.hbs");
        expect(data.frames.map(frame => frame.mine)).toEqual([true, false]);
    });

    it("render : les cadres refaits retrouvent l'aperçu de coût de la carte survolée", async () => {
        CharacterFrames.mount();
        const seen = [];
        const paint = vi.spyOn(CostPreview, "paint").mockImplementation(() => {
            seen.push(document.querySelectorAll(".fq-frame").length);
        });

        await CharacterFrames.render();

        // Repeint une fois, les cadres déjà dans la page.
        expect(seen).toEqual([2]);
        paint.mockRestore();
    });

    it("render : sans panneau dans la page, rien n'est rendu", async () => {
        await CharacterFrames.render();

        expect(foundry.applications.handlebars.renderTemplate).not.toHaveBeenCalled();
    });

    it("render : personne à afficher — le panneau s'efface sans rendre de gabarit", async () => {
        givenParty([]);
        givenBars();
        CharacterFrames.mount();

        await CharacterFrames.render();

        expect(CharacterFrames.root().classList.contains("fq-frames--empty")).toBe(true);
        expect(document.querySelectorAll(".fq-frame")).toHaveLength(0);
        expect(foundry.applications.handlebars.renderTemplate).not.toHaveBeenCalled();
    });

    it("render : le panneau se souvient de qui il affiche", async () => {
        CharacterFrames.mount();
        expect(CharacterFrames.shows(fox)).toBe(false);

        await CharacterFrames.render();

        expect(CharacterFrames.shows(fox)).toBe(true);
        expect(CharacterFrames.shows(cat)).toBe(true);
        expect(CharacterFrames.shows(makeActor("stranger"))).toBe(false);
        expect(CharacterFrames.shows(undefined)).toBe(false);
    });

    it("render : au rendu suivant, une réserve dépensée est signalée et la barre de vie part de son ancienne longueur", async () => {
        const hero = makeActor("fox", {hp: {value: 24, max: 24}, action: {value: 10, max: 10}});
        givenActors([hero]);
        givenParty(["fox"]);
        givenBars({currentActor: hero});
        CharacterFrames.mount();
        await CharacterFrames.render();

        hero.system.attributes.hp.value = 6;
        hero.system.fq.action.value = 7;
        await CharacterFrames.render();

        const frame = foundry.applications.handlebars.renderTemplate.mock.calls.at(-1)[1].frames[0];
        expect(frame.hp).toMatchObject({from: 100, pct: 25});
        expect(frame.resources[0]).toMatchObject({key: "action", value: 7, changed: "down"});
        expect(frame.resources[1].changed).toBe("");
    });

    it("render : la barre de vie est rendue à l'ancienne longueur puis posée à la nouvelle", async () => {
        const hero = makeActor("fox", {hp: {value: 24, max: 24}});
        givenActors([hero]);
        givenParty(["fox"]);
        givenBars({currentActor: hero});
        CharacterFrames.mount();
        await CharacterFrames.render();
        hero.system.attributes.hp.value = 12;

        await CharacterFrames.render();

        expect(document.querySelector("[data-frame-pct]").style.width).toBe("50%");
    });

    it("render : un rendu rattrapé par un plus récent n'écrit rien", async () => {
        CharacterFrames.mount();
        const pending = [];
        foundry.applications.handlebars.renderTemplate = vi.fn(() => new Promise(resolve => pending.push(resolve)));

        const first = CharacterFrames.render();
        const second = CharacterFrames.render();
        pending[1]("<div class=\"fq-frame\" data-actor-id=\"recent\"></div>");
        await second;
        pending[0]("<div class=\"fq-frame\" data-actor-id=\"stale\"></div>");
        await first;

        expect([...document.querySelectorAll(".fq-frame")].map(frame => frame.dataset.actorId)).toEqual(["recent"]);
    });

    it("render : panneau retiré pendant le rendu — rien n'est écrit, aucune erreur", async () => {
        const root = CharacterFrames.mount();
        const pending = [];
        foundry.applications.handlebars.renderTemplate = vi.fn(() => new Promise(resolve => pending.push(resolve)));

        const rendering = CharacterFrames.render();
        CharacterFrames.unmount();
        pending[0]("<div class=\"fq-frame\"></div>");
        await rendering;

        expect(root.querySelector(".fq-frame")).toBeNull();
        expect(CharacterFrames.shows(fox)).toBe(false);
    });

    it("unmount : le panneau quitte la page et oublie ce qu'il affichait", async () => {
        CharacterFrames.mount();
        await CharacterFrames.render();

        CharacterFrames.unmount();

        expect(CharacterFrames.root()).toBeNull();
        expect(CharacterFrames.shows(fox)).toBe(false);
    });

    it("refresh : cadres affichés — le panneau est posé et rendu", async () => {
        await CharacterFrames.refresh();

        expect(document.querySelectorAll(".fq-frame")).toHaveLength(2);
        expect(CharacterFrames.root().classList.contains("fq-frames--folded")).toBe(false);
    });

    it("refresh : cadres masqués — le panneau reste, réduit à sa poignée et son bouton", async () => {
        await CharacterFrames.refresh();
        settings["fq-card-engine.ShowCharacterFrames"] = false;

        await CharacterFrames.refresh();

        const root = CharacterFrames.root();
        expect(root.classList.contains("fq-frames--folded")).toBe(true);
        expect(root.querySelectorAll(".fq-frame")).toHaveLength(0);
        expect(root.querySelector(".fq-frames-grip")).not.toBeNull();
        expect(root.querySelector(".fq-frames-toggle")).not.toBeNull();
    });

    it("refresh : cadres masqués dès le départ — le panneau est posé, aucun gabarit n'est rendu", async () => {
        settings["fq-card-engine.ShowCharacterFrames"] = false;

        await CharacterFrames.refresh();

        expect(CharacterFrames.root().classList.contains("fq-frames--folded")).toBe(true);
        expect(foundry.applications.handlebars.renderTemplate).not.toHaveBeenCalled();
    });

    it("cadres masqués : le panneau sait encore qui il afficherait", async () => {
        settings["fq-card-engine.ShowCharacterFrames"] = false;

        await CharacterFrames.refresh();

        expect(CharacterFrames.shows(fox)).toBe(true);
        expect(CharacterFrames.root().classList.contains("fq-frames--empty")).toBe(false);
    });

    it("cadres masqués et personne à afficher : le panneau s'efface, poignée comprise", async () => {
        settings["fq-card-engine.ShowCharacterFrames"] = false;
        givenActors([]);
        givenParty([]);
        givenBars();

        await CharacterFrames.refresh();

        expect(CharacterFrames.root().classList.contains("fq-frames--empty")).toBe(true);
    });

    it("toggle : masque les cadres et garde ce choix pour le joueur", async () => {
        await CharacterFrames.refresh();

        await CharacterFrames.toggle();

        expect(game.settings.set).toHaveBeenCalledWith("fq-card-engine", "ShowCharacterFrames", false);
        expect(CharacterFrames.root().classList.contains("fq-frames--folded")).toBe(true);
        expect(document.querySelectorAll(".fq-frame")).toHaveLength(0);
    });

    it("toggle une seconde fois : les cadres reviennent", async () => {
        await CharacterFrames.refresh();
        await CharacterFrames.toggle();

        await CharacterFrames.toggle();

        expect(game.settings.set).toHaveBeenLastCalledWith("fq-card-engine", "ShowCharacterFrames", true);
        expect(CharacterFrames.root().classList.contains("fq-frames--folded")).toBe(false);
        expect(document.querySelectorAll(".fq-frame")).toHaveLength(2);
    });

    it("le bouton de la poignée bascule les cadres", async () => {
        await CharacterFrames.refresh();
        const toggle = vi.spyOn(CharacterFrames, "toggle").mockResolvedValue();

        CharacterFrames.root().querySelector(".fq-frames-toggle").click();

        expect(toggle).toHaveBeenCalledTimes(1);
    });

    it("le bouton de la poignée : une bascule qui échoue est consignée, sans erreur levée", async () => {
        await CharacterFrames.refresh();
        const failure = new Error("réglage refusé");
        vi.spyOn(CharacterFrames, "toggle").mockRejectedValue(failure);
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});

        CharacterFrames.root().querySelector(".fq-frames-toggle").click();
        await Promise.resolve();
        await Promise.resolve();

        expect(logged).toHaveBeenCalledWith(expect.stringContaining("fq-card-engine"), failure);
    });

    it("l'infobulle du bouton dit ce que fera le prochain clic", async () => {
        await CharacterFrames.refresh();
        const button = CharacterFrames.root().querySelector(".fq-frames-toggle");

        expect(button.title).toBe("FQCARDENGINE.CharacterFramesHide");
        expect(button.getAttribute("aria-pressed")).toBe("false");

        await CharacterFrames.toggle();

        expect(button.title).toBe("FQCARDENGINE.CharacterFramesShow");
        expect(button.getAttribute("aria-pressed")).toBe("true");
    });

    it("le bouton ne déplace pas le panneau : il est hors de la poignée", () => {
        const root = CharacterFrames.mount();

        expect(root.querySelector(".fq-frames-grip").contains(root.querySelector(".fq-frames-toggle"))).toBe(false);
    });

    it("requestRender : plusieurs demandes rapprochées, un seul rendu", async () => {
        vi.useFakeTimers();
        CharacterFrames.mount();
        const render = vi.spyOn(CharacterFrames, "render").mockResolvedValue();

        CharacterFrames.requestRender();
        CharacterFrames.requestRender();
        CharacterFrames.requestRender();
        expect(render).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(100);

        expect(render).toHaveBeenCalledTimes(1);
    });

    it("requestRender : un rendu qui échoue est journalisé, pas propagé", async () => {
        vi.useFakeTimers();
        const failure = new Error("gabarit introuvable");
        vi.spyOn(CharacterFrames, "render").mockRejectedValue(failure);
        const log = vi.spyOn(console, "error").mockImplementation(() => {});

        CharacterFrames.requestRender();
        await vi.advanceTimersByTimeAsync(100);

        expect(log).toHaveBeenCalledWith(expect.stringContaining("cadres de personnage"), failure);
    });

    it("startDrag : le panneau suit le pointeur, et sa position est gardée quand il est lâché", () => {
        const root = CharacterFrames.mount();
        const down = {clientX: 130, clientY: 70, preventDefault: vi.fn()};

        CharacterFrames.startDrag(down, root);
        expect(root.classList.contains("fq-frames--dragging")).toBe(true);
        document.dispatchEvent(new MouseEvent("pointermove", {clientX: 430, clientY: 270}));

        // jsdom ne fait aucune mise en page : le panneau est saisi à l'origine,
        // le décalage de l'appui est donc celui du pointeur lui-même.
        expect([root.style.left, root.style.top]).toEqual(["300px", "200px"]);

        document.dispatchEvent(new MouseEvent("pointerup"));

        expect(down.preventDefault).toHaveBeenCalled();
        expect(root.classList.contains("fq-frames--dragging")).toBe(false);
        expect(game.settings.set).toHaveBeenCalledWith("fq-card-engine", "CharacterFramesX", 300);
        expect(game.settings.set).toHaveBeenCalledWith("fq-card-engine", "CharacterFramesY", 200);
    });

    it("startDrag : une fois lâché, le panneau ne suit plus le pointeur", () => {
        const root = CharacterFrames.mount();
        CharacterFrames.startDrag({clientX: 0, clientY: 0, preventDefault: vi.fn()}, root);
        document.dispatchEvent(new MouseEvent("pointermove", {clientX: 200, clientY: 100}));
        document.dispatchEvent(new MouseEvent("pointerup"));

        document.dispatchEvent(new MouseEvent("pointermove", {clientX: 700, clientY: 500}));

        expect([root.style.left, root.style.top]).toEqual(["200px", "100px"]);
        expect(game.settings.set).toHaveBeenCalledTimes(2);
    });

    it("startDrag : le panneau ne sort pas de la fenêtre", () => {
        const root = CharacterFrames.mount();
        CharacterFrames.startDrag({clientX: 0, clientY: 0, preventDefault: vi.fn()}, root);

        document.dispatchEvent(new MouseEvent("pointermove", {clientX: -400, clientY: 90000}));
        document.dispatchEvent(new MouseEvent("pointerup"));

        expect(root.style.left).toBe("0px");
        expect(root.style.top).toBe(`${window.innerHeight - CharacterFrames.KEEP_VISIBLE.y}px`);
    });

    it("la poignée lance le déplacement à l'appui", () => {
        const drag = vi.spyOn(CharacterFrames, "startDrag").mockImplementation(() => {});
        const root = CharacterFrames.mount();

        root.querySelector(".fq-frames-grip").dispatchEvent(new MouseEvent("pointerdown"));

        expect(drag).toHaveBeenCalledWith(expect.any(Event), root);
    });
});

describe("ce qui demande un nouveau rendu", () => {
    const fox = makeActor("fox");
    let request;

    beforeEach(async () => {
        givenActors([fox]);
        givenParty(["fox"]);
        givenBars({currentActor: fox});
        CharacterFrames.mount();
        await CharacterFrames.render();
        request = vi.spyOn(CharacterFrames, "requestRender").mockImplementation(() => {});
    });

    it("un acteur affiché change : nouveau rendu", () => {
        CharacterFrames.onActorUpdated({id: "fox"}, {system: {fq: {action: {value: 3}}}});

        expect(request).toHaveBeenCalledTimes(1);
    });

    it("un acteur que le panneau n'affiche pas change : rien", () => {
        CharacterFrames.onActorUpdated({id: "goblin"}, {system: {attributes: {hp: {value: 1}}}});
        CharacterFrames.onActorUpdated(undefined, undefined);

        expect(request).not.toHaveBeenCalled();
    });

    it.each([
        ["ses droits changent", {ownership: {u1: 3}}],
        ["les membres d'un groupe changent", {system: {members: []}}]
    ])("un acteur hors du panneau dont %s : nouveau rendu, la liste peut changer", (_label, change) => {
        CharacterFrames.onActorUpdated({id: "newcomer"}, change);

        expect(request).toHaveBeenCalledTimes(1);
    });

    it("un effet posé sur un acteur affiché : nouveau rendu", () => {
        CharacterFrames.onEffectChanged({parent: {documentName: "Actor", id: "fox"}});

        expect(request).toHaveBeenCalledTimes(1);
    });

    it("un effet porté par un objet d'un acteur affiché : nouveau rendu", () => {
        CharacterFrames.onEffectChanged({parent: {documentName: "Item", parent: {id: "fox"}}});

        expect(request).toHaveBeenCalledTimes(1);
    });

    it("un effet sur un autre acteur, ou sans acteur : rien", () => {
        CharacterFrames.onEffectChanged({parent: {documentName: "Actor", id: "goblin"}});
        CharacterFrames.onEffectChanged({parent: {documentName: "Item", parent: null}});
        CharacterFrames.onEffectChanged(undefined);

        expect(request).not.toHaveBeenCalled();
    });
});

describe("settleBars — la barre de vie glisse", () => {
    it("chaque barre reçoit sa nouvelle longueur", () => {
        const list = document.createElement("div");
        list.innerHTML = "<i data-frame-pct=\"40\" style=\"width: 90%\"></i><i data-frame-pct=\"0\" style=\"width: 15%\"></i>";

        CharacterFrames.settleBars(list);

        expect([...list.querySelectorAll("i")].map(fill => fill.style.width)).toEqual(["40%", "0%"]);
    });

    it("liste sans barre de vie — tous à terre : aucune erreur", () => {
        expect(() => CharacterFrames.settleBars(document.createElement("div"))).not.toThrow();
    });
});
