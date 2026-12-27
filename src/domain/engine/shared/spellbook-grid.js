import CardFqSystem from "../../system/cards/card-fq-system.mjs";
import TradingCards from "../../trading/trading-cards.js";
import {fqClassChoices} from "../../classes.js";

/**
 * Fonctions pures de préparation de la grille du grimoire : tri, groupement
 * par classe et calcul de l'état de distribution. Aucune dépendance à
 * `ApplicationV2` ni au DOM — la vue du grimoire (`SpellbookView`) les
 * consomme mais elles restent testables indépendamment d'elle.
 */

/**
 * Trie des cartes par niveau croissant puis par nom localisé — transcription
 * fidèle de `FqCardsSheet#_prepareCards`, le comportement de référence tant
 * que la feuille du grimoire n'est pas retirée (phase 4). Ne mute jamais le
 * tableau reçu : la source peut être `spellBook.cards.contents`, un tableau
 * vivant du document Foundry.
 *
 * @param {Card[]} cards - Les cartes à trier.
 *
 * @returns {Card[]} Un nouveau tableau, trié par niveau puis par nom.
 */
export function sortCardsByLevelThenName(cards) {
    const level = card => {
        const value = Number(card.system?.fq?.level);
        return Number.isFinite(value) ? value : 0;
    };
    return [...cards].sort((a, b) =>
        level(a) - level(b) || game.i18n.localize(a.name).localeCompare(game.i18n.localize(b.name)));
}

/**
 * Calcule l'état de distribution d'une carte du grimoire dans le deck du
 * joueur — même prédicat que `FqCardsSheet#_preparePartContext`
 * (`deck.cards.filter(c => c.name === card.name).length`), sans filtre sur
 * l'état de pioche des cartes du deck : Foundry laisse l'originale dans le
 * deck (marquée `drawn`) à la pioche, le compte reste donc juste en combat
 * (BOOK-07). N'est jamais appelée comme critère de tri — toujours APRÈS le
 * tri, en pure annotation (D-14).
 *
 * `spare` est la marge du deck au-dessus de son plancher
 * (cf. {@link TradingCards.deckMinSize}) : le nombre de cartes qu'il peut
 * encore perdre. `locked` signale qu'il n'en reste aucune — retirer ne serait-ce
 * qu'un exemplaire de cette carte ferait passer le deck sous son plancher, il
 * faut d'abord ajouter d'autres cartes. Le plancher (`min`) voyage avec l'état,
 * pour que l'affichage puisse le nommer sans relire le deck.
 *
 * @param {Card}   card    - La carte du grimoire.
 * @param {Cards}  [deck]  - Le deck du joueur (absent = 0 exemplaire).
 *
 * @returns {{count: number, max: number, state: "none"|"partial"|"full", locked: boolean, min: number, spare: number}}
 *     L'état de distribution.
 */
export function computeCopyState(card, deck) {
    const rawMax = card.system?.fq?.maxSameCard;
    const max = Number.isFinite(rawMax) ? rawMax : 1;
    const count = deck ? deck.cards.filter(c => c.name === card.name).length : 0;
    const state = count === 0 ? "none" : count >= max ? "full" : "partial";
    const min = TradingCards.deckMinSize(deck);
    const spare = Math.max(0, TradingCards.countDeckCards(deck) - min);
    const locked = count > 0 && spare < 1;
    return {count, max, state, locked, min, spare};
}

/**
 * Détermine ce qu'ajoute le clic sur une carte, à partir de l'état de
 * distribution déjà calculé par `computeCopyState` : UN exemplaire, ou tous
 * ceux qui manquent quand le geste demande le lot (`all`, Maj enfoncée). Au
 * maximum, rien.
 *
 * Décider sur `count`/`max` plutôt que sur `state` rend la fonction robuste à
 * un deck déjà en dépassement (compte supérieur au maximum sur un vieux deck) :
 * la décision reste `none` et le geste ne peut jamais aggraver la situation —
 * c'est l'unique garantie de plafond de ce chemin, le garde-fou de plafond
 * existant du module n'étant câblé que sur le hook de transfert de l'API
 * `Cards`, jamais sur un appel direct à la couche document. Ne lit jamais
 * `card` ni `deck` et ne recalcule jamais l'état.
 *
 * @param {{count: number, max: number}} copies - L'état de distribution.
 * @param {boolean} [all=false] - Vrai pour compléter jusqu'au maximum.
 *
 * @returns {{action: "create"|"none", count: number}} L'action à effectuer et le nombre d'exemplaires concernés.
 */
export function computeAddAction(copies, all = false) {
    if (copies.count >= copies.max) {
        return {action: "none", count: 0};
    }
    return {action: "create", count: all ? copies.max - copies.count : 1};
}

/**
 * Détermine ce que retire le clic droit sur une carte, à partir de l'état de
 * distribution déjà calculé par `computeCopyState` : UN exemplaire, ou tous
 * quand le geste demande le lot (`all`, Maj enfoncée). Sans exemplaire, rien.
 *
 * Le retrait est refusé (`locked`) dès qu'il ferait passer le deck sous son
 * plancher — c'est-à-dire dès qu'il dépasse la marge `spare`. Décider ici, sur
 * tout ce que le geste retire, est indispensable : le hook `preDeleteCard` ne
 * voit qu'une carte à la fois et ne peut pas, seul, empêcher un retrait groupé
 * de franchir le plancher. Un lot refusé n'est jamais retiré en partie : le
 * geste fait ce qu'il annonce, ou rien.
 *
 * Un état sans marge connue (`spare` absent) n'a pas de plancher.
 *
 * @param {{count: number, spare?: number}} copies - L'état de distribution.
 * @param {boolean} [all=false] - Vrai pour retirer tous les exemplaires.
 *
 * @returns {{action: "remove"|"locked"|"none", count: number}} L'action à effectuer et le nombre d'exemplaires concernés.
 */
export function computeRemoveAction(copies, all = false) {
    if (copies.count <= 0) {
        return {action: "none", count: 0};
    }
    const count = all ? copies.count : 1;
    if (count > (copies.spare ?? Infinity)) {
        return {action: "locked", count: 0};
    }
    return {action: "remove", count};
}

/**
 * Détermine si une carte du grimoire satisfait la combinaison de filtres
 * actifs (D3-06, ET logique) : classe, niveau, recherche par nom localisé.
 * Un critère valant la chaîne vide est toujours satisfait — c'est ainsi que
 * « toutes les classes », « tous les niveaux » et un champ de recherche vide
 * restent neutres. La classe se compare par égalité stricte, le niveau en
 * convertissant celui de la carte en chaîne (le critère vient d'un contrôle
 * de formulaire), la recherche est une sous-chaîne insensible à la casse sur
 * le nom, sans normalisation des accents ni recherche approchée (UI-SPEC §2).
 * Reçoit des métadonnées déjà extraites, jamais l'instance `Card` ni le deck,
 * pour rester composable côté DOM sans re-résoudre une carte par identifiant
 * (D3-07 : purement local à l'affichage). N'entre jamais dans un comparateur
 * de tri, comme `computeCopyState` (D-14).
 *
 * @param {{classKey: string, level: number|string, name: string}} cardMeta - Les métadonnées déjà extraites de la carte.
 * @param {{classKey: string, level: string, search: string}} filters - L'état de filtre courant (chaînes vides = inactif).
 *
 * @returns {boolean} Vrai si la carte doit rester visible.
 */
export function matchesSpellbookFilters(cardMeta, filters) {
    if (filters.classKey && cardMeta.classKey !== filters.classKey) {
        return false;
    }
    if (filters.level && String(cardMeta.level) !== filters.level) {
        return false;
    }
    if (filters.search && !cardMeta.name.toLowerCase().includes(filters.search.toLowerCase())) {
        return false;
    }
    return true;
}

/**
 * Liste les niveaux distincts présents parmi les cartes du grimoire, triés
 * par ordre croissant (UI-SPEC §2 — l'option « tous les niveaux » n'est PAS
 * produite ici, c'est le gabarit qui l'ajoute en première position). Le repli
 * sur un niveau absent, nul ou non numérique est exactement celui de
 * `sortCardsByLevelThenName` — un niveau non fini vaut zéro — pour que le
 * menu déroulant et le tri de la grille ne puissent jamais diverger.
 *
 * @param {Card[]} cards - Les cartes débloquées du grimoire.
 *
 * @returns {number[]} Les niveaux distincts, triés par ordre croissant.
 */
export function buildLevelOptions(cards) {
    const level = card => {
        const value = Number(card.system?.fq?.level);
        return Number.isFinite(value) ? value : 0;
    };
    return [...new Set(cards.map(level))].sort((a, b) => a - b);
}

/**
 * Groupe des cartes déjà triées par leur classe FQ (`system.fq.class`), avec
 * repli sur `CardFqSystem.NEUTRAL_CLASS` quand la valeur est absente. L'ordre
 * interne de chaque groupe est celui d'entrée — jamais retrié ici (D-14 :
 * l'ordre d'affichage ne dépend jamais de l'état de distribution).
 *
 * @param {Card[]} sortedCards - Les cartes déjà triées par `sortCardsByLevelThenName`.
 *
 * @returns {Map<string, Card[]>} Les cartes groupées, keyées par identifiant de classe.
 */
export function groupCardsByClass(sortedCards) {
    const groups = new Map();
    for (const card of sortedCards) {
        const key = card.system?.fq?.class ?? CardFqSystem.NEUTRAL_CLASS;
        if (!groups.has(key)) {
            groups.set(key, []);
        }
        groups.get(key).push(card);
    }
    return groups;
}

/**
 * Localise un identifiant de classe FQ (`"runic-warrior"`) en libellé humain.
 *
 * La clé vient du registre (`domain/classes.js`), qui la tient de la classe
 * elle-même : un module de contenu nomme ses clés dans son propre espace, et
 * `FQCARDENGINE.Class<PascalCase>` ne les trouverait pas.
 *
 * Le repli sur cette construction reste nécessaire pour une classe ABSENTE du
 * registre : une carte garde sa classe quand le module qui l'apportait n'est plus
 * installé, et son libellé est encore dans les fichiers de langue du moteur.
 *
 * Renvoie le repli — l'identifiant brut par défaut — si aucune clé n'aboutit :
 * c'est la façon dont Foundry signale une clé manquante, `game.i18n.localize`
 * renvoie alors la clé demandée telle quelle.
 *
 * @param {string} classKey - L'identifiant de classe brut (`system.fq.class`).
 * @param {string} [fallback=classKey] - Le libellé à défaut de traduction, par
 *   exemple le nom de l'objet de classe.
 *
 * @returns {string} Le libellé localisé, ou le repli si non localisable.
 */
export function localizeClassKey(classKey, fallback = classKey) {
    const pascalCase = classKey.split("-").map(segment => segment.charAt(0).toUpperCase() + segment.slice(1)).join("");
    const key = fqClassChoices()[classKey] ?? `FQCARDENGINE.Class${pascalCase}`;
    const localized = game.i18n.localize(key);
    return localized === key ? fallback : localized;
}

/**
 * Orchestre la chaîne complète de préparation de la grille du grimoire : trie
 * les cartes, les groupe par classe, puis annote chaque carte de son état de
 * distribution. L'annotation d'état arrive toujours en dernier et n'entre
 * jamais dans un comparateur (D-14). Les groupes sont ordonnés entre eux par
 * libellé de classe localisé.
 *
 * @param {Card[]} cards - Les cartes débloquées du grimoire (non triées).
 * @param {Cards}  [deck] - Le deck du joueur, pour le calcul des exemplaires.
 *
 * @returns {{isEmpty: boolean, groups: {classKey: string, classLabel: string, count: number, entries: {card: Card, copies: object}[]}[]}}
 *   L'état préparé de la grille.
 */
export function buildSpellbookGroups(cards, deck) {
    if (!cards.length) {
        return {isEmpty: true, groups: []};
    }
    const sorted = sortCardsByLevelThenName(cards);
    const grouped = groupCardsByClass(sorted);
    const groups = [...grouped.entries()].map(([classKey, groupCards]) => ({
        classKey,
        classLabel: localizeClassKey(classKey),
        count: groupCards.length,
        entries: groupCards.map(card => ({card, copies: computeCopyState(card, deck)}))
    }));
    groups.sort((a, b) => a.classLabel.localeCompare(b.classLabel));
    return {isEmpty: false, groups};
}
