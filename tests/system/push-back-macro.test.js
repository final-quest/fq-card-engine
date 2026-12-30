import {beforeEach, describe, expect, test, vi} from "vitest";
import {GRID, daeArgs as effectArgs, macroCommand, makeWorld, runMacro as runEffectMacro} from "./effect-macro-harness.js";

/**
 * Macro de compendium PushBack (projection d'une cible) : posée par un effet
 * DAE `macro.execute` (« PushBack <cases> ») sur le LANCEUR, elle projette la
 * cible de la carte dans la direction lanceur → cible, sur le nombre de cases
 * passé en argument.
 *
 * Le code testé est la VRAIE commande du document macro de
 * `packs/_source/macros-sequencer/pushback.json` (cf. `effect-macro-harness.js`).
 */
const COMMAND = macroCommand("pushback");

function runMacro(args, world) {
    return runEffectMacro(COMMAND, args, world);
}

/** Les arguments d'un déclenchement DAE « à la pose » de l'effet. */
function daeArgs(world, distance) {
    return effectArgs(world, "on", [distance]);
}

describe("PushBack — projection d'une cible", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test("cible plein est : projetée du nombre de cases demandé, sur le même axe", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 6, y: 5}});
        const {teleportedTo} = await runMacro(daeArgs(world, "5"), world);

        expect(teleportedTo).toEqual({x: (6 + 5) * GRID, y: 5 * GRID});
    });

    test("cible plein nord : projetée vers le haut, l'autre axe inchangé", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 5, y: 4}});
        const {teleportedTo} = await runMacro(daeArgs(world, "5"), world);

        expect(teleportedTo).toEqual({x: 5 * GRID, y: (4 - 5) * GRID});
    });

    test("cible en diagonale : la projection reste alignée sur la grille", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 6, y: 6}});
        const {teleportedTo} = await runMacro(daeArgs(world, "5"), world);

        // Chaque axe porte round(cos(45°) * 5) = 4 cases.
        expect(teleportedTo).toEqual({x: (6 + 4) * GRID, y: (6 + 4) * GRID});
    });

    test("distance absente : la projection retombe sur 5 cases", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 6, y: 5}});
        const {teleportedTo} = await runMacro(daeArgs(world, undefined), world);

        expect(teleportedTo).toEqual({x: (6 + 5) * GRID, y: 5 * GRID});
    });

    test("carte qui ne visait personne : rien n'est déplacé, l'utilisateur est averti", async () => {
        const world = makeWorld({targeted: false});
        const {teleportedTo} = await runMacro(daeArgs(world, "5"), world);

        expect(teleportedTo).toBeUndefined();
        expect(world.ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.MacroErrorMsgNoTarget");
    });

    test("cible sur la case du lanceur : aucune direction, rien n'est déplacé", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 5, y: 5}});
        const {teleportedTo} = await runMacro(daeArgs(world, "5"), world);

        expect(teleportedTo).toBeUndefined();
        expect(world.ui.notifications.error).toHaveBeenCalledWith("FQCARDENGINE.MacroErrorMsgNoPushDirection");
    });

    test("déclenchement autre que la pose de l'effet : la macro ne fait rien", async () => {
        const world = makeWorld();
        const {teleportedTo} = await runMacro(effectArgs(world, "off", ["5"]), world);

        expect(teleportedTo).toBeUndefined();
    });
});
