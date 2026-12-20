/**
 * Règles de progression des classes à la montée de niveau, sans Foundry : quelle
 * classe peut monter, laquelle est au plafond, à partir de quel niveau une autre
 * classe s'offre, et lesquelles. La macro « Level Up » et l'offre de
 * multiclassage de l'assistant de dnd5e les partagent (`interface/advancement/
 * level-up.js`).
 */

/**
 * Une classe FQ : source « FQ », type `class`. L'index d'un compendium ne porte
 * que la source saisie (`custom`) ; un objet préparé porte aussi son libellé.
 *
 * @param {object} entry Un objet ou une entrée d'index de compendium.
 * @returns {boolean}
 */
export function isFqClass(entry) {
    const source = entry?.system?.source;
    return entry?.type === "class" && [source?.custom, source?.label].includes("FQ");
}

/**
 * Les classes FQ d'un personnage, partagées entre celles qui peuvent encore
 * monter et celles qui ont atteint le plafond : au-delà, un personnage ne monte
 * plus qu'en prenant une autre classe.
 *
 * @param {object[]} classes        Les classes FQ du personnage
 *                                  (`Constants.actorFQClasses`).
 * @param {number}   maxClassLevel  Le plafond d'une classe.
 * @returns {{raisable: object[], maxed: object[]}}
 */
export function splitClassesAtCap(classes, maxClassLevel) {
    return {
        raisable: classes.filter(item => Number(item.system.levels) < maxClassLevel),
        maxed: classes.filter(item => Number(item.system.levels) >= maxClassLevel)
    };
}

/**
 * Une autre classe s'offre-t-elle à ce personnage ? Le choix d'une première
 * classe n'est jamais bloqué ; ensuite, le plancher se lit sur le niveau de
 * personnage AVANT la montée : au niveau 4 avec un plancher de 4, le niveau 5
 * peut ouvrir une seconde classe.
 *
 * @param {number} characterLevel Niveau du personnage avant la montée.
 * @param {number} minLevel       Plancher du multiclassage.
 * @param {number} [ownedCount=1] Nombre de classes FQ déjà prises.
 * @returns {boolean}
 */
export function isMulticlassOpen(characterLevel, minLevel, ownedCount = 1) {
    return ownedCount === 0 || Number(characterLevel) >= minLevel;
}

/**
 * Les classes FQ que le personnage n'a pas encore, une fois chacune : deux
 * compendiums peuvent livrer la même classe, la première rencontrée l'emporte.
 *
 * @param {object[]}    entries Entrées d'index des compendiums d'objets, chacune
 *                              avec son `uuid`.
 * @param {Set<string>} owned   Identifiants des classes déjà prises.
 * @returns {{uuid: string, name: string, img: string, identifier: string}[]} Dans
 *   l'ordre des compendiums.
 */
export function listNewClasses(entries, owned) {
    const seen = new Set(owned);
    const classes = [];
    for (const entry of entries ?? []) {
        if (!isFqClass(entry)) {
            continue;
        }
        const identifier = entry.system?.identifier || entry.name;
        if (seen.has(identifier)) {
            continue;
        }
        seen.add(identifier);
        classes.push({uuid: entry.uuid, name: entry.name, img: entry.img, identifier});
    }
    return classes;
}

/**
 * La classe qu'une montée de niveau fait progresser d'UN niveau, lue sur les
 * étapes de l'assistant de dnd5e. Rien quand l'assistant ajoute une classe —
 * son objet n'existe encore que dans la copie de travail de l'assistant —,
 * quand il retire des niveaux, ou quand il en ajoute plusieurs d'un coup.
 *
 * @param {object[]} steps Les étapes de l'assistant (`AdvancementManager#steps`).
 * @param {object}   actor Le personnage réel, et non la copie de l'assistant.
 * @returns {{classItem: object, level: number}|null} La classe du personnage et
 *   le niveau qu'elle atteint.
 */
export function readClassLevelUp(steps, actor) {
    if (!steps?.length || steps.some(step => step.type !== "forward")) {
        return null;
    }
    const target = steps.findLast(step => step.class)?.class;
    const classItem = actor?.items?.get?.(target?.item?.id);
    if (!isFqClass(classItem) || target.level !== Number(classItem.system.levels) + 1) {
        return null;
    }
    return {classItem, level: target.level};
}
