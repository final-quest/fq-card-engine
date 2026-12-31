/**
 * Cartes ACQUISES : celles qu'un personnage tient d'autre chose que de ses
 * niveaux de classe — un booster ouvert à la montée de niveau, une récompense.
 *
 * Le grimoire est détruit puis réécrit à chaque changement de niveau, d'après
 * les decks patrons : une carte qu'on y aurait seulement déposée n'y survivrait
 * pas. Ce que le personnage a acquis est donc retenu sur SA FICHE, dans le
 * drapeau `flags.fq-card-engine.acquiredCards`, et la reconstruction le relit.
 *
 * Chaque acquisition garde la référence `compendium.deck.carte` de la carte et
 * le niveau global du personnage quand il l'a reçue (`at`) : c'est ce qui
 * permet à l'étape « Cartes » de la montée de niveau de marquer « Nouveau » ce
 * qui a été acquis depuis le dernier niveau pris, et rien d'autre.
 *
 * Module sans dépendance d'interface : la reconstruction du grimoire comme
 * l'étape « Cartes » le lisent.
 */
import CardGenerated from "../engine/shared/card-generated.js";

/** La clé du drapeau d'acteur qui retient les acquisitions. */
export const ACQUIRED_FLAG = "acquiredCards";

/**
 * L'identifiant du module, celui sous lequel le drapeau est rangé.
 *
 * @returns {string}
 */
function moduleId() {
    return globalThis.FqCardEngineModule?.moduleName ?? "fq-card-engine";
}

/**
 * La référence canonique d'une carte de compendium : `module.compendium.deck.carte`,
 * la forme que {@link CardGenerated.resolveCompendiumCards} résout par
 * l'identifiant complet du compendium.
 *
 * @param {object} card - La carte de compendium.
 *
 * @returns {?string} La référence, ou null pour une carte sans deck de compendium.
 */
export function cardReference(card) {
    const deck = card?.parent;
    if (!deck?.pack || !deck.name || !card.name) {
        return null;
    }
    return `${deck.pack}.${deck.name}.${card.name}`;
}

/**
 * Les acquisitions d'un personnage, telles que sa fiche les retient. Une entrée
 * illisible est écartée, et un niveau absent vaut zéro.
 *
 * @param {object} [actor] - Le personnage, ou sa copie de travail.
 *
 * @returns {Array<{reference: string, at: number}>} Les acquisitions, dans l'ordre où elles ont été faites.
 */
export function readAcquired(actor) {
    const raw = actor?.flags?.[moduleId()]?.[ACQUIRED_FLAG];
    if (!Array.isArray(raw)) {
        return [];
    }
    return raw
        .filter(entry => typeof entry?.reference === "string" && entry.reference !== "")
        .map(entry => ({reference: entry.reference, at: Number(entry.at) || 0}));
}

/**
 * Ajoute des références aux acquisitions, sans doublon. Fonction pure : la
 * liste reçue n'est pas modifiée.
 *
 * @param {Array<{reference: string, at: number}>} entries - Les acquisitions déjà retenues.
 * @param {string[]} references - Les références à ajouter.
 * @param {number}   at         - Le niveau global du personnage à l'acquisition.
 *
 * @returns {{entries: Array<{reference: string, at: number}>, added: string[]}}
 *          La liste à retenir, et les références réellement ajoutées.
 */
export function addAcquired(entries, references, at) {
    const held = new Set(entries.map(entry => entry.reference));
    const added = [];
    for (const reference of references ?? []) {
        if (typeof reference !== "string" || reference === "" || held.has(reference)) {
            continue;
        }
        held.add(reference);
        added.push(reference);
    }
    return {
        entries: [...entries, ...added.map(reference => ({reference, at: Number(at) || 0}))],
        added
    };
}

/**
 * Une acquisition est-elle récente : faite depuis le dernier niveau pris ?
 *
 * @param {{at: number}} entry - L'acquisition.
 * @param {number} globalLevel - Le niveau global actuel du personnage.
 *
 * @returns {boolean} True si elle date du niveau actuel.
 */
export function isRecent(entry, globalLevel) {
    return entry.at >= globalLevel;
}

/**
 * Résout des acquisitions vers leurs cartes de compendium. Une référence qui
 * ne se résout plus — module de contenu retiré, carte renommée — est écartée
 * en silence : le personnage perd l'accès à une carte qui n'existe plus, pas à
 * son grimoire.
 *
 * @param {Array<{reference: string, at: number}>} entries - Les acquisitions.
 *
 * @returns {Promise<Array<{entry: {reference: string, at: number}, card: object}>>}
 *          Les acquisitions résolues, dans le même ordre.
 */
export async function resolveAcquired(entries) {
    if (!entries.length) {
        return [];
    }
    const cards = await CardGenerated.resolveCompendiumCards(entries.map(entry => entry.reference));
    return entries
        .map((entry, index) => ({entry, card: cards[index]}))
        .filter(({card}) => Boolean(card));
}

/**
 * Complète une liste de cartes par d'autres, sans jamais y mettre deux cartes
 * du même nom : un grimoire porte une carte une fois.
 *
 * @param {object[]} cards - Les cartes de départ, gardées telles quelles.
 * @param {object[]} extra - Les cartes à ajouter.
 *
 * @returns {object[]} Les cartes de départ, puis celles d'`extra` dont le nom manquait.
 */
export function mergeByName(cards, extra) {
    const names = new Set(cards.map(card => card.name));
    const merged = [...cards];
    for (const card of extra ?? []) {
        if (!names.has(card.name)) {
            names.add(card.name);
            merged.push(card);
        }
    }
    return merged;
}
