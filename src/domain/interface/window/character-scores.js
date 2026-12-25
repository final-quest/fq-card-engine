import DisplayCard from "../card-svg/display-card.js";

/**
 * Les trois réserves FQ d'un personnage, dans leur ordre d'affichage, avec le
 * signe et le libellé qui les annoncent.
 */
export const RESERVES = Object.freeze([
    Object.freeze({key: "action", icon: "⚡", label: "FQCARDENGINE.ActionPoints"}),
    Object.freeze({key: "mana", icon: "✦", label: "FQCARDENGINE.ManaPoints"}),
    Object.freeze({key: "zeal", icon: "☀", label: "FQCARDENGINE.ZealPoints"})
]);

/**
 * Les scores d'un personnage, dans leur ordre d'affichage. Critique et esquive
 * sont ceux de tout personnage et s'affichent toujours ; les autres sont des
 * bonus (`bonus: true`) que le combat lui donne, et ne s'affichent que
 * lorsqu'il en a : sbires sacrifiés, bonus de portée, de dégâts et de soins.
 */
const SCORES = Object.freeze([
    Object.freeze({
        key: "critical", icon: "💥", label: "FQCARDENGINE.CriticalScore", bonus: false,
        read: fq => fq?.attributes?.critical ?? 0,
        shown: () => true
    }),
    Object.freeze({
        key: "evasion", icon: "💨", label: "FQCARDENGINE.EvasionScore", bonus: false,
        read: fq => fq?.attributes?.evasion ?? 0,
        shown: () => true
    }),
    Object.freeze({
        key: "sacrifice", icon: "💀", label: "FQCARDENGINE.SacrificedMinion", bonus: true,
        read: fq => fq?.minions?.sacrificedMinion ?? 0,
        shown: value => value > 0
    }),
    Object.freeze({
        key: "range", icon: "🏹", label: "FQCARDENGINE.RangeBonus", bonus: true,
        read: fq => fq?.bonus?.range ?? 0,
        shown: value => value > 0
    }),
    Object.freeze({
        key: "damage", icon: "⚔", label: "FQCARDENGINE.DamageBonus", bonus: true,
        read: fq => fq?.bonus?.damage,
        shown: value => DisplayCard.hasBonusStr(value)
    }),
    Object.freeze({
        key: "heal", icon: "💚", label: "FQCARDENGINE.HealBonus", bonus: true,
        read: fq => fq?.bonus?.heal,
        shown: value => DisplayCard.hasBonusStr(value)
    })
]);

/**
 * Les réserves FQ d'un acteur : valeur et maximum, bornés à des entiers
 * positifs. Une réserve sans maximum ni valeur — le mana d'un personnage qui
 * n'en a pas — n'est pas rendue.
 *
 * @param {object} [actor] - L'acteur lu.
 *
 * @returns {{key: string, icon: string, label: string, value: number, max: number}[]} Ses réserves.
 */
export function reservesOf(actor) {
    return RESERVES.map(({key, icon, label}) => {
        const reserve = actor?.system?.fq?.[key] ?? {};
        const value = Math.max(0, Math.trunc(Number(reserve.value)) || 0);
        const max = Math.max(0, Math.trunc(Number(reserve.max)) || 0);
        return max === 0 && value === 0 ? null : {key, icon, label, value, max};
    }).filter(Boolean);
}

/**
 * Les six scores d'un acteur, affichés ou non : c'est la règle d'affichage
 * commune aux jauges des barres, aux cadres de personnage et à la plaque de la
 * main principale.
 *
 * @param {object} [actor] - L'acteur lu.
 *
 * @returns {{key: string, icon: string, label: string, value: *, bonus: boolean, shown: boolean}[]}
 *          Ses scores, dans leur ordre d'affichage.
 */
export function scoresOf(actor) {
    const fq = actor?.system?.fq;
    return SCORES.map(({key, icon, label, bonus, read, shown}) => {
        const value = read(fq);
        return {key, icon, label, value, bonus, shown: shown(value) === true};
    });
}

/**
 * Les scores d'un acteur à afficher, prêts à l'être : chacun porte son
 * infobulle (`title`), et `split` marque le premier bonus, qu'un filet sépare
 * du critique et de l'esquive.
 *
 * @param {object} [actor] - L'acteur lu.
 *
 * @returns {{key: string, icon: string, value: *, bonus: boolean, split: boolean, title: string}[]}
 *          Les scores affichés.
 */
export function shownScoresOf(actor) {
    const shown = scoresOf(actor).filter(score => score.shown);
    const firstBonus = shown.findIndex(score => score.bonus);
    return shown.map(({key, icon, label, value, bonus}, index) => ({
        key, icon, value, bonus,
        split: index === firstBonus,
        title: `${game.i18n.localize(label)} : ${value}`
    }));
}

/**
 * Les scores d'un acteur en une ligne, pour une infobulle :
 * « Critique : 12 · Esquive : 8 ».
 *
 * @param {object} [actor] - L'acteur lu.
 *
 * @returns {string} La ligne.
 */
export function scoresSummary(actor) {
    return shownScoresOf(actor).map(score => score.title).join(" · ");
}
