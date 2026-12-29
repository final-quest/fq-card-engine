import Minion from "./minion.js";

/**
 * Les créatures qu'une activité d'invocation de dnd5e fait venir en plein combat.
 *
 * dnd5e sait poser le jeton d'une créature invoquée, mais il s'arrête là : le
 * jeton n'entre dans aucun combat et reste sur la scène pour toujours. La règle
 * du jeu est celle que les sbires des cartes suivent déjà :
 *
 * - une créature invoquée par un combattant entre dans SON combat, juste après
 *   lui dans l'ordre des tours ;
 * - elle quitte la scène quand ce combat se termine.
 *
 * Elle vaut pour toute activité d'invocation, jouée à la main par le MJ, par un
 * joueur ou par une IA : la marque est posée par celui qui invoque, à l'instant
 * où dnd5e prépare le jeton, et c'est le MJ qui l'inscrit au combat puis la
 * retire. Hors combat, rien ne change : l'invocation reste celle de dnd5e.
 *
 * Un autre module peut faire venir une créature sans passer par une activité
 * (`stampFrom`) : il marque lui-même le jeton qu'il crée, et la créature suit
 * la même règle. Il peut alors demander qu'elle entre juste AVANT celui qui la
 * fait venir : elle n'agit pas dans la foulée, mais au round suivant.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class SummonedCreature {

    /**
     * La clé de la marque, dans les flags du module portés par le jeton.
     * @type {string}
     */
    static FLAG = "summoned";

    /**
     * La marque d'invocation portée par un jeton.
     *
     * @param {object} [token] - Le jeton (document ou données brutes).
     *
     * @returns {{combatId: string, summonerTokenId: string, before?: boolean}|null} La marque, ou null.
     */
    static stampOf(token) {
        const stamp = token?.flags?.[FqCardEngineModule.moduleName]?.[SummonedCreature.FLAG];
        return stamp?.combatId && stamp?.summonerTokenId ? stamp : null;
    }

    /**
     * Dit si un jeton est une créature invoquée en combat.
     *
     * @param {object} [token] - Le jeton.
     *
     * @returns {boolean} Vrai s'il porte la marque.
     */
    static isSummoned(token) {
        return SummonedCreature.stampOf(token) !== null;
    }

    /**
     * Le jeton de celui qui joue l'activité : celui d'un PNJ non lié, sinon le
     * premier jeton actif d'un personnage lié.
     *
     * @param {object} [activity] - L'activité d'invocation.
     *
     * @returns {object|null} Le document du jeton, ou null.
     */
    static summonerTokenOf(activity) {
        const actor = activity?.actor;
        return actor?.token ?? actor?.getActiveTokens?.()[0]?.document ?? null;
    }

    /**
     * Le combat dans lequel un jeton se bat : celui affiché s'il y figure, sinon
     * le premier qui le compte parmi ses combattants.
     *
     * @param {object} [token] - Le jeton.
     *
     * @returns {object|null} Le combat, ou null si le jeton ne se bat pas.
     */
    static combatOf(token) {
        if (!token?.id) {
            return null;
        }
        const fights = (combat) => [...(combat?.combatants ?? [])].some(c => c.tokenId === token.id);
        if (fights(game.combat)) {
            return game.combat;
        }
        return [...(game.combats ?? [])].find(fights) ?? null;
    }

    /**
     * Marque le jeton que dnd5e s'apprête à créer : il saura dans quel combat
     * entrer et derrière qui. Sans combat pour l'invocateur, rien n'est marqué.
     *
     * @param {object} tokenData  - Les données du jeton, modifiées EN PLACE.
     * @param {object} [activity] - L'activité d'invocation.
     *
     * @returns {boolean} Vrai si le jeton a été marqué.
     */
    static stamp(tokenData, activity) {
        return SummonedCreature.stampFrom(tokenData, SummonedCreature.summonerTokenOf(activity));
    }

    /**
     * Marque un jeton à créer comme venu d'un jeton donné, sans activité
     * d'invocation : le point d'entrée d'un autre module qui fait naître une
     * créature en plein combat (un monstre qui se dédouble, par exemple). Une
     * marque déjà portée — celle d'une copie de créature invoquée — est remplacée.
     *
     * @param {object}  tokenData        - Les données du jeton, modifiées EN PLACE.
     * @param {object}  [summoner]       - Le jeton de celui qui la fait venir.
     * @param {object}  [options]        - Les options.
     * @param {boolean} [options.before] - Vrai pour l'inscrire juste AVANT lui dans
     *                                     l'ordre des tours (cf. {@link Minion.initiativeBefore}).
     *
     * @returns {boolean} Vrai si le jeton a été marqué.
     */
    static stampFrom(tokenData, summoner, {before = false} = {}) {
        const combat = SummonedCreature.combatOf(summoner);
        if (!tokenData || !combat) {
            return false;
        }
        const moduleName = FqCardEngineModule.moduleName;
        tokenData.flags = tokenData.flags ?? {};
        tokenData.flags[moduleName] = {
            ...(tokenData.flags[moduleName] ?? {}),
            [SummonedCreature.FLAG]: {
                combatId: combat.id, summonerTokenId: summoner.id, ...(before ? {before: true} : {})
            }
        };
        return true;
    }

    /**
     * Inscrit au combat une créature qui vient d'être invoquée, juste après son
     * invocateur — juste avant lui si sa marque le demande. Exécutée côté MJ, à
     * la création du jeton.
     *
     * Une marque qui désigne un combat disparu, ou un invocateur qui n'y figure
     * pas, n'inscrit rien : le jeton reste une invocation ordinaire de dnd5e.
     *
     * @param {object} [token] - Le document du jeton créé.
     *
     * @returns {Promise<boolean>} Vrai si la créature a été inscrite.
     */
    static async enrol(token) {
        const stamp = SummonedCreature.stampOf(token);
        const combat = stamp ? game.combats?.get(stamp.combatId) : null;
        const combatants = [...(combat?.combatants ?? [])];
        const summoner = combatants.find(c => c.tokenId === stamp?.summonerTokenId);
        if (!summoner || combatants.some(c => c.tokenId === token.id)) {
            return false;
        }
        await combat.createEmbeddedDocuments("Combatant", [{
            tokenId: token.id,
            sceneId: token.parent?.id ?? combat.scene?.id,
            actorId: token.actorId,
            hidden: token.hidden === true,
            initiative: stamp.before ? Minion.initiativeBefore(summoner) : Minion.initiativeAfter(summoner)
        }]);
        return true;
    }

    /**
     * Retire des scènes toutes les créatures invoquées pendant un combat.
     * Exécutée côté MJ, à la fin du combat.
     *
     * Toutes les scènes sont parcourues : la marque nomme le combat, et une
     * créature a pu être invoquée sur une scène que le MJ n'affiche plus.
     *
     * @param {object} [combat] - Le combat terminé.
     *
     * @returns {Promise<number>} Le nombre de jetons retirés.
     */
    static async dismissAll(combat) {
        if (!combat?.id) {
            return 0;
        }
        let dismissed = 0;
        for (const scene of game.scenes ?? []) {
            const ids = [...(scene.tokens ?? [])]
                .filter(token => SummonedCreature.stampOf(token)?.combatId === combat.id)
                .map(token => token.id);
            if (ids.length) {
                await scene.deleteEmbeddedDocuments("Token", ids);
                dismissed += ids.length;
            }
        }
        return dismissed;
    }
}
