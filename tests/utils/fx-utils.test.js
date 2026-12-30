import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {socket} from "../../src/hook/integration/socketlib.hook.js";
import Fx from "../../src/domain/engine/shared/fx.js";
import {visualEffectData} from "../../src/domain/system/fx/visualEffectData.js";
import {soundEffectData} from "../../src/domain/system/fx/soundEffectData.js";
import PackUtils from "../../src/core/utils/pack.utils.js";
import ObjectUtils from "../../src/core/utils/object.utils.js";
import StringUtils from "../../src/core/utils/string.utils.js";

const SCOPE = "fq-card-engine";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    default: {},
    socket: {
        executeAsGM: vi.fn(async () => "modules/fq-card-engine/sounds/fire/1.mp3"),
        executeForEveryone: vi.fn()
    }
}));

/**
 * Construit un objet Sequence chaînable minimal : chaque méthode listée
 * renvoie l'objet lui-même, sauf `.play` qui reste directement espionnable.
 *
 * @returns {object} Un stub chaînable de séquence Sequencer.
 */
function makeChainableSequence() {
    const chainable = {};
    const chainMethods = [
        "effect", "file", "atLocation", "size", "stretchTo", "waitUntilFinished",
        "animation", "on", "fadeIn", "opacity", "duration", "sound", "rotate", "thenDo", "wait",
        "scaleToObject", "delay"
    ];
    chainMethods.forEach(method => {
        chainable[method] = vi.fn(() => chainable);
    });
    chainable.play = vi.fn();
    return chainable;
}

describe("Fx", () => {

    beforeEach(() => {
        vi.clearAllMocks();
        // Les visuels génériques vivent dans JB2A : sauf mention contraire, les
        // tests se placent dans la configuration recommandée, module installé.
        game.modules.set("JB2A_DnD5e", {active: true});
    });

    afterEach(() => {
        delete globalThis.Sequence;
        vi.useRealTimers();
    });

    describe("chemins statiques", () => {
        it("expose SOUND_PATH et l'identifiant du module JB2A", () => {
            expect(Fx.SOUND_PATH).toBe("modules/fq-card-engine/sounds/");
            expect(Fx.JB2A_MODULE_ID).toBe("JB2A_DnD5e");
        });
    });

    describe("getDamageGenericEffectPath", () => {
        it("maxReach <= 2 -> catégorie melee avec type mappé", () => {
            expect(Fx.getDamageGenericEffectPath("1d6", 1, "fire"))
                .toBe(visualEffectData.generics.melee.fire);
        });

        it("maxReach > 2 -> catégorie range avec type mappé", () => {
            expect(Fx.getDamageGenericEffectPath("1d6", 5, "cold"))
                .toBe(visualEffectData.generics.range.cold);
        });

        it("portée sans limite (`infini`) -> catégorie range, comme toute portée longue", () => {
            expect(Fx.getDamageGenericEffectPath("1d6", "infini", "cold"))
                .toBe(visualEffectData.generics.range.cold);
        });

        it("typeEffect falsy -> entrée default", () => {
            expect(Fx.getDamageGenericEffectPath("1d6", 1, undefined))
                .toBe(visualEffectData.generics.melee.default);
        });
    });

    describe("_getEffectFile", () => {
        it("heal -> visuel de soin", () => {
            expect(Fx._getEffectFile({heal: "1d4"}, null))
                .toBe(visualEffectData.generics.other.heal);
        });

        it("damage sans visuel -> délègue à getDamageGenericEffectPath", () => {
            expect(Fx._getEffectFile({damage: "1d6", maxReach: 1}, "fire"))
                .toBe(visualEffectData.generics.melee.fire);
        });

        it("ni heal ni damage -> visuel de buff", () => {
            expect(Fx._getEffectFile({}, null))
                .toBe(visualEffectData.generics.other.buff);
        });

        it("visual.path custom (hors jb2a) -> renvoyé tel quel", () => {
            expect(Fx._getEffectFile({visual: {path: "custom/path.webm"}}, null))
                .toBe("custom/path.webm");
        });

        it("visual.path jb2a avec module JB2A_DnD5e actif -> renvoyé tel quel", () => {
            const cardContent = {visual: {path: "jb2a.fire_bolt.orange"}, damage: "1d6", maxReach: 1};

            expect(Fx._getEffectFile(cardContent, "fire")).toBe("jb2a.fire_bolt.orange");
        });
    });

    describe("_getEffectFile - JB2A ABSENT", () => {

        beforeEach(() => {
            game.modules.delete("JB2A_DnD5e");
        });

        it("visuel générique -> null, faute de repli local", () => {
            expect(Fx._getEffectFile({damage: "1d6", maxReach: 1}, "fire")).toBeNull();
            expect(Fx._getEffectFile({heal: "1d4"}, null)).toBeNull();
            expect(Fx._getEffectFile({}, null)).toBeNull();
        });

        it("visual.path jb2a -> null, quelle que soit la casse", () => {
            expect(Fx._getEffectFile({visual: {path: "jb2a.fire_bolt.orange"}}, null)).toBeNull();
            expect(Fx._getEffectFile({visual: {path: "modules/JB2A_DnD5e/Library/x.webm"}}, null)).toBeNull();
        });

        it("visual.path étranger à JB2A -> toujours joué", () => {
            expect(Fx._getEffectFile({visual: {path: "custom/path.webm"}}, null))
                .toBe("custom/path.webm");
        });
    });

    describe("getSoundEffectPath", () => {
        it("customSound -> SOUND_PATH + customSound, sans appel socket", async () => {
            const result = await Fx.getSoundEffectPath(null, null, "evasion/1.mp3", null);

            expect(result).toBe("modules/fq-card-engine/sounds/evasion/1.mp3");
            expect(socket.executeAsGM).not.toHaveBeenCalled();
        });

        it("damage -> socket.executeAsGM avec le dossier du type de dégâts", async () => {
            await Fx.getSoundEffectPath("1d6", null, null, "fire");

            expect(socket.executeAsGM).toHaveBeenCalledWith("getRandomFileFromFolder", "modules/fq-card-engine/sounds/fire");
        });

        it("damage sans firstType -> dossier default", async () => {
            await Fx.getSoundEffectPath("1d6", null, null, null);

            expect(socket.executeAsGM).toHaveBeenCalledWith("getRandomFileFromFolder", "modules/fq-card-engine/sounds/default");
        });

        it("heal -> socket.executeAsGM avec le dossier heal", async () => {
            await Fx.getSoundEffectPath(null, "1d4", null, null);

            expect(socket.executeAsGM).toHaveBeenCalledWith("getRandomFileFromFolder", "modules/fq-card-engine/sounds/heal");
        });

        it("ni damage ni heal ni customSound -> null", async () => {
            const result = await Fx.getSoundEffectPath(null, null, null, null);

            expect(result).toBeNull();
        });
    });

    describe("handleSpecialEffect - Sequencer ACTIF", () => {
        it("construit au moins une Sequence et appelle .play() (branche cibles + critique)", async () => {
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });

            const cardContent = {damage: "1d6", maxReach: 5, targetType: "Default"};
            const resultArray = [{targetTokenId: "token1", evasion: false, critical: true}];

            await Fx.handleSpecialEffect(cardContent, resultArray, {actorId: "userCharacterId"}, "fire");

            expect(globalThis.Sequence).toHaveBeenCalled();
            const instances = globalThis.Sequence.mock.results.map(r => r.value);
            expect(instances.some(seq => seq.play.mock.calls.length > 0)).toBe(true);
        });

        it("forcedTargets -> les FX portent sur la cible imposée, pas sur la sélection", async () => {
            // Le cas de l'attaque d'opportunité : la cible vient du moteur, alors que
            // l'utilisateur a une tout autre cible sélectionnée. Les FX doivent suivre
            // la première, comme les dégâts et le log.
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
            const imposee = {id: "cible-imposee"};
            const selectionnee = [...game.user.targets][0];

            const cardContent = {damage: "1d6", maxReach: 1, targetType: "Default", forcedTargets: [imposee]};

            await Fx.handleSpecialEffect(cardContent, [], {actorId: "userCharacterId"}, "fire");

            const atLocationArgs = globalThis.Sequence.mock.results
                .flatMap(r => r.value.atLocation.mock.calls.map(c => c[0]));
            expect(atLocationArgs).toContain(imposee);
            expect(atLocationArgs).not.toContain(selectionnee);
        });

        it("sans portée (maxReach falsy) -> construit la séquence sur le lanceur (branche soi)", async () => {
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });

            const cardContent = {damage: "1d6", maxReach: 0, targetType: "Default"};

            await Fx.handleSpecialEffect(cardContent, [], {actorId: "userCharacterId"}, "fire");

            const instances = globalThis.Sequence.mock.results.map(r => r.value);
            expect(instances.some(seq => seq.atLocation.mock.calls.length > 0 && seq.play.mock.calls.length > 0)).toBe(true);
        });
    });

    describe("visuel réservé au lanceur (visual.onCaster)", () => {

        const SHIELD = "jb2a.shield.01.complete.01.blue";
        const caster = {id: "lanceur"};
        const target = {id: "cible", document: {uuid: "Scene.s1.Token.cible"}};

        /**
         * Les séquences jouées qui portent un fichier donné.
         *
         * @param {string} file - Le fichier visuel recherché.
         *
         * @returns {object[]} Les stubs de séquence concernés.
         */
        function sequencesPlaying(file) {
            return globalThis.Sequence.mock.results.map(result => result.value)
                .filter(seq => seq.file.mock.calls.some(call => call[0] === file));
        }

        beforeEach(() => {
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
        });

        afterEach(() => {
            delete globalThis.Sequencer;
        });

        it("frappe de mêlée -> le visuel de la carte sur le lanceur, l'impact générique sur la cible", async () => {
            const cardContent = {damage: "1d6", maxReach: 1, targetType: "Default",
                visual: {path: SHIELD, onTarget: false, onCaster: true}};

            await Fx.handleSpecialEffect(cardContent, [], caster, "fire", [target]);

            const [shield, ...others] = sequencesPlaying(SHIELD);
            expect(others).toHaveLength(0);
            expect(shield.atLocation).toHaveBeenCalledWith(caster);
            expect(shield.atLocation).not.toHaveBeenCalledWith(target);
            expect(shield.play).toHaveBeenCalled();

            const [impact] = sequencesPlaying(visualEffectData.generics.melee.fire);
            expect(impact.atLocation).toHaveBeenCalledWith(target);
            expect(impact.thenDo).toHaveBeenCalled();
        });

        it("case décochée -> le visuel de la carte reste sur la cible, rien sur le lanceur", async () => {
            const cardContent = {damage: "1d6", maxReach: 1, targetType: "Default",
                visual: {path: SHIELD, onTarget: false, onCaster: false}};

            await Fx.handleSpecialEffect(cardContent, [], caster, "fire", [target]);

            const [shield, ...others] = sequencesPlaying(SHIELD);
            expect(others).toHaveLength(0);
            expect(shield.atLocation).toHaveBeenCalledWith(target);
            expect(sequencesPlaying(visualEffectData.generics.melee.fire)).toHaveLength(0);
        });

        it("attaque à distance -> le projectile générique part du lanceur, le visuel de la carte reste sur lui", async () => {
            const cardContent = {damage: "1d6", maxReach: 6, targetType: "Default",
                visual: {path: SHIELD, onTarget: false, onCaster: true}};

            await Fx.handleSpecialEffect(cardContent, [], caster, "fire", [target]);

            const [projectile] = sequencesPlaying(visualEffectData.generics.range.fire);
            expect(projectile.atLocation).toHaveBeenCalledWith(caster);
            expect(projectile.stretchTo).toHaveBeenCalledWith(target);

            const [shield] = sequencesPlaying(SHIELD);
            expect(shield.atLocation).toHaveBeenCalledWith(caster);
            expect(shield.stretchTo).not.toHaveBeenCalled();
        });

        it("zone -> le visuel générique sur la zone, le visuel de la carte sur le lanceur", async () => {
            const cardContent = {damage: "1d6", maxReach: 6, targetType: "Zone",
                zonePlacement: {type: "circle", x: 10, y: 20, size: 2},
                visual: {path: SHIELD, onTarget: false, onCaster: true}};

            await Fx.handleSpecialEffect(cardContent, [], caster, "fire", []);

            const [zone] = sequencesPlaying(visualEffectData.generics.range.fire);
            expect(zone.atLocation).toHaveBeenCalledWith({x: 10, y: 20});
            const [shield] = sequencesPlaying(SHIELD);
            expect(shield.atLocation).toHaveBeenCalledWith(caster);
        });

        it("carte sans cible -> le visuel de la carte joué une seule fois, sans doublon générique", async () => {
            const cardContent = {maxReach: 0, targetType: "Default",
                visual: {path: SHIELD, onTarget: false, onCaster: true}};

            await Fx.handleSpecialEffect(cardContent, [], caster, null, []);

            expect(globalThis.Sequence).toHaveBeenCalledTimes(1);
            const [shield] = sequencesPlaying(SHIELD);
            expect(shield.atLocation).toHaveBeenCalledWith(caster);
        });

        it("case cochée sans visuel personnalisé -> sans effet, la cible garde le visuel générique", async () => {
            const cardContent = {damage: "1d6", maxReach: 1, targetType: "Default",
                visual: {path: "", onTarget: false, onCaster: true}};

            await Fx.handleSpecialEffect(cardContent, [], caster, "fire", [target]);

            expect(globalThis.Sequence).toHaveBeenCalledTimes(1);
            const [impact] = sequencesPlaying(visualEffectData.generics.melee.fire);
            expect(impact.atLocation).toHaveBeenCalledWith(target);
        });

        it("sans JB2A -> aucun visuel sur le lanceur, le clignotement de la cible reste joué", async () => {
            game.modules.delete("JB2A_DnD5e");
            const cardContent = {damage: "1d6", maxReach: 1, targetType: "Default",
                visual: {path: SHIELD, onTarget: false, onCaster: true}};

            await Fx.handleSpecialEffect(cardContent, [], caster, "fire", [target]);

            const instances = globalThis.Sequence.mock.results.map(result => result.value);
            expect(instances.every(seq => seq.file.mock.calls.length === 0)).toBe(true);
            expect(instances.some(seq => seq.thenDo.mock.calls.length > 0)).toBe(true);
        });

        it("préchargement -> le visuel de la carte ET le visuel générique des cibles", () => {
            globalThis.Sequencer = {Preloader: {preloadForClients: vi.fn()}};
            const cardContent = {damage: "1d6", maxReach: 1, targetType: "Default",
                visual: {path: SHIELD, onTarget: false, onCaster: true}};

            Fx.preloadEffectAssets(cardContent, "fire");

            const preloaded = globalThis.Sequencer.Preloader.preloadForClients.mock.calls.map(call => call[0]);
            expect(preloaded).toEqual([SHIELD, visualEffectData.generics.melee.fire]);
        });

        it("préchargement d'une carte ordinaire -> son seul visuel", () => {
            globalThis.Sequencer = {Preloader: {preloadForClients: vi.fn()}};

            Fx.preloadEffectAssets({damage: "1d6", maxReach: 1, visual: {path: SHIELD, onCaster: false}}, "fire");

            const preloaded = globalThis.Sequencer.Preloader.preloadForClients.mock.calls.map(call => call[0]);
            expect(preloaded).toEqual([SHIELD]);
        });
    });

    describe("effets de zone (_createSequenceForZone / _createTargetFeedback)", () => {

        beforeEach(() => {
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
        });

        it("cercle -> effet à l'emplacement de la zone, taille = diamètre en cases", () => {
            Fx._createSequenceForZone("file.webm", {type: "circle", x: 300, y: 400, size: 6});

            const seq = globalThis.Sequence.mock.results[0].value;
            expect(seq.atLocation).toHaveBeenCalledWith({x: 300, y: 400});
            expect(seq.size).toHaveBeenCalledWith(6, {gridUnits: true});
            expect(seq.play).toHaveBeenCalled();
        });

        it("rectangle -> taille largeur/hauteur en cases et rotation inversée", () => {
            Fx._createSequenceForZone("file.webm", {type: "rectangle", x: 150, y: 150, width: 3, height: 2, rotation: 45});

            const seq = globalThis.Sequence.mock.results[0].value;
            expect(seq.size).toHaveBeenCalledWith({width: 3, height: 2}, {gridUnits: true});
            expect(seq.rotate).toHaveBeenCalledWith(-45);
        });

        it("ligne/cône -> étiré de l'origine vers le point d'arrivée", () => {
            Fx._createSequenceForZone("file.webm", {type: "line", x: 0, y: 0, endX: 200, endY: 0});

            const seq = globalThis.Sequence.mock.results[0].value;
            expect(seq.atLocation).toHaveBeenCalledWith({x: 0, y: 0});
            expect(seq.stretchTo).toHaveBeenCalledWith({x: 200, y: 0});
            expect(seq.size).not.toHaveBeenCalled();
        });

        it("handleSpecialEffect avec zonePlacement -> branche zone, même sans cible (zone sur du vide)", async () => {
            const cardContent = {damage: "1d6", maxReach: 6, targetType: "Zone",
                zonePlacement: {type: "circle", x: 10, y: 20, size: 2}};

            await Fx.handleSpecialEffect(cardContent, [], {actorId: "userCharacterId"}, "fire");

            const instances = globalThis.Sequence.mock.results.map(r => r.value);
            expect(instances.some(seq => seq.atLocation.mock.calls.some(c => c[0]?.x === 10 && c[0]?.y === 20))).toBe(true);
            expect(instances.some(seq => seq.stretchTo.mock.calls.length > 0)).toBe(false);
        });

        it("_createTargetFeedback : dégâts non esquivés -> clignotement joué sur la cible", () => {
            const target = {id: "t1", document: {uuid: "Scene.s1.Token.t1"}};

            Fx._createTargetFeedback(target, {damage: "1d6"}, false);

            const seq = globalThis.Sequence.mock.results[0].value;
            expect(seq.thenDo).toHaveBeenCalled();
            expect(seq.animation).not.toHaveBeenCalled();
            expect(seq.play).toHaveBeenCalled();
        });

        it("_createTargetFeedback : esquive -> effet et son d'esquive sur la cible", () => {
            const target = {id: "t1"};

            Fx._createTargetFeedback(target, {damage: "1d6"}, true);

            const seq = globalThis.Sequence.mock.results[0].value;
            expect(seq.file).toHaveBeenCalledWith(visualEffectData.generics.other.evasion);
            expect(seq.thenDo).not.toHaveBeenCalled();
        });

        it("_createTargetFeedback : ni dégâts ni esquive -> aucune séquence", () => {
            Fx._createTargetFeedback({id: "t1"}, {heal: "1d4"}, false);

            expect(globalThis.Sequence).not.toHaveBeenCalled();
        });
    });

    describe("effet le long d'un tracé (cardContent.trace)", () => {

        const BEAM = "jb2a.energy_beam.normal.blue.01";
        const caster = {id: "arbre"};
        const hero = {id: "heros", document: {uuid: "Scene.s1.Token.heros"}};
        const squire = {id: "ecuyer", document: {uuid: "Scene.s1.Token.ecuyer"}};
        // Le trait du tir, puis les deux que renvoie un miroir posé en (850, 550).
        const segments = [
            {x: 550, y: 550, endX: 1450, endY: 550, delay: 0},
            {x: 850, y: 550, endX: 850, endY: 1250, delay: 250},
            {x: 850, y: 550, endX: 850, endY: 50, delay: 250}
        ];

        /** Les séquences jouées qui étirent un visuel, dans l'ordre. */
        const stretched = () => globalThis.Sequence.mock.results.map(result => result.value)
            .filter(seq => seq.stretchTo.mock.calls.length > 0);

        beforeEach(() => {
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
        });

        afterEach(() => {
            delete globalThis.Sequencer;
        });

        it("_traceSegments écarte ce qui ne se lit pas : point manquant, segment de longueur nulle", () => {
            const kept = {x: 0, y: 0, endX: 100, endY: 0};

            expect(Fx._traceSegments({segments: [kept, {x: 0, y: 0, endX: "100", endY: 0}, {x: 5, y: 5, endX: 5, endY: 5},
                null, {x: 0, y: 0}]})).toEqual([kept]);
            expect(Fx._traceSegments(null)).toEqual([]);
            expect(Fx._traceSegments({segments: "ligne"})).toEqual([]);
        });

        it("un segment -> le visuel part de son début et s'étire jusqu'à sa fin, après son délai", () => {
            Fx._createSequencesForTrace(BEAM, {segments});

            const [shot, south, north] = stretched();
            expect(shot.file).toHaveBeenCalledWith(BEAM);
            expect(shot.atLocation).toHaveBeenCalledWith({x: 550, y: 550});
            expect(shot.stretchTo).toHaveBeenCalledWith({x: 1450, y: 550});
            expect(shot.delay).not.toHaveBeenCalled();
            expect(south.atLocation).toHaveBeenCalledWith({x: 850, y: 550});
            expect(south.stretchTo).toHaveBeenCalledWith({x: 850, y: 1250});
            expect(south.delay).toHaveBeenCalledWith(250);
            expect(north.stretchTo).toHaveBeenCalledWith({x: 850, y: 50});
            expect([shot, south, north].every(seq => seq.play.mock.calls.length === 1)).toBe(true);
        });

        it("handleSpecialEffect -> un visuel par segment, jamais du lanceur vers la cible", async () => {
            const cardContent = {damage: "3d8", maxReach: 24, trace: {file: BEAM, segments}};

            await Fx.handleSpecialEffect(cardContent, [{targetTokenId: "heros", value: 9}], caster, "radiant", [hero]);

            const beams = stretched();
            expect(beams).toHaveLength(3);
            expect(beams.every(seq => seq.file.mock.calls[0][0] === BEAM)).toBe(true);
            expect(beams.some(seq => seq.atLocation.mock.calls.some(call => call[0] === caster))).toBe(false);
            expect(beams.some(seq => seq.stretchTo.mock.calls.some(call => call[0] === hero))).toBe(false);
        });

        it("sans visuel nommé -> le visuel À DISTANCE du type de dégâts, même pour une portée de mêlée", async () => {
            await Fx.handleSpecialEffect({damage: "2d6", maxReach: 1, trace: {segments}}, [], caster, "piercing", [hero]);

            expect(stretched().every(seq => seq.file.mock.calls[0][0] === visualEffectData.generics.range.piercing))
                .toBe(true);
        });

        it("type de dégâts inconnu -> le visuel à distance par défaut", () => {
            expect(Fx._getTraceFile({trace: {segments}}, "inconnu")).toBe(visualEffectData.generics.range.default);
            expect(Fx._getTraceFile({trace: {segments}}, undefined)).toBe(visualEffectData.generics.range.default);
        });

        it("une cible touchée deux fois garde ses deux issues : une esquive ET un coup reçu", async () => {
            const cardContent = {damage: "3d8", maxReach: 24, trace: {file: BEAM, segments}};
            const results = [
                {targetTokenId: "heros", evasion: true},
                {targetTokenId: "ecuyer", value: 7},
                {targetTokenId: "heros", value: 9}
            ];

            await Fx.handleSpecialEffect(cardContent, results, caster, "radiant", [hero, squire, hero]);

            const feedback = globalThis.Sequence.mock.results.map(result => result.value)
                .filter(seq => seq.stretchTo.mock.calls.length === 0);
            // Le héros : une esquive (son effet) puis un clignotement ; l'écuyer : un clignotement.
            expect(feedback.filter(seq => seq.file.mock.calls.some(call => call[0] === visualEffectData.generics.other.evasion)))
                .toHaveLength(1);
            expect(feedback.filter(seq => seq.thenDo.mock.calls.length > 0)).toHaveLength(2);
        });

        it("sans JB2A -> aucun trait, le clignotement des cibles reste joué", async () => {
            game.modules.delete("JB2A_DnD5e");
            const cardContent = {damage: "3d8", maxReach: 24, trace: {file: BEAM, segments}};

            await Fx.handleSpecialEffect(cardContent, [{targetTokenId: "heros", value: 9}], caster, "radiant", [hero]);

            const instances = globalThis.Sequence.mock.results.map(result => result.value);
            expect(stretched()).toHaveLength(0);
            expect(instances.some(seq => seq.thenDo.mock.calls.length > 0)).toBe(true);
        });

        it("un tracé illisible -> l'effet ordinaire, du lanceur vers la cible", async () => {
            const cardContent = {damage: "3d8", maxReach: 24, trace: {file: BEAM, segments: [{x: 1}]}};

            await Fx.handleSpecialEffect(cardContent, [], caster, "radiant", [hero]);

            const [toTarget] = stretched();
            expect(toTarget.atLocation).toHaveBeenCalledWith(caster);
            expect(toTarget.stretchTo).toHaveBeenCalledWith(hero);
        });

        it("préchargement -> le visuel du tracé", () => {
            globalThis.Sequencer = {Preloader: {preloadForClients: vi.fn()}};

            Fx.preloadEffectAssets({damage: "3d8", maxReach: 24, trace: {file: BEAM, segments}}, "radiant");

            expect(globalThis.Sequencer.Preloader.preloadForClients.mock.calls.map(call => call[0])).toEqual([BEAM]);
        });

        it("un tracé figé à l'usage ne sert qu'une résolution", () => {
            const activity = {uuid: "Actor.a1.Item.i1.Activity.rayon"};
            const trace = {file: BEAM, segments};

            Fx.rememberTraceFor(activity, trace);

            expect(Fx.consumeTraceFor(activity)).toBe(trace);
            expect(Fx.consumeTraceFor(activity)).toBeNull();
        });

        it("un usage sans tracé jouable efface celui de l'usage précédent", () => {
            const activity = {uuid: "Actor.a1.Item.i1.Activity.rayon"};

            Fx.rememberTraceFor(activity, {file: BEAM, segments});
            Fx.rememberTraceFor(activity, {file: BEAM, segments: []});

            expect(Fx.consumeTraceFor(activity)).toBeNull();
        });
    });

    describe("effets sans JB2A (UTIL-02)", () => {

        beforeEach(() => {
            game.modules.set("sequencer", {active: true});
            game.modules.delete("JB2A_DnD5e");
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
        });

        it("dégâts sur une cible -> pas de visuel, mais le clignotement est joué", async () => {
            const cardContent = {damage: "1d6", maxReach: 5, targetType: "Default"};

            await Fx.handleSpecialEffect(cardContent, [], {actorId: "userCharacterId"}, "fire");

            const instances = globalThis.Sequence.mock.results.map(r => r.value);
            expect(instances.every(seq => seq.file.mock.calls.length === 0)).toBe(true);
            expect(instances.some(seq => seq.thenDo.mock.calls.length > 0)).toBe(true);
        });

        it("esquive -> pas de visuel, mais le son d'esquive est joué", () => {
            Fx._createTargetFeedback({id: "t1"}, {damage: "1d6"}, true);

            const seq = globalThis.Sequence.mock.results[0].value;
            expect(seq.effect).not.toHaveBeenCalled();
            expect(seq.file).toHaveBeenCalledWith("modules/fq-card-engine/sounds/evasion/1.mp3");
        });

        it("critique -> aucune séquence de critique construite", async () => {
            const cardContent = {damage: "1d6", maxReach: 0, targetType: "Default"};
            const resultArray = [{targetTokenId: "token1", critical: true}];

            await Fx.handleSpecialEffect(cardContent, resultArray, {actorId: "userCharacterId"}, "fire");

            expect(globalThis.Sequence).not.toHaveBeenCalled();
        });
    });

    describe("clignotement de dégâts (getBlinkAnimation / blinkToken)", () => {

        beforeEach(() => {
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
        });

        afterEach(() => {
            delete globalThis.fromUuidSync;
        });

        it("n'anime aucune opacité via Sequencer : le document du token reste intact", () => {
            const seq = new globalThis.Sequence();

            Fx.getBlinkAnimation(seq, {id: "t1", document: {uuid: "Scene.s1.Token.t1"}}, 100, 3);

            // `animation().on(token)` écrirait l'opacité sur le document du token :
            // c'est précisément ce qui laissait des tokens estompés en base.
            expect(seq.animation).not.toHaveBeenCalled();
            expect(seq.opacity).not.toHaveBeenCalled();
            expect(seq.wait).toHaveBeenCalledWith(3 * (100 + Fx.BLINK_STEP_DURATION));
        });

        it("diffuse le clignotement à tous les clients, par uuid", () => {
            const seq = new globalThis.Sequence();

            Fx.getBlinkAnimation(seq, {id: "t1", document: {uuid: "Scene.s1.Token.t1"}}, 100, 8);
            seq.thenDo.mock.calls.at(-1)[0]();

            expect(socket.executeForEveryone)
                .toHaveBeenCalledWith("blinkToken", "Scene.s1.Token.t1", 100, 8);
        });

        it("blinkToken : l'opacité bat sans jamais s'annuler et revient à son repos", async () => {
            vi.useFakeTimers();
            const opacities = [];
            let alpha = 1;
            const mesh = {};
            Object.defineProperty(mesh, "alpha", {
                get: () => alpha,
                set: value => {
                    alpha = value;
                    opacities.push(value);
                }
            });
            const placeable = {alpha: 1, mesh, document: {alpha: 1}};
            globalThis.fromUuidSync = vi.fn(() => ({object: placeable}));

            const blink = Fx.blinkToken("Scene.s1.Token.t1", 100, 2);
            await vi.advanceTimersByTimeAsync(2 * (100 + Fx.BLINK_STEP_DURATION) + Fx.BLINK_FRAME_DURATION);
            await blink;

            expect(opacities.length).toBeGreaterThan(0);
            expect(Math.min(...opacities)).toBeGreaterThanOrEqual(Fx.BLINK_MIN_OPACITY - 0.001);
            expect(alpha).toBe(1);
        });

        it("blinkToken : un token absent du canvas ne jette pas", async () => {
            globalThis.fromUuidSync = vi.fn(() => null);

            await expect(Fx.blinkToken("Scene.s1.Token.absent", 100, 2)).resolves.toBeUndefined();
        });

        it("restoreTokenOpacity : rend l'opacité du document, pas un 1 d'office", () => {
            const placeable = {alpha: 0.15, mesh: {alpha: 0.15}, document: {alpha: 0.5}};

            Fx.restoreTokenOpacity(placeable);

            expect(placeable.alpha).toBe(0.5);
            expect(placeable.mesh.alpha).toBe(0.5);
        });

        it("restoreTokenOpacity : accepte un document de token et ignore un placeable détruit", () => {
            const placeable = {alpha: 0.15, mesh: {alpha: 0.15}};

            Fx.restoreTokenOpacity({object: placeable});
            expect(placeable.alpha).toBe(1);

            const destroyed = {alpha: 0.15, destroyed: true, mesh: {alpha: 0.15}};
            Fx.restoreTokenOpacity(destroyed);
            expect(destroyed.alpha).toBe(0.15);

            expect(() => Fx.restoreTokenOpacity(null)).not.toThrow();
        });
    });

    describe("handleSpecialEffect - Sequencer ABSENT (UTIL-01)", () => {
        it("module inactif et Sequence non défini -> ne jette pas", async () => {
            expect(globalThis.Sequence).toBeUndefined();
            expect(game.modules.get("sequencer")?.active).toBeFalsy();

            const cardContent = {sound: "beep.mp3"};

            await expect(Fx.handleSpecialEffect(cardContent, [], {}, null)).resolves.toBeUndefined();
        });

        it("joue le son via foundry.audio.AudioHelper.play après 200ms", async () => {
            vi.useFakeTimers();
            const cardContent = {sound: "beep.mp3"};

            await Fx.handleSpecialEffect(cardContent, [], {}, null);
            expect(foundry.audio.AudioHelper.play).not.toHaveBeenCalled();

            vi.advanceTimersByTime(200);

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledWith(
                expect.objectContaining({src: "modules/fq-card-engine/sounds/beep.mp3"}),
                true
            );
        });
    });

    describe("accent du coup critique", () => {
        const ACCENT = "modules/fq-card-engine/sounds/" + soundEffectData.critical;
        const CARD_SOUND = "modules/fq-card-engine/sounds/beep.mp3";

        /**
         * @returns {Array[]} Les lectures de l'accent parmi les sons joués.
         */
        function accents() {
            return foundry.audio.AudioHelper.play.mock.calls
                .filter(([data]) => data.src === ACCENT && data.volume === Fx.CRITICAL_VOLUME);
        }

        beforeEach(() => {
            vi.useFakeTimers();
        });

        it("un coup critique fait entendre son accent par-dessus le son de la carte, à toute la table", async () => {
            const resultArray = [{targetTokenId: "token1", critical: {multiplier: 2}}];

            await Fx.handleSpecialEffect({sound: "beep.mp3"}, resultArray, {}, null);
            expect(foundry.audio.AudioHelper.play).not.toHaveBeenCalled();

            vi.advanceTimersByTime(200);

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(2);
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledWith(
                expect.objectContaining({src: CARD_SOUND, volume: Fx.CARD_VOLUME}), true);
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledWith(
                {src: ACCENT, volume: Fx.CRITICAL_VOLUME, autoplay: true, loop: false}, true);
        });

        it("il souligne le son de la carte sans le couvrir", () => {
            expect(Fx.CRITICAL_VOLUME).toBeGreaterThan(0);
            expect(Fx.CRITICAL_VOLUME).toBeLessThan(Fx.CARD_VOLUME);
        });

        it("plusieurs cibles touchées en critique : un seul accent", async () => {
            const resultArray = [
                {targetTokenId: "token1", critical: true},
                {targetTokenId: "token2", critical: true},
                {targetTokenId: "token3", critical: false}
            ];

            await Fx.handleSpecialEffect({sound: "beep.mp3"}, resultArray, {}, null);
            vi.advanceTimersByTime(200);

            expect(accents()).toHaveLength(1);
        });

        it.each([
            ["aucun résultat", []],
            ["un coup ordinaire", [{targetTokenId: "token1", critical: false}]],
            ["un critique absent du résultat", [{targetTokenId: "token1", critical: null}]],
            ["une esquive", [{targetTokenId: "token1", evasion: true}]]
        ])("%s : pas d'accent, le son de la carte seul", async (_label, resultArray) => {
            await Fx.handleSpecialEffect({sound: "beep.mp3"}, resultArray, {}, null);
            vi.advanceTimersByTime(200);

            expect(accents()).toHaveLength(0);
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(1);
        });

        it("un critique sur une carte sans son se fait entendre quand même", async () => {
            await Fx.handleSpecialEffect({}, [{targetTokenId: "token1", critical: true}], {}, null);
            vi.advanceTimersByTime(200);

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(1);
            expect(accents()).toHaveLength(1);
        });

        it("sans résultats transmis, ne lève rien et ne joue pas d'accent", async () => {
            await expect(Fx.handleSpecialEffect({sound: "beep.mp3"}, undefined, {}, null)).resolves.toBeUndefined();
            vi.advanceTimersByTime(200);

            expect(accents()).toHaveLength(0);
        });

        it("avec Sequencer aussi : l'accent ne dépend pas du visuel du critique", async () => {
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
            const cardContent = {damage: "1d6", maxReach: 5, targetType: "Default"};

            await Fx.handleSpecialEffect(cardContent, [{targetTokenId: "token1", evasion: false, critical: true}],
                {actorId: "userCharacterId"}, "fire");
            vi.advanceTimersByTime(200);

            expect(accents()).toHaveLength(1);
        });
    });

    describe("habillage d'un tic (playTick)", () => {
        const SOUND = "modules/fq-card-engine/sounds/poison/2.mp3";
        const TOKEN_UUID = "Scene.s.Token.t";
        let pickSound;
        let placeable;
        let token;

        beforeEach(() => {
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
            pickSound = vi.spyOn(ObjectUtils, "getRandomFileFromFolder").mockResolvedValue(SOUND);
            token = {uuid: TOKEN_UUID, hidden: false};
            placeable = {document: token};
            token.object = placeable;
        });

        afterEach(() => {
            pickSound.mockRestore();
        });

        /**
         * La première séquence que le tic a construite.
         *
         * @returns {object|undefined} Le stub de séquence, s'il y en a un.
         */
        function sequence() {
            return globalThis.Sequence.mock.results[0]?.value;
        }

        it("dégâts : l'impact de l'élément sur le jeton, à son échelle, son plus bas et clignotement court", async () => {
            await Fx.playTick(token, {element: "poison"});

            expect(sequence().file).toHaveBeenCalledWith(visualEffectData.generics.melee.poison);
            expect(sequence().atLocation).toHaveBeenCalledWith(placeable);
            expect(sequence().scaleToObject).toHaveBeenCalledWith(Fx.TICK_SCALE);
            expect(sequence().play).toHaveBeenCalledTimes(1);
            expect(socket.executeForEveryone).toHaveBeenCalledWith("blinkToken", TOKEN_UUID, 100, Fx.TICK_BLINKS);
            expect(pickSound).toHaveBeenCalledWith("modules/fq-card-engine/sounds/poison");
            expect(foundry.audio.AudioHelper.play)
                .toHaveBeenCalledWith(expect.objectContaining({src: SOUND, volume: Fx.TICK_VOLUME}), true);
        });

        it("un élément physique saigne au lieu de montrer une arme", async () => {
            await Fx.playTick(token, {element: "slashing"});

            expect(sequence().file).toHaveBeenCalledWith(visualEffectData.generics.tick.slashing);
            expect(sequence().file).not.toHaveBeenCalledWith(visualEffectData.generics.melee.slashing);
            expect(pickSound).toHaveBeenCalledWith("modules/fq-card-engine/sounds/slashing");
        });

        it("sans élément, ou d'un élément inconnu du moteur : l'habillage par défaut", async () => {
            await Fx.playTick(token, {element: null});
            await Fx.playTick(token, {element: "toString"});

            const files = globalThis.Sequence.mock.results.map(result => result.value.file.mock.calls[0][0]);
            expect(files).toEqual([visualEffectData.generics.melee.default, visualEffectData.generics.melee.default]);
            expect(pickSound.mock.calls).toEqual([
                ["modules/fq-card-engine/sounds/default"],
                ["modules/fq-card-engine/sounds/default"]
            ]);
        });

        it("soin : le visuel et le son de soin, sans clignotement", async () => {
            await Fx.playTick(token, {element: "fire", heal: true});

            expect(sequence().file).toHaveBeenCalledWith(visualEffectData.generics.other.heal);
            expect(pickSound).toHaveBeenCalledWith("modules/fq-card-engine/sounds/heal");
            expect(socket.executeForEveryone).not.toHaveBeenCalled();
        });

        it("accepte aussi le jeton du canvas", async () => {
            await Fx.playTick(placeable, {element: "fire"});

            expect(sequence().atLocation).toHaveBeenCalledWith(placeable);
            expect(socket.executeForEveryone).toHaveBeenCalledWith("blinkToken", TOKEN_UUID, 100, Fx.TICK_BLINKS);
        });

        it("jeton d'une scène que ce client n'affiche pas : pas de visuel, le son et le clignotement partent", async () => {
            token.object = null;

            await Fx.playTick(token, {element: "fire"});

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expect(socket.executeForEveryone).toHaveBeenCalledWith("blinkToken", TOKEN_UUID, 100, Fx.TICK_BLINKS);
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(1);
        });

        it("sans Sequencer ou sans JB2A : pas de visuel, le son reste", async () => {
            game.modules.delete("sequencer");
            await Fx.playTick(token, {element: "fire"});

            game.modules.set("sequencer", {active: true});
            game.modules.delete("JB2A_DnD5e");
            await Fx.playTick(token, {element: "fire"});

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(2);
        });

        it("un jeton caché aux joueurs n'a aucun habillage : rien ne trahit sa place", async () => {
            token.hidden = true;

            await Fx.playTick(token, {element: "fire"});
            await Fx.playTick(placeable, {element: "fire"});

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expect(socket.executeForEveryone).not.toHaveBeenCalled();
            expect(pickSound).not.toHaveBeenCalled();
            expect(foundry.audio.AudioHelper.play).not.toHaveBeenCalled();
        });

        it("sans jeton : seul le son est joué", async () => {
            await expect(Fx.playTick(null, {element: "fire"})).resolves.toBeUndefined();

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(1);
        });

        it("dossier de sons vide : aucun son, sans erreur", async () => {
            pickSound.mockResolvedValue(null);

            await Fx.playTick(token, {element: "fire"});

            expect(foundry.audio.AudioHelper.play).not.toHaveBeenCalled();
        });

        it("ne lève jamais : une animation qui échoue n'interrompt pas le tour", async () => {
            const logged = vi.spyOn(console, "error").mockImplementation(() => {});
            globalThis.Sequence = vi.fn(() => {
                throw new Error("Sequencer en panne");
            });

            await expect(Fx.playTick(token, {element: "fire"})).resolves.toBeUndefined();

            expect(logged).toHaveBeenCalled();
            logged.mockRestore();
        });
    });

    describe("habillage d'une chute (playDefeat)", () => {
        const SOUNDS = "modules/fq-card-engine/sounds/";
        const TOKEN_UUID = "Scene.s.Token.t";
        let pickSound;
        let placeable;
        let token;

        beforeEach(() => {
            game.modules.set("sequencer", {active: true});
            globalThis.Sequence = vi.fn().mockImplementation(function () {
                return makeChainableSequence();
            });
            pickSound = vi.spyOn(ObjectUtils, "getRandomFileFromFolder").mockResolvedValue(null);
            token = {uuid: TOKEN_UUID, hidden: false, width: 1, height: 1};
            placeable = {document: token, center: {x: 150, y: 250}};
            token.object = placeable;
        });

        afterEach(() => {
            pickSound.mockRestore();
            delete globalThis.fromUuidSync;
        });

        /**
         * La première séquence que la chute a construite.
         *
         * @returns {object|undefined} Le stub de séquence, s'il y en a un.
         */
        function sequence() {
            return globalThis.Sequence.mock.results[0]?.value;
        }

        /**
         * Vérifie qu'aucun son de chute n'a été joué. Le son de chute et lui
         * seul : la lecture audio est une doublure partagée, et un son parti
         * en retard d'un autre test n'a rien à dire ici.
         *
         * @returns {void}
         */
        function expectNoDefeatSound() {
            const played = foundry.audio.AudioHelper.play.mock.calls.map(([sound]) => sound?.src);

            expect(played.filter(src => String(src).startsWith(SOUNDS + "generic/"))).toEqual([]);
        }

        it("sbire : un anneau de fumée là où il se tenait, le fondu demandé à tous, et son souffle", async () => {
            await Fx.playDefeat(token, {minion: true, vanish: true});

            expect(sequence().file).toHaveBeenCalledWith(visualEffectData.generics.defeat.minion);
            expect(sequence().atLocation).toHaveBeenCalledWith({x: 150, y: 250});
            expect(sequence().size).toHaveBeenCalledWith(Fx.DEFEAT_SCALE, {gridUnits: true});
            expect(sequence().play).toHaveBeenCalledTimes(1);
            expect(socket.executeForEveryone).toHaveBeenCalledWith("vanishToken", TOKEN_UUID);
            // Un fichier précis, jamais un tirage dans un dossier.
            expect(pickSound).not.toHaveBeenCalled();
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledWith(
                expect.objectContaining({src: SOUNDS + "generic/minion_falling.mp3", volume: Fx.DEFEAT_VOLUME}), true);
        });

        it("le visuel désigne un point, jamais le jeton : il survit à sa suppression", async () => {
            await Fx.playDefeat(token, {minion: true, vanish: true});

            expect(sequence().atLocation).not.toHaveBeenCalledWith(placeable);
            expect(sequence().atLocation).not.toHaveBeenCalledWith(token);
        });

        it("PNJ dont le corps reste : l'éclaboussure et son son, mais le jeton ne s'efface pas", async () => {
            await Fx.playDefeat(token);

            expect(sequence().file).toHaveBeenCalledWith(visualEffectData.generics.defeat.npc);
            expect(pickSound).not.toHaveBeenCalled();
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledWith(
                expect.objectContaining({src: SOUNDS + "generic/npc_falling.mp3", volume: Fx.DEFEAT_VOLUME}), true);
            expect(socket.executeForEveryone).not.toHaveBeenCalled();
        });

        it("le visuel suit la taille du jeton", async () => {
            token.width = 2;
            token.height = 3;

            await Fx.playDefeat(token, {vanish: true});

            expect(sequence().size).toHaveBeenCalledWith(3 * Fx.DEFEAT_SCALE, {gridUnits: true});
        });

        it("accepte aussi le jeton du canvas", async () => {
            await Fx.playDefeat(placeable, {minion: true, vanish: true});

            expect(sequence().atLocation).toHaveBeenCalledWith({x: 150, y: 250});
            expect(socket.executeForEveryone).toHaveBeenCalledWith("vanishToken", TOKEN_UUID);
        });

        it("jeton d'une scène que ce client n'affiche pas : pas de visuel, le fondu et le son partent", async () => {
            token.object = null;

            await Fx.playDefeat(token, {minion: true, vanish: true});

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expect(socket.executeForEveryone).toHaveBeenCalledWith("vanishToken", TOKEN_UUID);
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(1);
        });

        it("sans Sequencer ou sans JB2A : pas de visuel, le fondu et le son restent", async () => {
            game.modules.delete("sequencer");
            await Fx.playDefeat(token, {minion: true, vanish: true});

            game.modules.set("sequencer", {active: true});
            game.modules.delete("JB2A_DnD5e");
            await Fx.playDefeat(token, {minion: true, vanish: true});

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expect(socket.executeForEveryone).toHaveBeenCalledTimes(2);
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(2);
        });

        it("un jeton caché aux joueurs n'a aucun habillage : rien ne trahit sa place", async () => {
            token.hidden = true;

            await Fx.playDefeat(token, {minion: true, vanish: true});
            await Fx.playDefeat(placeable, {minion: true, vanish: true});

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expect(socket.executeForEveryone).not.toHaveBeenCalled();
            expectNoDefeatSound();
        });

        it("un jeton qui s'efface déjà n'est pas habillé une seconde fois", async () => {
            vi.useFakeTimers();
            globalThis.fromUuidSync = vi.fn(() => token);
            Fx.vanishToken(TOKEN_UUID);
            await vi.advanceTimersByTimeAsync(Fx.VANISH_DELAY);

            await Fx.playDefeat(token, {minion: true});

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expectNoDefeatSound();
        });

        it("sans jeton : rien n'est joué, sans erreur", async () => {
            await expect(Fx.playDefeat(null, {minion: true, vanish: true})).resolves.toBeUndefined();

            expect(globalThis.Sequence).not.toHaveBeenCalled();
            expect(foundry.audio.AudioHelper.play).not.toHaveBeenCalled();
        });

        it("ne lève jamais : une animation qui échoue ne retient pas le combattant", async () => {
            const logged = vi.spyOn(console, "error").mockImplementation(() => {});
            globalThis.Sequence = vi.fn(() => {
                throw new Error("Sequencer en panne");
            });

            await expect(Fx.playDefeat(token, {minion: true, vanish: true})).resolves.toBeUndefined();

            expect(logged).toHaveBeenCalled();
            logged.mockRestore();
        });
    });

    describe("fondu d'un jeton qui tombe (vanishToken)", () => {
        const TOKEN_UUID = "Scene.s.Token.t";
        const FADED = Fx.VANISH_DELAY + Fx.VANISH_DURATION + Fx.BLINK_FRAME_DURATION;
        let opacities;
        let placeable;

        beforeEach(() => {
            vi.useFakeTimers();
            opacities = [];
            let alpha = 1;
            const mesh = {};
            Object.defineProperty(mesh, "alpha", {
                get: () => alpha,
                set: value => {
                    alpha = value;
                    opacities.push(value);
                }
            });
            placeable = {alpha: 1, mesh, document: {alpha: 1}};
            globalThis.fromUuidSync = vi.fn(() => ({object: placeable}));
        });

        afterEach(() => {
            delete globalThis.fromUuidSync;
        });

        it("laisse voir le coup porter, puis efface le jeton jusqu'à l'invisible", async () => {
            Fx.vanishToken(TOKEN_UUID);

            await vi.advanceTimersByTimeAsync(Fx.VANISH_DELAY - 1);
            expect(placeable.mesh.alpha).toBe(1);

            await vi.advanceTimersByTimeAsync(Fx.VANISH_DURATION / 2);
            expect(placeable.mesh.alpha).toBeGreaterThan(0);
            expect(placeable.mesh.alpha).toBeLessThan(1);

            await vi.advanceTimersByTimeAsync(Fx.VANISH_DURATION);
            expect(placeable.mesh.alpha).toBe(0);
            expect(placeable.alpha).toBe(0);
        });

        it("tient le jeton invisible jusqu'à sa suppression, même si Foundry le rafraîchit", async () => {
            const vanish = Fx.vanishToken(TOKEN_UUID);
            await vi.advanceTimersByTimeAsync(FADED);

            // Le changement de tour qui précède la suppression rafraîchit le jeton.
            placeable.alpha = 1;
            placeable.mesh.alpha = 1;
            await vi.advanceTimersByTimeAsync(Fx.BLINK_FRAME_DURATION);
            expect(placeable.mesh.alpha).toBe(0);

            placeable.destroyed = true;
            await vi.advanceTimersByTimeAsync(Fx.BLINK_FRAME_DURATION);
            await expect(vanish).resolves.toBeUndefined();
            expect(placeable.mesh.alpha).toBe(0);
        });

        it("rend son opacité au jeton que personne n'a finalement supprimé", async () => {
            placeable.document.alpha = 0.5;

            const vanish = Fx.vanishToken(TOKEN_UUID);
            await vi.advanceTimersByTimeAsync(FADED + Fx.VANISH_HOLD + Fx.BLINK_FRAME_DURATION);
            await vanish;

            expect(placeable.mesh.alpha).toBe(0.5);
            expect(placeable.alpha).toBe(0.5);
        });

        it("prend la main sur le clignotement du coup fatal : l'opacité ne remonte plus", async () => {
            const blink = Fx.blinkToken(TOKEN_UUID, 100, 8);
            Fx.vanishToken(TOKEN_UUID);

            await vi.advanceTimersByTimeAsync(Fx.VANISH_DELAY + Fx.BLINK_FRAME_DURATION);
            opacities.length = 0;
            await vi.advanceTimersByTimeAsync(Fx.VANISH_DURATION);
            await blink;

            expect(opacities.length).toBeGreaterThan(0);
            expect(opacities).toEqual([...opacities].sort((a, b) => b - a));
            expect(placeable.mesh.alpha).toBe(0);
        });

        it("part de l'opacité de repos, même pris au creux d'un battement", async () => {
            Fx.blinkToken(TOKEN_UUID, 100, 8);
            Fx.vanishToken(TOKEN_UUID);

            await vi.advanceTimersByTimeAsync(Fx.VANISH_DELAY);

            expect(placeable.mesh.alpha).toBe(1);
        });

        it("un second fondu demandé pour le même jeton ne relance rien", async () => {
            Fx.vanishToken(TOKEN_UUID);
            await vi.advanceTimersByTimeAsync(Fx.VANISH_DELAY + Fx.VANISH_DURATION / 2);
            const halfway = placeable.mesh.alpha;

            await expect(Fx.vanishToken(TOKEN_UUID)).resolves.toBeUndefined();

            expect(placeable.mesh.alpha).toBe(halfway);
        });

        it("un jeton absent du canvas ne jette pas", async () => {
            globalThis.fromUuidSync = vi.fn(() => null);

            await expect(Fx.vanishToken("Scene.s.Token.absent")).resolves.toBeUndefined();
        });

        it("sans socketlib ni uuid, le fondu se joue au moins sur ce client", async () => {
            Fx.broadcastVanish(placeable);
            await vi.advanceTimersByTimeAsync(FADED);

            expect(socket.executeForEveryone).not.toHaveBeenCalled();
            expect(placeable.mesh.alpha).toBe(0);
        });
    });

    describe("import des macros de compendium", () => {

        const GM_ID = "gm-user-id";
        const COMMAND = "// code d'origine";

        let source;
        let worldMacro;
        let documentsFrom;

        beforeEach(() => {
            source = {name: "PersistAura", command: COMMAND};
            worldMacro = null;
            documentsFrom = vi.spyOn(PackUtils, "documentsFrom").mockResolvedValue([source]);
            game.macros = {
                getName: vi.fn(() => worldMacro),
                fromCompendium: vi.fn(doc => ({name: doc.name, command: doc.command, author: GM_ID}))
            };
            game.user = {id: GM_ID, isGM: false};
            globalThis.Macro = {create: vi.fn(async () => ({}))};
        });

        afterEach(() => {
            delete globalThis.Macro;
            documentsFrom.mockRestore();
        });

        it("joueur, macro absente du monde -> la création est demandée au MJ", async () => {
            await Fx.importMacroFromCompendium("PersistAura jb2a.fire_ring");

            expect(socket.executeAsGM).toHaveBeenCalledWith("createMacroFromCompendium", "PersistAura");
            expect(Macro.create).not.toHaveBeenCalled();
        });

        it("joueur, copie du monde approuvée -> aucun aller-retour vers le MJ", async () => {
            worldMacro = {command: COMMAND, isApproved: true, update: vi.fn()};

            await Fx.importMacroFromCompendium("PersistAura jb2a.fire_ring");

            expect(socket.executeAsGM).not.toHaveBeenCalled();
        });

        it("joueur, copie du monde inexécutable -> repasse par le MJ, seul à pouvoir l'approuver", async () => {
            worldMacro = {command: COMMAND, isApproved: false, update: vi.fn()};

            await Fx.importMacroFromCompendium("PersistAura jb2a.fire_ring");

            expect(socket.executeAsGM).toHaveBeenCalledWith("createMacroFromCompendium", "PersistAura");
        });

        it("MJ, macro absente -> créée via fromCompendium, donc avec le MJ pour auteur", async () => {
            await Fx.createMacroFromCompendium("PersistAura");

            expect(game.macros.fromCompendium).toHaveBeenCalledWith(source);
            expect(Macro.create).toHaveBeenCalledWith(expect.objectContaining({author: GM_ID}));
        });

        it("MJ, copie inexécutable au code intact -> approuvée sur place, sans nouvelle création", async () => {
            worldMacro = {command: COMMAND, isApproved: false, update: vi.fn(async () => ({}))};

            await Fx.createMacroFromCompendium("PersistAura");

            expect(worldMacro.update).toHaveBeenCalledWith({approver: GM_ID});
            expect(Macro.create).not.toHaveBeenCalled();
        });

        it("MJ, copie retouchée dans le monde -> jamais approuvée à l'insu du MJ", async () => {
            worldMacro = {command: "// code retouché", isApproved: false, update: vi.fn()};

            await Fx.createMacroFromCompendium("PersistAura");

            expect(worldMacro.update).not.toHaveBeenCalled();
            expect(Macro.create).not.toHaveBeenCalled();
        });

        it("MJ, copie déjà approuvée -> ni création ni approbation", async () => {
            worldMacro = {command: COMMAND, isApproved: true, update: vi.fn()};

            await Fx.createMacroFromCompendium("PersistAura");

            expect(worldMacro.update).not.toHaveBeenCalled();
            expect(Macro.create).not.toHaveBeenCalled();
        });

        it("MJ, macro absente du compendium -> rien n'est créé", async () => {
            await Fx.createMacroFromCompendium("Inconnue");

            expect(Macro.create).not.toHaveBeenCalled();
        });

        it("MJ, macro absente -> la copie retient l'empreinte du code reçu", async () => {
            await Fx.createMacroFromCompendium("PersistAura");

            expect(Macro.create).toHaveBeenCalledWith(expect.objectContaining({
                flags: {[SCOPE]: {sourceFingerprint: StringUtils.fingerprint(COMMAND)}}
            }));
        });
    });

    describe("rafraîchissement des macros d'effet du monde", () => {

        const GM_ID = "gm-user-id";
        const SOURCE_UUID = "Compendium.fq-card-engine.macros-sequencer.Macro.charge";
        const OLD = "// ancien code";
        const NEW = "// code corrigé";

        let sources;
        let worldMacros;
        let documentsFrom;
        let savedMacros;
        let savedUsers;
        let savedUserId;

        /**
         * Une macro du monde importée du compendium avant que l'empreinte
         * existe, jamais modifiée depuis.
         *
         * @param {object} [overrides] - Les champs à surcharger.
         *
         * @returns {object} La macro.
         */
        function legacyCopy(overrides = {}) {
            return {
                name: "Charge", command: OLD, flags: {},
                _stats: {compendiumSource: SOURCE_UUID, createdTime: 100, modifiedTime: 100},
                update: vi.fn(async () => ({})),
                ...overrides
            };
        }

        /**
         * Une macro du monde écrite par le moteur, avec l'empreinte du code reçu.
         *
         * @param {string} received - Le code reçu du compendium à l'époque.
         * @param {string} current  - Le code qu'elle porte aujourd'hui.
         *
         * @returns {object} La macro.
         */
        function stampedCopy(received, current) {
            return legacyCopy({
                command: current,
                flags: {[SCOPE]: {sourceFingerprint: StringUtils.fingerprint(received)}},
                _stats: {compendiumSource: SOURCE_UUID, createdTime: 100, modifiedTime: 250}
            });
        }

        beforeEach(() => {
            savedMacros = game.macros;
            savedUsers = game.users;
            savedUserId = game.userId;
            sources = [{name: "Charge", command: NEW, uuid: SOURCE_UUID}];
            worldMacros = [];
            documentsFrom = vi.spyOn(PackUtils, "documentsFrom").mockImplementation(async () => sources);
            game.macros = {filter: fn => worldMacros.filter(fn)};
            game.users = {activeGM: {id: GM_ID}};
            game.userId = GM_ID;
            ui.notifications.warn = vi.fn();
        });

        afterEach(() => {
            documentsFrom.mockRestore();
            game.macros = savedMacros;
            game.users = savedUsers;
            game.userId = savedUserId;
        });

        it("copie d'avant l'empreinte, jamais modifiée -> réécrite avec le code du compendium", async () => {
            const copy = legacyCopy();
            worldMacros = [copy];

            await Fx.refreshImportedMacros();

            expect(copy.update).toHaveBeenCalledWith({
                command: NEW,
                flags: {[SCOPE]: {sourceFingerprint: StringUtils.fingerprint(NEW)}}
            });
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        it("copie écrite par le moteur, restée intacte -> suit une nouvelle version du compendium", async () => {
            const copy = stampedCopy(OLD, OLD);
            worldMacros = [copy];

            await Fx.refreshImportedMacros();

            expect(copy.update).toHaveBeenCalledWith(expect.objectContaining({command: NEW}));
        });

        it("copie retouchée dans le monde -> jamais écrasée, le MJ est averti", async () => {
            const copy = stampedCopy(OLD, "// code retouché par le MJ");
            worldMacros = [copy];

            await Fx.refreshImportedMacros();

            expect(copy.update).not.toHaveBeenCalled();
            expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
            expect(game.i18n.format).toHaveBeenCalledWith(
                "FQCARDENGINE.WarningMsgEffectMacroOutdated", {names: "Charge"});
        });

        it("copie d'avant l'empreinte modifiée depuis sa création -> tenue pour retouchée", async () => {
            const copy = legacyCopy({_stats: {compendiumSource: SOURCE_UUID, createdTime: 100, modifiedTime: 180}});
            worldMacros = [copy];

            await Fx.refreshImportedMacros();

            expect(copy.update).not.toHaveBeenCalled();
            expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
        });

        it("macro du même nom écrite par le MJ, sans lien avec le compendium -> jamais écrasée", async () => {
            const copy = legacyCopy({_stats: {compendiumSource: null, createdTime: 100, modifiedTime: 100}});
            worldMacros = [copy];

            await Fx.refreshImportedMacros();

            expect(copy.update).not.toHaveBeenCalled();
            expect(ui.notifications.warn).toHaveBeenCalledTimes(1);
        });

        it("copie déjà à jour -> ni écriture ni avertissement", async () => {
            const copy = legacyCopy({command: NEW});
            worldMacros = [copy];

            await Fx.refreshImportedMacros();

            expect(copy.update).not.toHaveBeenCalled();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
        });

        it("deux copies du même nom -> toutes deux réécrites", async () => {
            worldMacros = [legacyCopy(), legacyCopy()];

            await Fx.refreshImportedMacros();

            expect(worldMacros[0].update).toHaveBeenCalledTimes(1);
            expect(worldMacros[1].update).toHaveBeenCalledTimes(1);
        });

        it("deux modules livrent le même nom -> celle du moteur fait foi, une seule écriture", async () => {
            sources = [
                {name: "Charge", command: NEW, uuid: SOURCE_UUID},
                {name: "Charge", command: "// variante d'un module de contenu", uuid: "Compendium.other.macros-sequencer.Macro.charge"}
            ];
            const copy = legacyCopy();
            worldMacros = [copy];

            await Fx.refreshImportedMacros();

            expect(copy.update).toHaveBeenCalledTimes(1);
            expect(copy.update).toHaveBeenCalledWith(expect.objectContaining({command: NEW}));
        });

        it("joueur, ou MJ qui n'est pas le MJ actif -> ne lit ni n'écrit rien", async () => {
            const copy = legacyCopy();
            worldMacros = [copy];
            game.userId = "someone-else";

            await Fx.refreshImportedMacros();

            expect(documentsFrom).not.toHaveBeenCalled();
            expect(copy.update).not.toHaveBeenCalled();
        });

        it("aucun MJ connecté -> rien", async () => {
            worldMacros = [legacyCopy()];
            game.users = {activeGM: null};

            await Fx.refreshImportedMacros();

            expect(documentsFrom).not.toHaveBeenCalled();
        });
    });
});
