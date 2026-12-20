/**
 * Collecte des cartes sur lesquelles se fonde le conseil de montée de niveau, et
 * petits outils partagés par les deux écrans en tuiles.
 *
 * Le conseil suit le DECK du personnage, c'est-à-dire les cartes que le joueur a
 * choisi de jouer : c'est lui qui porte sa spécialisation. Un personnage qui
 * n'a pas encore de deck — à la création, avant que la première classe ne l'ait
 * fait naître — est conseillé d'après les cartes que sa classe lui débloque,
 * qui sont exactement celles avec lesquelles son deck va naître. Pendant une
 * montée de niveau qui a son étape « Cartes », c'est le brouillon qu'on y compose
 * qui fait foi : le conseil suit le deck tel qu'il sera.
 */
import PackUtils from "../../../core/utils/pack.utils.js";
import {DECK_TYPE, findStack} from "../../trading/card-stacks.js";
import {PATTERN_PACK_NAME} from "../../engine/shared/card-encyclopedia.js";
import {summarizeDeck} from "../../engine/shared/level-up-advice.js";
import {levelUpDraft} from "./level-up-draft.js";

/**
 * D'où viennent les cartes lues : le deck du personnage, ou les cartes
 * débloquées de sa classe faute de deck.
 * @type {{deck: string, classCards: string}}
 */
export const DECK_SOURCE = Object.freeze({deck: "deck", classCards: "class"});

/**
 * Le suffixe du deck patron d'une classe dans le compendium (`"Monk Base"`), le
 * même que lit la reconstruction du grimoire.
 * @type {string}
 */
const PATTERN_DECK_SUFFIX = " Base";

/**
 * Regroupe les exemplaires d'un deck par carte. Un deck de combat porte un
 * document PAR EXEMPLAIRE, tous du même nom.
 *
 * @param {Iterable<object>} cards - Les cartes du deck.
 *
 * @returns {Array<{card: object, copies: number}>} Une entrée par carte distincte.
 */
export function groupCopies(cards) {
    const byName = new Map();
    for (const card of cards ?? []) {
        const entry = byName.get(card.name);
        if (entry) {
            entry.copies++;
        } else {
            byName.set(card.name, {card, copies: 1});
        }
    }
    return [...byName.values()];
}

/**
 * Lit le deck qui fonde le conseil d'une étape de montée de niveau.
 *
 * @param {object} actor     - Le personnage (la copie de travail de l'avancement
 *                             porte le même id que l'original).
 * @param {object} classItem - L'objet de classe porteur de l'avancement.
 * @param {number} level     - Le niveau de classe de l'étape.
 *
 * @returns {Promise<{source: ?string, summary: ?object}>} L'origine des cartes
 * (`DECK_SOURCE`) et leurs faits (`summarizeDeck`), tous deux null sans carte.
 */
export async function readLevelUpDeck(actor, classItem, level) {
    const deck = Array.from(findStack(actor?.id, DECK_TYPE)?.cards ?? []);
    if (deck.length) {
        return {source: DECK_SOURCE.deck, summary: summarizeDeck(groupCopies(deck))};
    }

    const patterns = await PackUtils.documentsFrom(PATTERN_PACK_NAME);
    const pattern = patterns.find(candidate => candidate.name === `${classItem?.name}${PATTERN_DECK_SUFFIX}`);
    const unlocked = Array.from(pattern?.cards ?? [])
        .filter(card => Number(card.system?.fq?.level) <= Number(level));
    if (!unlocked.length) {
        return {source: null, summary: null};
    }
    return {
        source: DECK_SOURCE.classCards,
        summary: summarizeDeck(unlocked.map(card => ({card, copies: Number(card.system?.fq?.maxSameCard) || 1})))
    };
}

/**
 * La lecture du deck déjà lancée pour chaque flux d'avancement.
 * @type {WeakMap<object, Promise<{source: ?string, summary: ?object}>>}
 */
const flowDecks = new WeakMap();

/**
 * Lit le deck qui fonde le conseil d'un flux d'avancement, une seule fois par
 * flux.
 *
 * dnd5e garde le même flux d'un rendu à l'autre et le rend après chaque point
 * posé, alors que le deck, lui, ne bouge pas tant que la montée de niveau n'est
 * pas validée : sans cette mémoire, un personnage sans deck relirait le
 * compendium des decks patrons à chaque clic. Une lecture qui échoue est
 * oubliée, pour être retentée au rendu suivant.
 *
 * Le brouillon de l'étape « Cartes », lui, change à chaque retour sur l'étape :
 * il est relu à chaque fois, ce qui ne coûte qu'un passage sur ses cartes.
 *
 * @param {object} flow - Le flux d'avancement.
 *
 * @returns {Promise<{source: ?string, summary: ?object}>} Voir `readLevelUpDeck`.
 */
export function readFlowDeck(flow) {
    const draft = levelUpDraft(flow.manager)?.documents() ?? [];
    if (draft.length) {
        return Promise.resolve({source: DECK_SOURCE.deck, summary: summarizeDeck(groupCopies(draft))});
    }
    let reading = flowDecks.get(flow);
    if (!reading) {
        const advancement = flow.advancement;
        reading = readLevelUpDeck(advancement.actor, advancement.item, flow.level);
        flowDecks.set(flow, reading);
        reading.catch(() => flowDecks.delete(flow));
    }
    return reading;
}

/**
 * La phrase qui dit au joueur d'où vient le conseil affiché.
 *
 * @param {?string} source  - L'origine des cartes (`DECK_SOURCE`).
 * @param {?object} summary - Les faits du deck.
 *
 * @returns {string} La phrase localisée, vide sans carte.
 */
export function sourceNote(source, summary) {
    if (source === DECK_SOURCE.deck) {
        return game.i18n.format("FQCARDENGINE.LevelUpSourceDeck", {count: summary.copies});
    }
    if (source === DECK_SOURCE.classCards) {
        return game.i18n.format("FQCARDENGINE.LevelUpSourceClass", {count: summary.copies});
    }
    return "";
}

/**
 * Lit sur un objet la première valeur numérique trouvée parmi des chemins
 * pointés, du préféré au repli.
 *
 * @param {object}   object - L'objet à lire.
 * @param {string[]} paths  - Les chemins (`"system.fq.mana.max"`).
 *
 * @returns {number} La valeur, 0 si aucun chemin n'en porte.
 */
export function readNumber(object, paths) {
    for (const path of paths) {
        const value = path.split(".").reduce((node, key) => node?.[key], object);
        if (value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))) {
            return Number(value);
        }
    }
    return 0;
}

/**
 * Un nombre écrit dans la langue de l'interface, à une décimale au plus.
 *
 * @param {number} value - Le nombre.
 *
 * @returns {string} Le nombre formaté (`5,7`).
 */
export function formatNumber(value) {
    return new Intl.NumberFormat(game.i18n?.lang, {maximumFractionDigits: 1}).format(value);
}

/**
 * Un modificateur écrit avec son signe (`+2`, `-1`, `+0`).
 *
 * @param {number} value - Le modificateur.
 *
 * @returns {string} Le modificateur signé.
 */
export function formatSigned(value) {
    return new Intl.NumberFormat(game.i18n?.lang, {signDisplay: "always"}).format(value);
}

/**
 * Exécute une action dès que l'élément est dans la page.
 *
 * dnd5e rend une étape d'avancement HORS de la page, puis l'insère dans la
 * fenêtre une fois le rendu terminé. Les tuiles peuvent donc être posées avant
 * l'insertion — c'est le cas après Précédent ou Suivant, quand le deck est déjà
 * lu — et ce qui exige la page (rendre le focus, mesurer la fenêtre) attend que
 * dnd5e ait fini, c'est-à-dire la fin des tâches en cours.
 *
 * @param {HTMLElement} element  - La racine du flux.
 * @param {function(): void} callback - L'action à exécuter.
 *
 * @returns {void}
 */
export function whenInPage(element, callback) {
    if (element.isConnected) {
        callback();
        return;
    }
    setTimeout(() => {
        if (element.isConnected) {
            callback();
        }
    }, 0);
}

/**
 * Mémoire du dernier bouton actionné dans chaque flux d'avancement.
 *
 * dnd5e reconstruit le contenu du flux après chaque point posé : le bouton qui
 * avait le focus disparaît, et un joueur au clavier repartirait du haut de la
 * fenêtre à chaque appui. La mémoire rend le focus au même bouton de la même
 * tuile, ou à son voisin s'il vient de se désactiver.
 */
export class FocusMemory {

    /** @type {WeakMap<object, {tile: string, step: string}>} */
    #last = new WeakMap();

    /**
     * Retient le bouton actionné.
     *
     * @param {object} flow - Le flux d'avancement.
     * @param {string} tile - L'identifiant de la tuile.
     * @param {string} step - Le sens du bouton (`"add"` ou `"remove"`).
     *
     * @returns {void}
     */
    remember(flow, tile, step) {
        this.#last.set(flow, {tile, step});
    }

    /**
     * Rend le focus au bouton retenu, une seule fois.
     *
     * @param {object} flow - Le flux d'avancement.
     * @param {function(string, string): ?HTMLElement} find - Donne le bouton d'une
     *   tuile pour un sens, ou null.
     *
     * @returns {void}
     */
    restore(flow, find) {
        const last = this.#last.get(flow);
        if (!last) {
            return;
        }
        this.#last.delete(flow);
        const other = last.step === "add" ? "remove" : "add";
        const target = [find(last.tile, last.step), find(last.tile, other)]
            .find(button => button && !button.disabled);
        target?.focus?.();
    }
}
