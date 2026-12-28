/**
 * Le changement qui fait agir un effet au début du tour de son porteur : dégâts
 * ou soins par tour, lancés par le moteur (`Damage.damageOverTime`).
 *
 * @type {string}
 */
export const TICK_KEY = "system.fq.bonus.dot";

/**
 * Échéance des effets qui agissent au début du tour de leur porteur.
 *
 * Foundry v14 date un effet du combattant DONT C'EST LE TOUR quand il est posé,
 * et l'expire au DÉBUT du tour de ce combattant, une fois sa durée écoulée — avant
 * que le hook de tour du moteur ne lance les dégâts ou soins par tour. Quand le
 * porteur est lui-même ce combattant (le lanceur qui se vise, typiquement), son
 * dernier tic tombe donc sur un effet déjà expiré : un soin différé d'un round
 * n'agit jamais, un effet de N rounds n'agit que N − 1 fois.
 *
 * Seul ce cas est réécrit : l'effet expire à la FIN de ce tour, après le tic. Le
 * moteur le retire de toute façon au début du tour de son porteur une fois sa
 * durée écoulée (`CombatTurn.deleteExpiredEffects`), juste après le tic : sa durée
 * visible ne change pas. Posé sur un autre combattant, un effet garde l'échéance
 * de Foundry, qui ne lui coûte aucun tic.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class EffectExpiry {

    /**
     * Les données d'effet à créer sur `actor`, avec l'échéance de fin de tour
     * quand l'effet agit à chaque début de tour, dure un nombre de rounds, et que
     * `actor` est le combattant dont c'est le tour. Inchangées sinon, et toujours
     * inchangées si elles fixent déjà leur échéance.
     *
     * @param {object} effectData             - Les données de l'effet actif.
     * @param {object} actor                  - L'acteur qui va le porter.
     * @param {?object} [combat=game.combat]  - Le combat en cours.
     *
     * @returns {object} Les données à créer (une copie quand elles changent).
     */
    static forCarrier(effectData, actor, combat = game.combat) {
        const duration = effectData?.duration;
        if (!duration || duration.expiry || duration.units !== "rounds" || !(Number(duration.value) > 0)) {
            return effectData;
        }
        // Les deux formes de données : `changes` à la racine pour un effet de
        // carte, `system.changes` pour un effet recopié d'un objet (cf.
        // `ActivityEffects`).
        if (!(effectData.system?.changes ?? effectData.changes ?? []).some(change => change?.key === TICK_KEY)) {
            return effectData;
        }
        const current = combat?.started ? combat.combatant?.actor : null;
        if (!current || !actor || (current !== actor && current.uuid !== actor.uuid)) {
            return effectData;
        }
        return {...effectData, duration: {...duration, expiry: "turnEnd"}};
    }
}
