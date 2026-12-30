import {existsSync} from "node:fs";
import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import UiSound from "../../src/domain/interface/ui-sound.js";
import {SOUND_PATH, soundEffectData} from "../../src/domain/system/fx/soundEffectData.js";

const MODULE = "fq-card-engine";

/**
 * Un son en cours de lecture, tel que Foundry le rend : seul son arrêt compte ici.
 *
 * @returns {object} Le son, dont `stop` est espionnable.
 */
function playingSound() {
    return {stop: vi.fn(async () => undefined)};
}

/**
 * Laisse passer les promesses en attente : l'arrêt d'un son précédent se fait
 * une fois sa lecture connue.
 *
 * @returns {Promise<void>}
 */
async function settle() {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
}

describe("UiSound — sons d'interface, pour le seul joueur qui agit", () => {
    let consoleError;

    beforeEach(() => {
        vi.clearAllMocks();
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: MODULE};
        game.settings.get = vi.fn(() => undefined);
        foundry.audio.AudioHelper.play = vi.fn(async () => playingSound());
        consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(async () => {
        // Aucune lecture ne doit passer d'un test à l'autre : rejouer chaque
        // événement vide la mémoire de la précédente.
        foundry.audio.AudioHelper.play = vi.fn(async () => null);
        Object.values(UiSound.EVENT).forEach(event => UiSound.play(event));
        await settle();
        consoleError.mockRestore();
    });

    describe("ce qui est joué", () => {
        it("joue le fichier de l'événement, sans le diffuser aux autres joueurs", () => {
            UiSound.play(UiSound.EVENT.PLAY);

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(1);
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledWith({
                src: SOUND_PATH + soundEffectData.ui.play,
                volume: UiSound.VOLUME,
                autoplay: true,
                loop: false
            }, false);
        });

        it.each(Object.entries(UiSound.EVENT))("l'événement %s a un son", (_name, event) => {
            UiSound.play(event);

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledWith(
                expect.objectContaining({src: SOUND_PATH + soundEffectData.ui[event]}), false);
        });

        it("un son d'interface reste en retrait de celui d'une carte", () => {
            expect(UiSound.VOLUME).toBeGreaterThan(0);
            expect(UiSound.VOLUME).toBeLessThan(0.5);
        });

        it("un événement inconnu ne joue rien", () => {
            UiSound.play("inconnu");
            UiSound.play(undefined);

            expect(foundry.audio.AudioHelper.play).not.toHaveBeenCalled();
        });
    });

    describe("les fichiers", () => {
        it("chaque son d'événement désigne un fichier présent dans le module", () => {
            const files = [
                ...Object.values(soundEffectData.ui), soundEffectData.critical, ...Object.values(soundEffectData.defeat)
            ];

            files.forEach(file => expect(existsSync(`sounds/${file}`), file).toBe(true));
        });

        it("chaque événement d'interface a son propre son", () => {
            expect(Object.keys(soundEffectData.ui).sort())
                .toEqual(Object.values(UiSound.EVENT).sort());
            expect(new Set(Object.values(soundEffectData.ui)).size).toBe(Object.keys(soundEffectData.ui).length);
        });

        it("le dossier des sons est celui du module", () => {
            expect(SOUND_PATH).toBe("modules/fq-card-engine/sounds/");
        });
    });

    describe("le réglage du joueur", () => {
        it("sons d'interface coupés : rien n'est joué", () => {
            game.settings.get = vi.fn(() => false);

            UiSound.play(UiSound.EVENT.DRAW);

            expect(game.settings.get).toHaveBeenCalledWith(MODULE, "UiSounds");
            expect(foundry.audio.AudioHelper.play).not.toHaveBeenCalled();
        });

        it("sons d'interface gardés : le son est joué", () => {
            game.settings.get = vi.fn(() => true);

            UiSound.play(UiSound.EVENT.DRAW);

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(1);
        });

        it("réglage illisible : les sons restent actifs, c'est leur valeur par défaut", () => {
            game.settings.get = vi.fn(() => {
                throw new Error("réglage non enregistré");
            });

            UiSound.play(UiSound.EVENT.DRAW);

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(1);
        });
    });

    describe("un son ne se superpose pas à lui-même", () => {
        it("rejouer un événement coupe sa lecture précédente", async () => {
            const first = playingSound();
            const second = playingSound();
            foundry.audio.AudioHelper.play = vi.fn()
                .mockResolvedValueOnce(first)
                .mockResolvedValueOnce(second);

            UiSound.play(UiSound.EVENT.REFUSE);
            await settle();
            expect(first.stop).not.toHaveBeenCalled();

            UiSound.play(UiSound.EVENT.REFUSE);
            await settle();

            expect(first.stop).toHaveBeenCalledTimes(1);
            expect(second.stop).not.toHaveBeenCalled();
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(2);
        });

        it("un autre événement laisse la lecture en cours aller à son terme", async () => {
            const refusal = playingSound();
            foundry.audio.AudioHelper.play = vi.fn()
                .mockResolvedValueOnce(refusal)
                .mockResolvedValue(playingSound());

            UiSound.play(UiSound.EVENT.REFUSE);
            UiSound.play(UiSound.EVENT.PLAY);
            await settle();

            expect(refusal.stop).not.toHaveBeenCalled();
        });

        it("une lecture sans son à arrêter ne gêne pas la suivante", async () => {
            foundry.audio.AudioHelper.play = vi.fn(async () => undefined);

            UiSound.play(UiSound.EVENT.PLAY);
            await settle();
            UiSound.play(UiSound.EVENT.PLAY);
            await settle();

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(2);
            expect(consoleError).not.toHaveBeenCalled();
        });
    });

    describe("un son qui ne part pas n'empêche rien", () => {
        it("lecture refusée d'emblée : l'erreur est journalisée, pas levée", () => {
            foundry.audio.AudioHelper.play = vi.fn(() => {
                throw new Error("audio indisponible");
            });

            expect(() => UiSound.play(UiSound.EVENT.PLAY)).not.toThrow();
            expect(consoleError).toHaveBeenCalledTimes(1);
        });

        it("fichier illisible : la promesse rejetée est journalisée, sans rejet en suspens", async () => {
            foundry.audio.AudioHelper.play = vi.fn()
                .mockRejectedValueOnce(new Error("fichier introuvable"))
                .mockResolvedValue(playingSound());

            UiSound.play(UiSound.EVENT.PLAY);
            await settle();
            expect(consoleError).toHaveBeenCalledTimes(1);

            // La lecture suivante part normalement, sans rien avoir à couper.
            expect(() => UiSound.play(UiSound.EVENT.PLAY)).not.toThrow();
            await settle();
            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(2);
            expect(consoleError).toHaveBeenCalledTimes(1);
        });

        it("un son précédent qui refuse de s'arrêter est journalisé, et le nouveau part quand même", async () => {
            const stubborn = {stop: vi.fn(() => {
                throw new Error("arrêt impossible");
            })};
            foundry.audio.AudioHelper.play = vi.fn()
                .mockResolvedValueOnce(stubborn)
                .mockResolvedValue(playingSound());

            UiSound.play(UiSound.EVENT.PLAY);
            await settle();
            UiSound.play(UiSound.EVENT.PLAY);
            await settle();

            expect(foundry.audio.AudioHelper.play).toHaveBeenCalledTimes(2);
            expect(consoleError).toHaveBeenCalledTimes(1);
        });
    });
});
