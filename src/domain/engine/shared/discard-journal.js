import {socket} from "../../../hook/integration/socketlib.hook.js";
import CombatRef from "./combat-ref.js";
import CombatJournal from "./combat-journal.js";

/**
 * Le journal des DÉFAUSSES d'un combat : les cartes qui quittent une main sans
 * être jouées.
 *
 * Trois gestes y mènent, et le journal dit lequel ({@link DiscardJournal.CAUSE}) :
 * la carte payée comme coût en défausse d'une autre (`DiscardCost`), la carte
 * sacrifiée contre un point d'action (`DiscardForAction`, Maj + clic), et la
 * carte retirée d'une main par le MJ (`PlayCard.discardCard`).
 *
 * Un journal À PART (`flags.fq.discards` du combat) et non une entrée de plus
 * dans celui des cartes jouées (`flags.fq.logs`) : les conditions de carte
 * lisent ce dernier pour savoir ce qui vient d'être JOUÉ (cf. `CardCondition`),
 * et une défausse n'est pas un jeu. Aucun prédicat du moteur ne lit ce
 * journal-ci — il sert aux modules qui mesurent ce que devient une carte
 * (FQ Arcades).
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class DiscardJournal {

    /**
     * Pourquoi une carte quitte la main sans être jouée.
     *
     * @type {Readonly<{COST: string, ACTION: string, MANUAL: string}>}
     */
    static CAUSE = Object.freeze({COST: "cost", ACTION: "action", MANUAL: "manual"});

    /**
     * Consigne des cartes qui viennent d'être défaussées. Appelée par le client
     * qui défausse ; l'écriture, elle, est menée par le MJ ({@link DiscardJournal.write}),
     * seul à pouvoir modifier le combat. Sans objet hors combat.
     *
     * Le journal ne sert qu'à la mesure : son échec (aucun MJ connecté) est
     * consigné en console et ne défait jamais une défausse déjà faite.
     *
     * @param {?string} actorId - L'id de l'acteur dont la main perd ces cartes.
     * @param {Card[]}  cards   - Les cartes défaussées.
     * @param {string}  cause   - Pourquoi (cf. {@link DiscardJournal.CAUSE}).
     *
     * @returns {Promise<void>}
     */
    static async report(actorId, cards, cause) {
        const names = DiscardJournal.#names((cards ?? []).map(card => card?.name));
        if (!game.combat || !names.length) {
            return;
        }
        try {
            await socket.executeAsGM("logCardsDiscarded", actorId ?? null, names, cause, CombatRef.current());
        } catch (error) {
            console.error("fq-card-engine | Défausse non consignée au journal du combat", error);
        }
    }

    /**
     * Écrit une défausse dans les flags du combat où elle a lieu. S'exécute chez le MJ
     * (socket `logCardsDiscarded`), comme `PlayCard.logCardPlayed`.
     *
     * UNE entrée par défausse, quel que soit le nombre de cartes : un coût de
     * trois cartes écrit une entrée qui les nomme toutes les trois, pour que la
     * dernière entrée d'une écriture dise toujours tout ce qu'elle a ajouté.
     *
     * @param {?string}  actorId    - L'id de l'acteur dont la main perd ces cartes.
     * @param {string[]} cardNames  - Les noms (clés i18n) des cartes défaussées.
     * @param {string}   cause      - Pourquoi (cf. {@link DiscardJournal.CAUSE}).
     * @param {?string}  [combatId] - Le combat où la défausse a lieu, dit par celui qui défausse
     *                                (cf. {@link CombatRef}) : le MJ écrit dans celui-là, et non
     *                                dans celui qu'il affiche. Omis, le combat affiché, comme avant.
     *
     * @returns {Promise<void>} Résolue quand l'entrée est écrite, à son tour
     *          parmi les écritures du combat (cf. {@link CombatJournal}). Une
     *          écriture refusée est consignée en console.
     */
    static async write(actorId, cardNames, cause, combatId = undefined) {
        const cards = DiscardJournal.#names(cardNames);
        const combat = CombatRef.resolve(combatId);
        if (!combat || !cards.length) {
            return;
        }
        const entry = {
            actorId: actorId ?? null,
            cards,
            cause,
            round: combat.round,
            turn: combat.turn
        };
        try {
            await CombatJournal.append(combat, "discards", entry);
        } catch (error) {
            console.error("fq-card-engine | Défausse non consignée au journal du combat", error);
        }
    }

    /**
     * Les noms de carte exploitables d'une liste : des chaînes non vides.
     *
     * @param {Array<*>} names - Les noms reçus.
     *
     * @returns {string[]} Les noms retenus, dans l'ordre.
     */
    static #names(names) {
        return (names ?? []).filter(name => typeof name === "string" && name !== "");
    }
}
