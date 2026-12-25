import {beforeEach, describe, expect, it, vi} from "vitest";
import {
    RESERVES, reservesOf, scoresOf, scoresSummary, shownScoresOf
} from "../../src/domain/interface/window/character-scores.js";

/**
 * Couvre la lecture commune des réserves et des scores d'un personnage : ce que
 * les jauges des barres, les cadres de personnage et la plaque de la main
 * principale affichent tous, et la règle qui dit quels scores se montrent.
 */

/**
 * Construit un acteur pourvu des données FQ données.
 *
 * @param {object} [fq] - Ses données FQ.
 *
 * @returns {object} L'acteur.
 */
function makeActor(fq) {
    return {id: "fox", system: {fq}};
}

beforeEach(() => {
    game.i18n.localize = vi.fn(key => key);
});

describe("reservesOf — les réserves FQ d'un acteur", () => {
    it("points d'action, mana et zèle, dans cet ordre, avec leur signe", () => {
        const reserves = reservesOf(makeActor({
            action: {value: 6, max: 10}, mana: {value: 5, max: 5}, zeal: {value: 2, max: 8}
        }));

        expect(reserves).toEqual([
            {key: "action", icon: "⚡", label: "FQCARDENGINE.ActionPoints", value: 6, max: 10},
            {key: "mana", icon: "✦", label: "FQCARDENGINE.ManaPoints", value: 5, max: 5},
            {key: "zeal", icon: "☀", label: "FQCARDENGINE.ZealPoints", value: 2, max: 8}
        ]);
        expect(RESERVES.map(reserve => reserve.key)).toEqual(["action", "mana", "zeal"]);
    });

    it("une réserve que l'acteur n'a pas — ni maximum ni valeur — n'est pas rendue", () => {
        const reserves = reservesOf(makeActor({action: {value: 3, max: 10}, mana: {value: 0, max: 0}}));

        expect(reserves.map(reserve => reserve.key)).toEqual(["action"]);
    });

    it("une réserve à sec reste rendue : elle a un maximum", () => {
        expect(reservesOf(makeActor({mana: {value: 0, max: 5}}))).toEqual([
            expect.objectContaining({key: "mana", value: 0, max: 5})
        ]);
    });

    it("valeurs écrites en texte, négatives ou décimales : des entiers positifs", () => {
        const [action, mana] = reservesOf(makeActor({
            action: {value: "7", max: "10"}, mana: {value: -2, max: 4.9}
        }));

        expect(action).toMatchObject({value: 7, max: 10});
        expect(mana).toMatchObject({value: 0, max: 4});
    });

    it("acteur sans données FQ, ou pas d'acteur : aucune réserve", () => {
        expect(reservesOf(makeActor(undefined))).toEqual([]);
        expect(reservesOf(undefined)).toEqual([]);
    });
});

describe("scoresOf — les six scores et leur règle d'affichage", () => {
    it("critique et esquive s'affichent toujours, même à zéro", () => {
        const scores = scoresOf(makeActor({}));

        expect(scores.map(score => score.key))
            .toEqual(["critical", "evasion", "sacrifice", "range", "damage", "heal"]);
        expect(scores.filter(score => score.shown).map(score => [score.key, score.value]))
            .toEqual([["critical", 0], ["evasion", 0]]);
    });

    it("les bonus ne s'affichent que lorsque l'acteur en a", () => {
        const scores = scoresOf(makeActor({
            attributes: {critical: 12, evasion: 8},
            minions: {sacrificedMinion: 2},
            bonus: {range: 1, damage: "+2", heal: "1d4"}
        }));

        expect(scores.map(score => [score.key, score.value, score.shown])).toEqual([
            ["critical", 12, true], ["evasion", 8, true], ["sacrifice", 2, true],
            ["range", 1, true], ["damage", "+2", true], ["heal", "1d4", true]
        ]);
    });

    it("un bonus de dégâts ou de soins vide, ou à « 0 », ne s'affiche pas", () => {
        const shown = bonus => scoresOf(makeActor({bonus})).filter(score => score.bonus && score.shown);

        expect(shown({damage: "", heal: "0"})).toEqual([]);
        expect(shown({damage: " ", heal: undefined})).toEqual([]);
    });

    it("seuls les bonus sont marqués comme tels", () => {
        expect(scoresOf(makeActor({})).map(score => score.bonus))
            .toEqual([false, false, true, true, true, true]);
    });

    it("pas d'acteur : critique et esquive à zéro, sans erreur", () => {
        expect(scoresOf(undefined).filter(score => score.shown).map(score => score.value)).toEqual([0, 0]);
    });
});

describe("shownScoresOf — les scores prêts à être affichés", () => {
    it("ne garde que les scores affichés, chacun avec son infobulle", () => {
        const scores = shownScoresOf(makeActor({attributes: {critical: 12, evasion: 8}, bonus: {range: 2}}));

        expect(scores).toEqual([
            {key: "critical", icon: "💥", value: 12, bonus: false, split: false, title: "FQCARDENGINE.CriticalScore : 12"},
            {key: "evasion", icon: "💨", value: 8, bonus: false, split: false, title: "FQCARDENGINE.EvasionScore : 8"},
            {key: "range", icon: "🏹", value: 2, bonus: true, split: true, title: "FQCARDENGINE.RangeBonus : 2"}
        ]);
    });

    it("un filet sépare le premier bonus, et lui seul, du critique et de l'esquive", () => {
        const scores = shownScoresOf(makeActor({
            minions: {sacrificedMinion: 1}, bonus: {range: 1, damage: "2", heal: "1"}
        }));

        expect(scores.filter(score => score.split).map(score => score.key)).toEqual(["sacrifice"]);
    });

    it("sans bonus : aucun filet", () => {
        expect(shownScoresOf(makeActor({})).some(score => score.split)).toBe(false);
    });
});

describe("scoresSummary — les scores en une ligne d'infobulle", () => {
    it("les scores affichés, séparés par un point médian", () => {
        const actor = makeActor({attributes: {critical: 10, evasion: 6}, bonus: {damage: "2"}});

        expect(scoresSummary(actor)).toBe(
            "FQCARDENGINE.CriticalScore : 10 · FQCARDENGINE.EvasionScore : 6 · FQCARDENGINE.DamageBonus : 2"
        );
    });
});
