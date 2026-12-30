import {beforeEach, describe, expect, test, vi} from "vitest";
import {GRID, daeArgs, macroCommand, makeWorld, runMacro} from "./effect-macro-harness.js";

/**
 * Macro de compendium Charge (ruée sur une cible) : posée par un effet DAE
 * `macro.execute` (« Charge ») sur le LANCEUR, elle le téléporte sur la case
 * voisine de la cible de la carte la plus proche de lui.
 *
 * Le code testé est la VRAIE commande du document macro de
 * `packs/_source/macros-sequencer/charge.json` (cf. `effect-macro-harness.js`).
 */
const COMMAND = macroCommand("charge");

describe("Charge — ruée sur la cible de la carte", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test("personne n'a le lanceur pour personnage attitré : il rejoint quand même la cible de la carte", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 9, y: 5}});
        expect(world.game.users.some(user => user.character)).toBe(false);

        const {teleportedTo} = await runMacro(COMMAND, daeArgs(world), world);

        expect(teleportedTo).toEqual({x: 8 * GRID, y: 5 * GRID});
        expect(world.ui.notifications.warn).not.toHaveBeenCalled();
    });

    test("cible au nord : il s'arrête sur la case juste au sud d'elle", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 8}, targetAt: {x: 5, y: 2}});

        const {teleportedTo} = await runMacro(COMMAND, daeArgs(world), world);

        expect(teleportedTo).toEqual({x: 5 * GRID, y: 3 * GRID});
    });

    test("carte qui ne visait personne : rien n'est déplacé, l'utilisateur est averti", async () => {
        const world = makeWorld({targeted: false});

        const {teleportedTo} = await runMacro(COMMAND, daeArgs(world), world);

        expect(teleportedTo).toBeUndefined();
        expect(world.ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.MacroErrorMsgNoTarget");
    });

    test("déclenchement autre que la pose de l'effet : la macro ne fait rien", async () => {
        const world = makeWorld();

        const {teleportedTo} = await runMacro(COMMAND, daeArgs(world, "off"), world);

        expect(teleportedTo).toBeUndefined();
    });
});
