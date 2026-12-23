/**
 * Quelle carte est derrière ce qui arrive en combat.
 *
 * Une carte jouée bouge des points de vie en plusieurs écritures — une par
 * cible, deux quand des points de vie temporaires absorbent une part du coup,
 * une de plus pour ce qu'elle coûte ou rend à son lanceur. Rien, sur ces
 * écritures, ne dit de quelle carte elles viennent : le journal du combat
 * (`PlayCard.logCardPlayed`) n'est écrit qu'APRÈS elles, et il porte ce que la
 * carte a annoncé, pas ce qui a réellement bougé — un coup de 30 sur une cible à
 * 5 points de vie n'en retire que 5.
 *
 * Cette estampille le dit À CÔTÉ, sans toucher au jeu, de deux façons :
 * - sur le moment, elle voyage dans les options de chaque mise à jour de points
 *   de vie de la carte ({@link PlaySource.update}), que Foundry porte jusqu'à
 *   chaque client — même convention que les dégâts par tour
 *   (`TickSources.updateOptions`), sous la clé `play` ;
 * - dans la durée, la carte reste écrite sur ce qu'elle LAISSE derrière elle :
 *   les effets qu'elle pose et les sbires qu'elle invoque
 *   ({@link PlaySource.currentSource}), dont les dégâts viendront bien après.
 *
 * Un module qui mesure les combats (FQ Arcades) y lit quelle carte, quel choix
 * et quel jeu ont fait bouger des points de vie.
 *
 * Elle ne concerne que les CARTES : une attaque d'arme ou une activité d'objet
 * dnd5e n'en porte pas.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class PlaySource {

    /**
     * L'espace du module, celui des options de mise à jour.
     *
     * @type {string}
     */
    static FLAG_SCOPE = "fq-card-engine";

    /**
     * Les jeux de carte en cours de résolution sur CE client, du plus ancien au
     * plus récent. Une pile et non une case : une carte réactive peut se
     * résoudre pendant qu'une autre attend ses dés.
     *
     * @type {object[]}
     */
    static #open = [];

    /**
     * L'estampille d'un jeu de carte.
     *
     * `id` distingue deux jeux de la même carte : toutes les écritures d'UN jeu
     * le partagent, ce qui permet d'additionner ce qu'il a fait à plusieurs
     * cibles sans dépendre de l'ordre d'arrivée des mises à jour.
     *
     * @param {?object} actor       - L'acteur pour qui la carte est jouée.
     * @param {?Card}   card        - La carte jouée.
     * @param {?object} cardContent - Le choix joué.
     *
     * @returns {{id: string, actorId: ?string, cardName: string, choiceName: ?string}|null}
     *          L'estampille, ou null sans carte nommée.
     */
    static of(actor, card, cardContent) {
        if (!card?.name) {
            return null;
        }
        return {
            id: foundry.utils.randomID(),
            actorId: actor?.id ?? null,
            cardName: card.name,
            choiceName: cardContent?.name || null
        };
    }

    /**
     * Ouvre la résolution d'un jeu de carte : jusqu'à {@link PlaySource.close},
     * ce que la carte crée — effets, sbires — est estampillé à son nom.
     *
     * @param {?object} actor       - L'acteur pour qui la carte est jouée.
     * @param {?Card}   card        - La carte jouée.
     * @param {?object} cardContent - Le choix joué.
     *
     * @returns {?object} L'estampille du jeu (cf. {@link PlaySource.of}), ou null.
     */
    static open(actor, card, cardContent) {
        const play = PlaySource.of(actor, card, cardContent);
        if (play) {
            PlaySource.#open.push(play);
        }
        return play;
    }

    /**
     * Referme la résolution d'un jeu de carte. Retire CE jeu et lui seul, où
     * qu'il soit dans la pile : deux cartes qui se résolvent en même temps ne
     * se referment pas forcément dans l'ordre où elles se sont ouvertes.
     *
     * @param {?object} play - L'estampille rendue par {@link PlaySource.open}.
     *
     * @returns {void}
     */
    static close(play) {
        const index = PlaySource.#open.indexOf(play);
        if (index >= 0) {
            PlaySource.#open.splice(index, 1);
        }
    }

    /**
     * La carte en cours de résolution, telle qu'elle s'écrit sur ce qu'elle
     * laisse derrière elle (effet posé, sbire invoqué). L'`id` du jeu n'y est
     * pas : il ne vaut que le temps du jeu.
     *
     * @returns {{cardName: string, choiceName: ?string}|null} La carte, ou null
     *          hors de toute résolution de carte.
     */
    static currentSource() {
        const play = PlaySource.#open.at(-1);
        return play ? {cardName: play.cardName, choiceName: play.choiceName} : null;
    }

    /**
     * Les options d'une mise à jour de points de vie due à une carte.
     *
     * @param {object} play - L'estampille du jeu (cf. {@link PlaySource.of}).
     *
     * @returns {object} Les options à passer à `actor.update`.
     */
    static updateOptions(play) {
        return {[PlaySource.FLAG_SCOPE]: {play}};
    }

    /**
     * Met à jour un acteur, en estampillant l'écriture quand une carte la cause.
     * Sans estampille, la mise à jour part exactement comme sans ce détour.
     *
     * @param {object}  actor  - L'acteur à mettre à jour.
     * @param {object}  data   - Les données de la mise à jour.
     * @param {?object} [play] - L'estampille du jeu de carte, null hors carte.
     *
     * @returns {Promise<*>} La promesse de la mise à jour.
     */
    static update(actor, data, play = null) {
        return play ? actor.update(data, PlaySource.updateOptions(play)) : actor.update(data);
    }
}
