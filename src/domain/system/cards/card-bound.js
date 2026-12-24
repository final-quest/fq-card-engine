/**
 * Les BORNES d'un choix de carte — portée maximale, nombre de cibles, charges
 * de rejouabilité — et leur valeur « sans limite ».
 *
 * Une borne sans limite s'écrit en toutes lettres dans son champ, comme les
 * autres mots-clés de carte (`passif`, `auto`, `ephemere`) : `infini`. Elle
 * s'écrivait jusque-là par un très grand nombre — `9999`, `99999999`,
 * `999999999` selon la carte —, que le moteur devait deviner par des seuils
 * dispersés (« au-delà de 99 », « au-delà de 100 »). Ce module est désormais
 * le SEUL endroit qui sait reconnaître une borne sans limite, et le seul qui
 * tolère encore l'ancienne écriture : les cartes déjà copiées dans un monde la
 * portent toujours.
 *
 * Deux formes, deux usages :
 * - le MOT-CLÉ voyage avec le contenu de la carte. C'est lui qui s'écrit dans
 *   le journal de combat et qui traverse le socket — `Infinity` n'y survivrait
 *   pas, JSON le rendant `null` ;
 * - `Infinity` n'existe qu'au moment de COMPARER ({@link CardBound.valueOf}) :
 *   aucune distance ni aucun compte ne le dépasse, sans cas particulier.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CardBound {

    /**
     * Le mot-clé d'une borne sans limite, tel qu'il s'écrit dans les champs
     * `maxReach`, `nbTargets` et `replayable` d'un choix de carte.
     * @type {string}
     */
    static UNLIMITED = "infini";

    /**
     * Le symbole affiché pour une borne sans limite.
     * @type {string}
     */
    static SYMBOL = "∞";

    /**
     * Le plancher de l'ancienne écriture : `9999` est le plus petit des grands
     * nombres qui ont servi de « sans limite ». Tout nombre qui l'atteint est lu
     * comme tel — y compris une ancienne rejouabilité déjà décomptée
     * (`99999998`), que le moteur réécrivait à chaque jeu. Une vraie borne, même
     * généreuse (`150` charges), reste un nombre.
     * @type {number}
     */
    static #LEGACY_FLOOR = 9999;

    /**
     * Indique si une borne est sans limite : le mot-clé {@link CardBound.UNLIMITED},
     * un `Infinity` déjà résolu, ou l'ancienne écriture par un très grand nombre.
     *
     * @param {string|number} [value] - La borne, brute ou résolue.
     *
     * @returns {boolean} True si la borne est sans limite.
     */
    static isUnlimited(value) {
        if (value === CardBound.UNLIMITED || value === Infinity) {
            return true;
        }
        if (typeof value !== "number" && typeof value !== "string") {
            return false;
        }
        return String(value).trim() !== "" && Number(value) >= CardBound.#LEGACY_FLOOR;
    }

    /**
     * La valeur à COMPARER d'une borne : `Infinity` si elle est sans limite,
     * sinon la borne elle-même, inchangée (un nombre déjà résolu, ou l'absence
     * de borne). À ne pas écrire dans un contenu de carte : c'est le mot-clé qui
     * s'y garde.
     *
     * @param {string|number} [value] - La borne, brute ou résolue.
     *
     * @returns {string|number|undefined} `Infinity`, ou la borne telle quelle.
     */
    static valueOf(value) {
        return CardBound.isUnlimited(value) ? Infinity : value;
    }

    /**
     * Le texte à AFFICHER d'une borne : « ∞ » si elle est sans limite, sinon la
     * borne elle-même.
     *
     * @param {string|number} [value] - La borne, brute ou résolue.
     *
     * @returns {string|number|undefined} Le symbole, ou la borne telle quelle.
     */
    static label(value) {
        return CardBound.isUnlimited(value) ? CardBound.SYMBOL : value;
    }
}
