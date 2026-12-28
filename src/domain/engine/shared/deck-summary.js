/**
 * Résumé d'un deck : ce que ses cartes coûtent et ce qu'elles font, compté sur
 * ses exemplaires — une carte présente trois fois compte trois fois. Fonctions
 * pures, sans DOM : `SpellbookSummary` les peint dans le grimoire.
 *
 * Une carte se lit sur son PREMIER choix, celui que sa face affiche
 * (`DisplayCard.buildBaseCardRenderData`).
 */

/** La clé de la tranche des coûts variables : ils dépendent d'une variable (X, Y) ou d'une caractéristique. */
export const VARIABLE_COST = "X";

/**
 * Les tranches de la courbe des coûts en points d'action, dans l'ordre où elles
 * se lisent. La dernière recueille les coûts variables, qui n'ont pas de place
 * sur l'échelle.
 * @type {ReadonlyArray<{key: string, label: string, min: number, max: number}>}
 */
export const ACTION_BUCKETS = Object.freeze([
    {key: "0", label: "0", min: 0, max: 0},
    {key: "1-3", label: "1–3", min: 1, max: 3},
    {key: "4-6", label: "4–6", min: 4, max: 6},
    {key: "7-9", label: "7–9", min: 7, max: 9},
    {key: "10-12", label: "10–12", min: 10, max: 12},
    {key: "13+", label: "13+", min: 13, max: Infinity},
    {key: VARIABLE_COST, label: "X", min: NaN, max: NaN}
].map(bucket => Object.freeze(bucket)));

/**
 * Les rôles qu'une carte peut tenir, dans l'ordre où ils se lisent. Une carte
 * en tient plusieurs quand elle fait plusieurs choses (dégâts et pioche) ;
 * `effect` est celui d'une carte qui n'inflige, ne soigne, ne pioche ni
 * n'invoque rien, et `reactive` s'ajoute aux autres.
 * @type {ReadonlyArray<string>}
 */
export const DECK_ROLES = Object.freeze(["damage", "heal", "effect", "draw", "summon", "reactive"]);

/**
 * Lit un montant de carte (`action`, `mana`, `zeal`). Le moteur écrit un coût
 * en négatif et un gain en positif ; un champ vide ne coûte ni ne rend rien.
 * Un montant qui n'est pas un nombre — une variable (`-XXX`), une
 * caractéristique (`-6+@con`), un dé (`1d2`) — n'a pas de valeur connue ici :
 * seul son signe de tête dit s'il coûte.
 *
 * @param {*} raw - Le montant tel que la carte le porte.
 *
 * @returns {{known: boolean, value: number, negative: boolean}} Sa valeur quand
 *     elle est connue (0 sinon), et s'il s'agit d'un coût.
 */
export function readAmount(raw) {
    const text = String(raw ?? "").trim();
    if (!text) {
        return {known: true, value: 0, negative: false};
    }
    const value = Number(text);
    if (Number.isFinite(value)) {
        return {known: true, value, negative: value < 0};
    }
    return {known: false, value: 0, negative: text.startsWith("-")};
}

/**
 * Indique si un champ de carte dit quelque chose : ni vide, ni nul.
 *
 * @param {*} raw - Le champ (`damage`, `heal`, `draw`).
 *
 * @returns {boolean} True si la carte fait ce que le champ décrit.
 */
function isFilled(raw) {
    const text = String(raw ?? "").trim();
    return text !== "" && text !== "0";
}

/**
 * Les rôles que tient un choix de carte.
 *
 * @param {object} choice - Le choix lu.
 *
 * @returns {string[]} Ses rôles, parmi `DECK_ROLES`.
 */
export function rolesOf(choice) {
    const roles = [];
    if (isFilled(choice.damage)) {
        roles.push("damage");
    }
    if (isFilled(choice.heal)) {
        roles.push("heal");
    }
    if (isFilled(choice.draw)) {
        roles.push("draw");
    }
    if (choice.minions?.length) {
        roles.push("summon");
    }
    if (!roles.length) {
        roles.push("effect");
    }
    if (choice.reactive) {
        roles.push("reactive");
    }
    return roles;
}

/**
 * La tranche de la courbe où tombe un coût connu en points d'action : la
 * première dont il ne dépasse pas le haut. Un coût à virgule (3,5) tombe ainsi
 * dans la tranche du dessus au lieu de n'en trouver aucune.
 *
 * @param {number} cost - Le coût, positif ou nul.
 *
 * @returns {string} La clé de sa tranche.
 */
function bucketOf(cost) {
    return ACTION_BUCKETS.find(bucket => cost <= bucket.max).key;
}

/**
 * Met en liste les cartes comptées sous une même rubrique : les plus présentes
 * d'abord, puis par nom.
 *
 * @param {Map<string, number>} names - Le nombre d'exemplaires par nom de carte.
 *
 * @returns {Array<{name: string, count: number}>} Les cartes, triées.
 */
function listOf(names) {
    return [...names]
        .map(([name, count]) => ({name, count}))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/**
 * Résume un deck à partir de ses cartes, une par exemplaire.
 *
 * - `action` : la courbe des coûts en points d'action. Une carte qui ne coûte
 *   rien, ou qui rend des points d'action, est à 0 ; un coût variable a sa
 *   propre tranche et n'entre pas dans la moyenne.
 * - `mana` : les cartes qui en coûtent, et ce qu'il faudrait pour les jouer
 *   toutes une fois (`variable` compte celles dont le coût dépend d'une
 *   variable, absentes du total).
 * - `zeal` : les cartes qui en donnent, celles qui en coûtent.
 * - `roles` : ce que font les cartes, un rôle absent restant dans la liste à 0.
 *
 * @param {Iterable<object>} cards - Les cartes du deck (nom et `system.fq`).
 *
 * @returns {{
 *     total: number,
 *     action: {buckets: Array<{key: string, label: string, count: number, cards: Array<{name: string, count: number}>}>, average: ?number},
 *     mana: {cards: number, total: number, variable: number},
 *     zeal: {gives: number, costs: number},
 *     roles: Array<{key: string, count: number, cards: Array<{name: string, count: number}>}>
 * }} Le résumé.
 */
export function summarizeDeck(cards) {
    const buckets = new Map(ACTION_BUCKETS.map(bucket => [bucket.key, new Map()]));
    const roles = new Map(DECK_ROLES.map(role => [role, new Map()]));
    const tally = (names, name) => names.set(name, (names.get(name) ?? 0) + 1);
    const mana = {cards: 0, total: 0, variable: 0};
    const zeal = {gives: 0, costs: 0};
    let total = 0;
    let knownCosts = 0;
    let costSum = 0;
    for (const card of cards ?? []) {
        const choice = card?.system?.fq?.choices?.[0] ?? {};
        const name = game.i18n.localize(card?.name ?? "");
        total++;

        const action = readAmount(choice.action);
        if (!action.known && action.negative) {
            tally(buckets.get(VARIABLE_COST), name);
        } else {
            const cost = action.negative ? -action.value : 0;
            tally(buckets.get(bucketOf(cost)), name);
            knownCosts++;
            costSum += cost;
        }

        const manaAmount = readAmount(choice.mana);
        if (manaAmount.negative) {
            mana.cards++;
            mana.total -= manaAmount.value;
            mana.variable += manaAmount.known ? 0 : 1;
        }

        const zealAmount = readAmount(choice.zeal);
        if (zealAmount.negative) {
            zeal.costs++;
        } else if (!zealAmount.known || zealAmount.value > 0) {
            zeal.gives++;
        }

        for (const role of rolesOf(choice)) {
            tally(roles.get(role), name);
        }
    }
    const countOf = names => [...names.values()].reduce((sum, count) => sum + count, 0);
    return {
        total,
        action: {
            buckets: ACTION_BUCKETS.map(({key, label}) => ({
                key, label, count: countOf(buckets.get(key)), cards: listOf(buckets.get(key))
            })),
            average: knownCosts ? costSum / knownCosts : null
        },
        mana,
        zeal,
        roles: DECK_ROLES.map(key => ({key, count: countOf(roles.get(key)), cards: listOf(roles.get(key))}))
    };
}
