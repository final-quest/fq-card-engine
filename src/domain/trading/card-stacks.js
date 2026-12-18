/**
 * Types FQ des jeux de cartes et résolution du jeu d'un ACTEUR.
 *
 * Module volontairement SANS dépendance : `domain/actor-context.js` comme
 * `domain/trading/trading-cards.js` en ont besoin, et `trading-cards.js` dépend
 * déjà de `domain/constants.js`, lui-même adossé au contexte d'acteur. Loger ici
 * les constantes et la recherche d'un jeu brise ce cycle sans import « sûr ».
 */

/**
 * L'acteur du monde portant cet id.
 *
 * Passe par `fromUuidSync` et non par la collection `game.actors`, dont l'accès
 * est banni dans ce module (cf. `eslint.config.js`) : un acteur se résout par
 * son document, jamais par un balayage de la collection.
 *
 * @param {string} [actorId] - L'id de l'acteur.
 *
 * @returns {object|undefined} L'acteur, ou undefined s'il n'existe pas.
 */
export function actorOf(actorId) {
    if (!actorId) {
        return undefined;
    }
    return globalThis.fromUuidSync?.(`Actor.${actorId}`) ?? undefined;
}

export const DECK_TYPE = "DECK";
export const HAND_TYPE = "HAND";
export const PILE_TYPE = "PILE";
export const SPELLBOOK_TYPE = "SPELLBOOK";

/**
 * Le jeu de cartes FQ d'un ACTEUR pour un type donné.
 *
 * `system.fq.owner` porte un id d'ACTEUR : un jeu appartient au personnage, pas
 * à l'utilisateur qui le joue. La recherche ne juge donc AUCUN droit — c'est une
 * question d'appartenance, posée aussi bien sur ses propres personnages (barre
 * de main) que sur ceux d'autrui (pioche de début de tour menée par le MJ,
 * prédicat « la cible a-t-elle une main »). Les droits d'écriture tiennent, eux,
 * à l'`ownership` du document, recopié depuis l'acteur à la création du jeu.
 *
 * @param {string} [actorId] - L'id de l'acteur propriétaire.
 * @param {string} typeFq    - Le type FQ du jeu (DECK, HAND, PILE, SPELLBOOK).
 *
 * @returns {Cards|undefined} Le premier jeu trouvé, ou undefined.
 */
export function findStack(actorId, typeFq) {
    if (!actorId) {
        return undefined;
    }
    return game.cards?.find(cards => cards.system?.fq?.type === typeFq
        && cards.system?.fq?.owner === actorId);
}

/**
 * L'ACTEUR auquel appartient un jeu de cartes FQ.
 *
 * Lecture unique de `system.fq.owner` comme id d'acteur : c'est par elle que le
 * jeu d'une carte sait de qui il prélève les ressources — la main dont la carte
 * sort désigne son porteur, jamais l'utilisateur qui clique.
 *
 * @param {Cards} [stack] - Le jeu de cartes (main, deck, défausse, grimoire).
 *
 * @returns {object|undefined} L'acteur propriétaire, ou undefined.
 */
export function stackActor(stack) {
    return actorOf(stack?.system?.fq?.owner);
}

/**
 * Les acteurs du monde pourvus d'une main FQ, quels qu'en soient les droits.
 *
 * La liste se déduit des MAINS elles-mêmes, et non d'un balayage des acteurs :
 * « avoir une main FQ » est une propriété du jeu de cartes, et c'est lui qui
 * nomme son porteur.
 *
 * @returns {object[]} Les acteurs porteurs d'une main (tableau vide si aucun).
 */
export function actorsWithHand() {
    return [...(game.cards ?? [])]
        .filter(stack => stack.system?.fq?.type === HAND_TYPE)
        .map(stack => actorOf(stack.system?.fq?.owner))
        .filter(Boolean);
}
