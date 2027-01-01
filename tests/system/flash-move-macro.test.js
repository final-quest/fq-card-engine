import {beforeEach, describe, expect, test, vi} from "vitest";
import {GRID, daeArgs as effectArgs, macroCommand, makeWorld, runMacro as runEffectMacro} from "./effect-macro-harness.js";

/**
 * Macro de compendium FlashMove (ruée en ligne droite) : posée par un effet
 * DAE `macro.execute` (« FlashMove <cases> ») sur le LANCEUR, elle le déplace
 * du nombre de cases passé en argument, dans l'axe de la zone posée par la
 * carte — à défaut, vers sa première cible, ou à l'opposé d'elle quand le
 * nombre est négatif (le recul de la Frappe avec salto arrière).
 *
 * La destination est un CENTRE de case : Sequencer la ramène lui-même au coin.
 *
 * Le code testé est la VRAIE commande du document macro de
 * `packs/_source/macros-sequencer/flashmove.json` (cf. `effect-macro-harness.js`).
 */
const COMMAND = macroCommand("flashmove");

function runMacro(world, distance) {
    return runEffectMacro(COMMAND, effectArgs(world, "on", [distance]), world);
}

/** Le centre d'une case, en pixels. */
function centerOf(x, y) {
    return {x: x * GRID + GRID / 2, y: y * GRID + GRID / 2};
}

/** Une zone « ligne » de `length` cases, partant de la case donnée vers l'est ou le sud. */
function lineFrom(x, y, length, {south = false} = {}) {
    const origin = centerOf(x, y);
    return {
        type: "line", ...origin,
        endX: origin.x + (south ? 0 : length * GRID),
        endY: origin.y + (south ? length * GRID : 0)
    };
}

describe("FlashMove — ruée en ligne droite", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test("zone posée vers l'est : le lanceur avance du nombre de cases demandé, depuis SA case", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, zone: lineFrom(6, 5, 7)});
        const {teleportedTo} = await runMacro(world, "7");

        expect(teleportedTo).toEqual(centerOf(12, 5));
    });

    test("zone posée vers le sud : il suit l'axe de la zone, pas celui de la cible", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 9, y: 5}, zone: lineFrom(5, 6, 7, {south: true})});
        const {teleportedTo} = await runMacro(world, "7");

        expect(teleportedTo).toEqual(centerOf(5, 12));
    });

    test("zone posée sur du vide : le lanceur se déplace quand même", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targeted: false, zone: lineFrom(6, 5, 7)});
        const {teleportedTo} = await runMacro(world, "7");

        expect(teleportedTo).toEqual(centerOf(12, 5));
        expect(world.ui.notifications.warn).not.toHaveBeenCalled();
    });

    test("carte sans zone : il file vers sa cible", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 5, y: 3}});
        const {teleportedTo} = await runMacro(world, "4");

        expect(teleportedTo).toEqual(centerOf(5, 1));
    });

    test("distance négative : il recule à l'opposé de sa cible", async () => {
        const world = makeWorld({casterAt: {x: 5, y: 5}, targetAt: {x: 6, y: 5}});
        const {teleportedTo} = await runMacro(world, "-2");

        expect(teleportedTo).toEqual(centerOf(3, 5));
    });

    test("ni zone ni cible : rien n'est déplacé, l'utilisateur est averti", async () => {
        const world = makeWorld({targeted: false});
        const {teleportedTo} = await runMacro(world, "7");

        expect(teleportedTo).toBeUndefined();
        expect(world.ui.notifications.warn).toHaveBeenCalledWith("FQCARDENGINE.MacroErrorMsgNoTarget");
    });
});
