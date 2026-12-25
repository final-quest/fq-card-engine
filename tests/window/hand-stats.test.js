import {beforeEach, describe, expect, it, vi} from "vitest";
import {
    HAND_STATS_SETTING, handStatsVisible, renderHandStats
} from "../../src/domain/interface/window/hand-stats.js";

/**
 * Couvre la plaque de réserves de la disposition « main principale » : ce
 * qu'elle écrit pour l'acteur de la barre, et le réglage qui la masque.
 */

let settings;

/**
 * Construit un acteur pourvu de réserves et de scores.
 *
 * @param {object} [fq] - Ce qui s'ajoute à ses données FQ, ou les remplace.
 *
 * @returns {object} L'acteur.
 */
function makeActor(fq = {}) {
    return {
        id: "cat",
        system: {
            fq: {
                action: {value: 6, max: 10}, mana: {value: 5, max: 5}, zeal: {value: 2, max: 8},
                attributes: {critical: 12, evasion: 8},
                ...fq
            }
        }
    };
}

/**
 * Ce que la plaque montre, pastille par pastille : sa clé, son texte, et ses
 * marques.
 *
 * @param {HTMLElement} root - La plaque.
 *
 * @returns {object[]} Les pastilles.
 */
function read(root) {
    return [...root.querySelectorAll(".fq-hand-stat")].map(el => ({
        key: [...el.classList].find(name => /^fq-hand-stat--(?!empty|bonus|split)/.test(name)).slice("fq-hand-stat--".length),
        text: el.textContent,
        marks: ["empty", "bonus", "split"].filter(mark => el.classList.contains(`fq-hand-stat--${mark}`))
    }));
}

beforeEach(() => {
    settings = {};
    game.settings.get = vi.fn((module, key) => settings[`${module}.${key}`]);
    game.i18n.localize = vi.fn(key => key);
    globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: "fq-card-engine"};
});

describe("handStatsVisible — le réglage du joueur", () => {
    it("affichée par défaut, tant que le réglage n'a pas de valeur", () => {
        expect(handStatsVisible()).toBe(true);
        expect(game.settings.get).toHaveBeenCalledWith("fq-card-engine", HAND_STATS_SETTING);
    });

    it("masquée quand le joueur l'a décochée", () => {
        settings[`fq-card-engine.${HAND_STATS_SETTING}`] = false;

        expect(handStatsVisible()).toBe(false);
    });
});

describe("renderHandStats — la plaque de réserves de la main principale", () => {
    it("les réserves avec leur maximum, puis critique et esquive après un filet", () => {
        const root = document.createElement("div");

        const shown = renderHandStats(root, makeActor());

        expect(shown).toBe(true);
        expect(read(root)).toEqual([
            {key: "action", text: "⚡6/10", marks: []},
            {key: "mana", text: "✦5/5", marks: []},
            {key: "zeal", text: "☀2/8", marks: []},
            {key: "critical", text: "💥12", marks: ["split"]},
            {key: "evasion", text: "💨8", marks: []}
        ]);
    });

    it("les bonus que l'acteur a, dorés, après un second filet", () => {
        const root = document.createElement("div");

        renderHandStats(root, makeActor({
            minions: {sacrificedMinion: 2}, bonus: {range: 1, damage: "+2", heal: ""}
        }));

        expect(read(root).slice(5)).toEqual([
            {key: "sacrifice", text: "💀2", marks: ["bonus", "split"]},
            {key: "range", text: "🏹1", marks: ["bonus"]},
            {key: "damage", text: "⚔+2", marks: ["bonus"]}
        ]);
    });

    it("une réserve à sec est marquée, une réserve que l'acteur n'a pas est absente", () => {
        const root = document.createElement("div");

        renderHandStats(root, makeActor({mana: {value: 0, max: 5}, zeal: {value: 0, max: 0}}));

        expect(read(root).slice(0, 2)).toEqual([
            {key: "action", text: "⚡6/10", marks: []},
            {key: "mana", text: "✦0/5", marks: ["empty"]}
        ]);
        expect(read(root).map(stat => stat.key)).not.toContain("zeal");
    });

    it("acteur sans réserve : les scores seuls, sans filet devant le premier", () => {
        const root = document.createElement("div");

        renderHandStats(root, {id: "bear", system: {fq: {attributes: {critical: 3, evasion: 1}}}});

        expect(read(root)).toEqual([
            {key: "critical", text: "💥3", marks: []},
            {key: "evasion", text: "💨1", marks: []}
        ]);
    });

    it("chaque pastille porte son infobulle", () => {
        const root = document.createElement("div");

        renderHandStats(root, makeActor());

        expect([...root.children].map(el => el.title)).toEqual([
            "FQCARDENGINE.ActionPoints : 6 / 10", "FQCARDENGINE.ManaPoints : 5 / 5",
            "FQCARDENGINE.ZealPoints : 2 / 8", "FQCARDENGINE.CriticalScore : 12",
            "FQCARDENGINE.EvasionScore : 8"
        ]);
    });

    it("un bonus est une formule écrite sur l'acteur : elle est posée en texte, jamais en HTML", () => {
        const root = document.createElement("div");

        renderHandStats(root, makeActor({bonus: {damage: "<img src=x onerror=alert(1)>"}}));

        expect(root.querySelector("img")).toBeNull();
        expect(root.querySelector(".fq-hand-stat--damage b").textContent).toBe("<img src=x onerror=alert(1)>");
    });

    it("barre sans acteur : plaque vidée, rien à montrer", () => {
        const root = document.createElement("div");
        renderHandStats(root, makeActor());

        expect(renderHandStats(root, undefined)).toBe(false);
        expect(root.children).toHaveLength(0);
    });

    it("masquée par le réglage : plaque vidée, rien à montrer", () => {
        const root = document.createElement("div");
        renderHandStats(root, makeActor());
        settings[`fq-card-engine.${HAND_STATS_SETTING}`] = false;

        expect(renderHandStats(root, makeActor())).toBe(false);
        expect(root.children).toHaveLength(0);
    });

    it("se repeint sans s'accumuler quand une réserve change", () => {
        const root = document.createElement("div");
        renderHandStats(root, makeActor());

        renderHandStats(root, makeActor({action: {value: 4, max: 10}}));

        expect(read(root)).toHaveLength(5);
        expect(read(root)[0].text).toBe("⚡4/10");
    });

    it("barre pas encore rendue : aucune erreur", () => {
        expect(renderHandStats(undefined, makeActor())).toBe(false);
    });
});
