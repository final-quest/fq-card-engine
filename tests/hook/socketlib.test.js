import {afterEach, describe, expect, it, vi} from "vitest";
import {socket} from "../../src/hook/integration/socketlib.hook.js";
import SocketGuard from "../../src/hook/integration/socket-guard.js";

// Les 21 handlers enregistrés côté MJ par socket-lib.js au hook "socketlib.ready".
// Cette liste sert aussi de verrou pour T-04-03 (surface exposée) : tout
// ajout/retrait de handler doit être reflété ici consciemment, et chacun ne
// s'enregistre que sous le contrôle de `SocketGuard`.
const HANDLER_NAMES = [
    "addEffectForTarget",
    "removeEffectForTarget",
    "consumeAttackEffects",
    "drawCard",
    "applyActorHpModification",
    "logCardPlayed",
    // Journal des défausses du combat : n'écrit que `flags.fq.discards`.
    "logCardsDiscarded",
    "createActorFromData",
    "createTempFold",
    "getRandomFileFromFolder",
    "updateDeckForActor",
    "deleteDeckForActor",
    "deleteToken",
    "deckShuffledAlert",
    "passCards",
    // Pose des murs et du dessin d'un ouvrage de carte : n'écrit que des
    // murs et un dessin marqués du module, jamais d'acteur ni de carte.
    "createZoneWalls",
    // Importe dans le monde une macro d'effet du compendium : seul le MJ peut
    // en écrire une que tout le monde pourra exécuter.
    "createMacroFromCompendium",
    // N'écrit rien : rejoue chez chaque client le signal de fin de
    // reconstruction des decks.
    "deckRebuilt",
    // Purement visuel : fait battre l'opacité d'un token dans le canvas de chaque
    // client pour signaler des dégâts, sans jamais écrire sur son document.
    "blinkToken",
    // Purement visuel : efface en fondu, dans le canvas de chaque client, un token
    // qui tombe et va être supprimé, sans jamais écrire sur son document.
    "vanishToken",
    // Purement visuel : n'écrit rien, se contente d'afficher chez les spectateurs
    // le rapport de jet que le lanceur vient de leur diffuser.
    "showResultWindow"
];

describe("socket-lib", () => {
    // Globals locaux (NON déclarés dans tests/setup.js) : nettoyés après chaque
    // test pour ne pas fuiter vers les autres suites (T-04-05).
    afterEach(() => {
        globalThis.socketlib = undefined;
        globalThis.FqCardEngineModule = undefined;
    });

    it("enregistre les 21 handlers socket au hook socketlib.ready", () => {
        const registeredSocket = {register: vi.fn()};
        globalThis.socketlib = {registerModule: vi.fn(() => registeredSocket)};
        globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};

        // L'import du module (en tête de fichier) a déjà enregistré le callback
        // via Hooks.once("socketlib.ready", cb) ; on le capture ici et on
        // l'invoque manuellement pour simuler le hook socketlib.
        const call = Hooks.once.mock.calls.find(c => c[0] === "socketlib.ready");
        expect(call).toBeDefined();
        const callback = call[1];

        callback();

        expect(globalThis.socketlib.registerModule).toHaveBeenCalledWith("fq-card-engine");
        HANDLER_NAMES.forEach(name => {
            expect(registeredSocket.register).toHaveBeenCalledWith(name, expect.any(Function));
        });
        expect(registeredSocket.register).toHaveBeenCalledTimes(HANDLER_NAMES.length);
        // Liaison vive (export let socket) : mise à jour après invocation du callback.
        expect(socket).toBeDefined();
    });

    it("ne tient de règle de contrôle que pour les actions enregistrées, et pour toutes", () => {
        expect(Object.keys(SocketGuard.RULES).sort()).toEqual([...HANDLER_NAMES].sort());
    });

    it("enregistre chaque action sous contrôle : un inconnu n'en exécute aucune", () => {
        const registeredSocket = {register: vi.fn()};
        globalThis.socketlib = {registerModule: vi.fn(() => registeredSocket)};
        globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
        const guard = vi.spyOn(SocketGuard, "guard");
        vi.spyOn(console, "warn").mockImplementation(() => {});
        game.users.get = () => undefined;

        Hooks.once.mock.calls.find(c => c[0] === "socketlib.ready")[1]();

        // Ce qui est remis à socketlib est ce que le garde a rendu, jamais l'action nue.
        expect(guard.mock.calls.map(c => c[0])).toEqual(HANDLER_NAMES);
        registeredSocket.register.mock.calls.forEach(([name, registered], index) => {
            expect(registered).toBe(guard.mock.results[index].value);
            expect(registered.call({socketdata: {userId: "nobody"}})).toBe(SocketGuard.RULES[name].refused);
        });
        expect(console.warn).toHaveBeenCalledTimes(HANDLER_NAMES.length);

        vi.restoreAllMocks();
    });
});
