import fs from "fs";
import path from "path";
import {vi} from "vitest";
import MacroTargets from "../../src/domain/engine/shared/macro-targets.js";

/**
 * Banc des macros d'effet du compendium `macros-sequencer` (« Charge »,
 * « PushBack »…) : posées par un changement `macro.execute` sur le LANCEUR,
 * lancées par DAE à la création de l'effet, elles agissent sur les cibles que
 * le moteur a inscrites sur cet effet.
 *
 * Le code exécuté est la VRAIE commande du document de
 * `packs/_source/macros-sequencer/`, évaluée avec les globaux Foundry et
 * Sequencer mockés, et le vrai `MacroTargets` derrière l'entrée du moteur.
 */

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

export const GRID = 100;

/**
 * La commande d'une macro du compendium, lue dans sa source versionnée.
 *
 * @param {string} fileName - Le fichier de la macro, sans extension (`"charge"`).
 *
 * @returns {string} Le code de la macro.
 */
export function macroCommand(fileName) {
    const file = path.join(process.cwd(), "packs", "_source", "macros-sequencer", `${fileName}.json`);
    return JSON.parse(fs.readFileSync(file, "utf-8")).command;
}

/**
 * Un jeton posé sur une case, avec son document retrouvable par uuid.
 *
 * @param {string} id - L'id du jeton.
 * @param {{x: number, y: number}} at - Sa case.
 *
 * @returns {object} Le jeton (placeable).
 */
function placeableAt(id, at) {
    const token = {
        id,
        position: {x: at.x * GRID, y: at.y * GRID},
        center: {x: at.x * GRID + GRID / 2, y: at.y * GRID + GRID / 2},
        document: {id, uuid: `Scene.s.Token.${id}`}
    };
    token.document.object = token;
    return token;
}

/**
 * Monte un monde minimal : un lanceur, une cible, et l'effet que le moteur a
 * posé sur le lanceur avec les cibles de la carte.
 *
 * Aucun utilisateur n'a le lanceur pour personnage attitré : c'est le cas d'un
 * MJ, d'un joueur qui tient plusieurs mains ou d'un monstre, où la macro ne
 * peut compter que sur ce que l'effet lui dit.
 *
 * @param {object}  [options]            - La configuration du monde.
 * @param {object}  [options.casterAt]   - La case du lanceur.
 * @param {object}  [options.targetAt]   - La case de la cible.
 * @param {boolean} [options.targeted]   - False pour une carte qui ne visait personne.
 * @param {string}  [options.macroValue] - La valeur du changement `macro.execute`.
 * @param {object}  [options.zone]       - La zone posée par la carte, si elle en pose une.
 *
 * @returns {object} Le monde : `token`, `target`, `efData` et les globaux mockés.
 */
export function makeWorld({casterAt = {x: 5, y: 5}, targetAt = {x: 6, y: 5}, targeted = true, macroValue = "Macro", zone} = {}) {
    const token = placeableAt("caster-token", casterAt);
    const target = placeableAt("target-token", targetAt);
    const efData = {changes: [{key: "macro.execute", value: macroValue, type: "custom"}]};
    MacroTargets.stamp(efData, targeted ? [target] : [], zone);
    const byUuid = new Map([token, target].map(t => [t.document.uuid, t.document]));
    return {
        token, target, efData,
        fromUuidSync: uuid => byUuid.get(uuid) ?? null,
        // La macro localise ses avertissements : le stub renvoie la clé demandée,
        // ce qui laisse les tests vérifier laquelle est affichée.
        game: {users: [{character: null, targets: new Set()}], i18n: {localize: vi.fn(key => key)}},
        ui: {notifications: {warn: vi.fn(), error: vi.fn()}},
        canvas: {grid: {size: GRID}}
    };
}

/**
 * Les arguments d'un déclenchement DAE : l'action, les arguments de la macro,
 * puis le dernier argument, qui porte l'effet et son porteur.
 *
 * @param {object}   world        - Le monde monté.
 * @param {string}   [action]     - L'action DAE (`on` à la pose de l'effet).
 * @param {Array<*>} [macroArgs]  - Les arguments écrits après le nom de la macro.
 *
 * @returns {Array<*>} Les arguments passés à la macro.
 */
export function daeArgs(world, action = "on", macroArgs = []) {
    return [action, ...macroArgs, {actorId: "caster", efData: world.efData}];
}

/**
 * Stub Sequencer : toute méthode de la chaîne retourne la chaîne elle-même, et
 * la destination passée à `teleportTo` est mémorisée — le seul effet de bord
 * observable de ces macros.
 *
 * `from` fait exception : Sequencer 4 l'a retirée au profit de `copySprite`,
 * et une macro qui l'appelle encore s'arrête avant de déplacer quoi que ce soit.
 *
 * @param {object} recorder - Où mémoriser la destination.
 *
 * @returns {Function} Le constructeur `Sequence`.
 */
function makeSequenceStub(recorder) {
    const chain = new Proxy({}, {
        get: (_t, prop) => (...params) => {
            if (prop === "from") {
                throw new TypeError("from is not a function");
            }
            if (prop === "teleportTo") {
                recorder.teleportedTo = params[0];
            }
            return chain;
        }
    });
    return function Sequence() {
        return chain;
    };
}

/**
 * Stub `Roll` : les macros ne lui confient que des distances déjà chiffrées,
 * les caractéristiques du lanceur ayant été substituées par le moteur.
 *
 * @param {string} formula - La distance, en cases.
 */
function NumberRoll(formula) {
    this.evaluate = async () => ({total: Number(formula)});
}

/**
 * Exécute la commande d'une macro d'effet dans le monde donné.
 *
 * @param {string}   command - Le code de la macro.
 * @param {Array<*>} args    - Ses arguments (cf. {@link daeArgs}).
 * @param {object}   world   - Le monde monté.
 *
 * @returns {Promise<{teleportedTo: ?object}>} Ce que la macro a déplacé.
 */
export async function runMacro(command, args, world) {
    const recorder = {};
    const saved = {game: globalThis.game, fromUuidSync: globalThis.fromUuidSync};
    // `MacroTargets` lit ces deux globaux, comme dans Foundry.
    globalThis.game = world.game;
    globalThis.fromUuidSync = world.fromUuidSync;
    try {
        const fn = new AsyncFunction("args", "game", "ui", "canvas", "token", "Sequence", "Roll", "FqCardEngineModule", command);
        await fn(args, world.game, world.ui, world.canvas, world.token, makeSequenceStub(recorder), NumberRoll,
            {macroTargets: lastArg => MacroTargets.of(lastArg), macroZone: lastArg => MacroTargets.zoneOf(lastArg)});
    } finally {
        globalThis.game = saved.game;
        globalThis.fromUuidSync = saved.fromUuidSync;
    }
    return recorder;
}
