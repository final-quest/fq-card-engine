import RollReport from "./roll-report.js";

/**
 * Jets annexes des scripts de carte.
 *
 * Un `executeEval` est évalué de façon synchrone, et Foundry ne jette un dé qu'en
 * asynchrone : `Roll#evaluateSync` refuse tout terme aléatoire (il lève, ou rend 0
 * hors mode strict). Un script ne peut donc pas jeter son dé lui-même. Il le
 * DEMANDE via la façade
 * `FqCardEngineModule.rolls.side(cardContent, {title, formula}, total => …)` ; le
 * moteur le jette juste après le script ({@link SideRoll.settle}), l'inscrit au
 * rapport de jet — fenêtre de résultat et chat, comme les jets de formules
 * d'effets — puis rend le total au rappel, qui décide de la suite.
 *
 * Ce que le rappel renvoie décide du verdict affiché :
 * - une clé i18n (ou un texte) : ce que le jet a produit, à la place de
 *   « réussite / échec » — pour un jet dont chaque face fait quelque chose ;
 * - `true` / `false` : réussite ou échec ;
 * - rien : aucun verdict, le dé et son total parlent d'eux-mêmes.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class SideRoll {

    /**
     * Demande un jet annexe pour la carte jouée. Sans formule, rien n'est demandé.
     *
     * @param {object}   cardContent      - Le choix joué, qui porte la file des jets.
     * @param {object}   options
     * @param {string}   [options.title]  - Le titre du jet (clé i18n ou texte).
     * @param {string}   options.formula  - La formule à jeter.
     * @param {Function} [onResult]       - Reçoit le total ; peut renvoyer l'issue à afficher
     *        (clé i18n), ou un booléen de réussite.
     *
     * @returns {void}
     */
    static request(cardContent, {title = "", formula} = {}, onResult = null) {
        if (!cardContent || !formula) {
            return;
        }
        (cardContent.sideRolls ??= []).push({title, formula: String(formula), onResult});
    }

    /**
     * Jette les jets annexes demandés, dans l'ordre, et inscrit chacun au rapport.
     * La file est retirée du choix AVANT les jets : elle porte des fonctions, que
     * le choix, transmis ensuite au MJ, ne doit pas emporter.
     *
     * Un jet illisible ou un rappel qui lève n'avortent pas le jeu de la carte :
     * l'erreur est consignée et le reste se résout.
     *
     * @param {object}     cardContent - Le choix joué.
     * @param {RollReport} [report]    - Le rapport de la résolution.
     *
     * @returns {Promise<void>}
     */
    static async settle(cardContent, report) {
        const pending = cardContent?.sideRolls ?? [];
        if (cardContent) {
            delete cardContent.sideRolls;
        }
        for (const {title, formula, onResult} of pending) {
            let roll;
            try {
                roll = await new Roll(formula).evaluate();
            } catch (e) {
                console.error(e);
                continue;
            }
            let result = null;
            try {
                result = await onResult?.(roll.total);
            } catch (e) {
                console.error(e);
            }
            const outcome = typeof result === "string" && result ? game.i18n.localize(result) : null;
            report?.addExtraRoll({
                title: game.i18n.localize(title),
                formula,
                dice: RollReport.diceOf(roll),
                total: roll.total,
                hit: typeof result === "boolean" ? result : (outcome ? true : null),
                outcome,
                side: true
            });
        }
    }
}
