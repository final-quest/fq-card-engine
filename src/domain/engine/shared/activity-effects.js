import Constants, {OriginFQEffectLabel} from "../../constants.js";
import {socket} from "../../../hook/integration/socketlib.hook.js";
import StatusEffects from "../../system/effects/status-effects.js";
import RollService from "../roll/roll-service.js";
import EffectExpiry from "./effect-expiry.js";
import FormulaEffect from "./formula-effect.js";
import Fx from "./fx.js";
import TickSources from "./tick-sources.js";
import TokenRef from "./token-ref.js";
import MacroTargets from "./macro-targets.js";

/**
 * Les effets d'une activité dnd5e — la capacité d'un PNJ, l'arme d'un sbire —
 * posés par le moteur.
 *
 * dnd5e ne pose jamais un effet de lui-même : sa carte d'usage porte un bouton
 * que quelqu'un doit cliquer. Le moteur ne publie plus cette carte pour ce
 * qu'il résout, et un PNJ joué par une IA ne clique sur rien : sans cette
 * lecture, l'effet d'une capacité restait sur sa fiche.
 *
 * La règle est celle des cartes (`CardEffect.playApplyEffectsFormulas`) : un
 * effet se pose sur chaque cible, et pour une sauvegarde sur celles qui la
 * ratent seulement. Ce que la fiche de l'effet ajoute se lit sur l'effet
 * lui-même, là où DAE le fait régler :
 *
 * - « s'applique à soi » (`flags.dae.selfTarget`) : l'effet va à celui qui agit ;
 * - cumul « aucun » (`flags.dae.stackable`) : un effet déjà porté est remplacé,
 *   jamais doublé ;
 * - « même sauvegarde réussie » (`onSave`, sur l'activité) : l'effet ne tient
 *   pas compte de la sauvegarde.
 *
 * En deux temps, comme pour une carte : {@link ActivityEffects.prepare} décide
 * et renseigne le rapport AVANT que le résultat soit montré,
 * {@link ActivityEffects.apply} pose les effets APRÈS.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class ActivityEffects {

    /**
     * Unités d'une durée comptée en combat. Un effet daté autrement (minutes,
     * heures) vit hors combat, et ne doit pas tomber avec lui.
     *
     * @type {ReadonlyArray<string>}
     */
    static #COMBAT_UNITS = Object.freeze(["rounds", "turns"]);

    /**
     * L'activité pose-t-elle au moins un effet ?
     *
     * @param {?object} activity - L'activité dnd5e.
     *
     * @returns {boolean} True si elle désigne au moins un effet.
     */
    static has(activity) {
        return ActivityEffects.#profilesOf(activity).length > 0;
    }

    /**
     * L'activité pose-t-elle au moins un effet sur AUTRUI — un effet que sa
     * fiche ne règle pas sur « s'applique à soi » ?
     *
     * Lecture synchrone, pour la garde d'usage : l'effet est cherché sur l'objet
     * par son id. Un profil dont l'effet n'existe plus ne compte pas.
     *
     * @param {?object} activity - L'activité dnd5e.
     *
     * @returns {boolean} True si au moins un de ses effets vise ses cibles.
     */
    static reachesOthers(activity) {
        return ActivityEffects.#profilesOf(activity).some(profile => {
            const effect = activity?.item?.effects?.get?.(profile?._id);
            return !!effect && !ActivityEffects.#isSelf(effect);
        });
    }

    /**
     * Prépare les effets d'une activité : lesquels, sur qui, avec quelles
     * données. Les effets retenus sont inscrits au rapport, cible par cible.
     *
     * Rien n'est créé ici : le résultat n'a pas encore été montré.
     *
     * @param {?object}    activity          - L'activité dnd5e jouée.
     * @param {object}     [options]
     * @param {object[]}   [options.targets]  - Les jetons visés, figés à l'usage.
     * @param {?object}    [options.report]   - Le rapport, où lire les sauvegardes et inscrire les effets.
     * @param {boolean}    [options.selfOnly] - Ne retenir que les effets « sur soi » : ceux d'un
     *        utilitaire que le moteur ne résout pas, qui n'en pose sur personne d'autre.
     *
     * @returns {Promise<object[]>} Les effets en attente (cf. {@link ActivityEffects.apply}).
     */
    static async prepare(activity, {targets = [], report = null, selfOnly = false} = {}) {
        const actor = activity?.actor;
        const profiles = ActivityEffects.#profilesOf(activity);
        if (!actor || profiles.length === 0) {
            return [];
        }
        const saved = ActivityEffects.#savedTargetIds(report);
        const casterToken = Constants.tokenOf(actor);
        const pending = [];
        for (const profile of profiles) {
            const effect = await ActivityEffects.#effectOf(profile, activity);
            if (!effect) {
                continue;
            }
            const self = ActivityEffects.#isSelf(effect);
            if (selfOnly && !self) {
                continue;
            }
            const carriers = self ? []
                : targets.filter(target => profile.onSave === true || !saved.has(target.id));
            if (!self && carriers.length === 0) {
                continue;
            }
            const data = await ActivityEffects.#dataOf(effect, actor, targets);
            const reported = self ? (casterToken ? [casterToken] : []) : carriers;
            report?.addEffects(
                reported.map(token => ({targetTokenId: token.id, targetName: Constants.tokenName(token)})),
                [{label: data.name, count: 1}]);
            pending.push({data, self, actor, carriers, single: ActivityEffects.#isSingle(effect)});
        }
        return pending;
    }

    /**
     * Pose les effets préparés : sur l'acteur qui agit pour un effet « sur
     * soi », sur chaque cible via le MJ sinon.
     *
     * @param {?object[]} pending - Les effets en attente (cf. {@link ActivityEffects.prepare}).
     * @param {?object}   [scene] - La scène figée à l'usage, où les cibles se désignent.
     *
     * @returns {Promise<void>}
     */
    static async apply(pending, scene = game.canvas?.scene) {
        for (const {data, self, actor, carriers, single} of pending ?? []) {
            if (self) {
                const twin = single ? ActivityEffects.#twinOn(actor, data.name) : null;
                if (twin) {
                    await actor.deleteEmbeddedDocuments("ActiveEffect", [twin.id]);
                }
                await ActiveEffect.implementation.create(EffectExpiry.forCarrier(data, actor), {parent: actor});
                continue;
            }
            for (const target of carriers) {
                const ref = TokenRef.of(target, scene);
                const twin = single ? ActivityEffects.#twinOn(target.actor, data.name) : null;
                if (twin) {
                    await socket.executeAsGM("removeEffectForTarget", ref, twin.id);
                }
                await socket.executeAsGM("addEffectForTarget", EffectExpiry.forCarrier(data, target.actor), ref);
            }
        }
    }

    /**
     * L'effet va-t-il à celui qui agit ? Les deux réglages « s'applique à soi »
     * de DAE le disent : avec les effets sur les cibles, ou à chaque usage.
     *
     * @param {object} effect - L'effet de l'objet.
     *
     * @returns {boolean} True pour un effet « sur soi ».
     */
    static #isSelf(effect) {
        const dae = effect.flags?.dae;
        return dae?.selfTarget === true || dae?.selfTargetAlways === true;
    }

    /**
     * L'effet refuse-t-il de se cumuler ? Les réglages de cumul « aucun » de
     * DAE (`none`, `noneName`…) le disent ; les autres laissent s'empiler.
     *
     * @param {object} effect - L'effet de l'objet.
     *
     * @returns {boolean} True pour un effet qui remplace celui déjà porté.
     */
    static #isSingle(effect) {
        return String(effect.flags?.dae?.stackable ?? "").startsWith("none");
    }

    /**
     * Les effets que l'activité désigne, à son niveau courant quand dnd5e sait
     * le dire.
     *
     * @param {?object} activity - L'activité dnd5e.
     *
     * @returns {object[]} Les profils d'effet (`_id`, `onSave`…).
     */
    static #profilesOf(activity) {
        return Array.from(activity?.applicableEffects ?? activity?.effects ?? []);
    }

    /**
     * L'effet qu'un profil désigne : celui de l'objet, que dnd5e sait retrouver
     * (`getEffect`), à défaut cherché sur l'objet par son id.
     *
     * @param {object} profile  - Le profil d'effet de l'activité.
     * @param {object} activity - L'activité qui le porte.
     *
     * @returns {Promise<?object>} L'effet, ou null s'il n'existe plus.
     */
    static async #effectOf(profile, activity) {
        const found = typeof profile?.getEffect === "function"
            ? await profile.getEffect()
            : activity?.item?.effects?.get?.(profile?._id);
        return found ?? null;
    }

    /**
     * Les ids des jetons qui ont RÉUSSI leur sauvegarde, tels que le rapport les
     * consigne. Vide pour une attaque : un effet de carte n'attend pas le jet
     * pour toucher, celui d'une activité non plus.
     *
     * @param {?object} report - Le rapport de la résolution.
     *
     * @returns {Set<string>} Les ids des jetons protégés de l'effet.
     */
    static #savedTargetIds(report) {
        return new Set((report?.hits ?? [])
            .filter(hit => hit.kind === "save" && hit.defended)
            .map(hit => hit.targetTokenId));
    }

    /**
     * Les données de l'effet à créer sur son porteur : une copie de l'effet de
     * l'objet, détachée de lui, estampillée par le moteur.
     *
     * - L'origine FQ en fait un effet de combat : il tombe avec le combat, comme
     *   ceux des cartes. Un effet daté hors combat (minutes, heures) garde sa vie.
     * - `casterId` dit qui l'a posé, pour que ses dégâts par tour lui reviennent
     *   (cf. `TickSources`).
     * - Un nom de statut compté par le moteur perd son icône de jeton : le
     *   compteur sous le jeton le montre déjà.
     * - Une référence `@` se résout sur CELUI QUI AGIT, à l'instant où l'effet
     *   est posé : « 1 + Sagesse » dit la Sagesse du monstre, pas celle de sa
     *   cible. Une référence qu'il ne porte pas reste telle quelle.
     * - Un effet qui lance une macro emporte les cibles de l'activité, que la
     *   macro n'a aucun autre moyen de connaître (cf. {@link MacroTargets}).
     *
     * @param {object}   effect  - L'effet de l'objet.
     * @param {object}   actor   - L'acteur qui agit.
     * @param {object[]} targets - Les jetons visés par l'activité.
     *
     * @returns {Promise<object>} Les données de l'effet à créer.
     */
    static async #dataOf(effect, actor, targets) {
        const data = foundry.utils.deepClone(typeof effect.toObject === "function" ? effect.toObject() : effect);
        delete data._id;
        data.transfer = false;
        data.disabled = false;
        if (!ActivityEffects.#outlivesCombat(data.duration)) {
            data.origin = OriginFQEffectLabel;
        }
        if (StatusEffects.isCounted(data.name)) {
            data.showIcon = 0;
        }
        const scope = TickSources.FLAG_SCOPE;
        data.flags = {
            ...data.flags,
            [scope]: {...data.flags?.[scope], ...(actor.id ? {casterId: actor.id} : {})}
        };
        MacroTargets.stamp(data, targets);
        const rollData = actor.getRollData?.() ?? {};
        for (const change of data.system?.changes ?? data.changes ?? []) {
            if (change.key === "macro.execute") {
                await Fx.importMacroFromCompendium(change.value);
                continue;
            }
            if (FormulaEffect.carries(change.key)) {
                change.value = FormulaEffect.sign(ActivityEffects.#resolveReferences(change.value, rollData));
                continue;
            }
            if (typeof change.value === "string" && change.value.includes("@")) {
                change.value = ActivityEffects.#numerise(ActivityEffects.#resolveReferences(change.value, rollData));
            }
        }
        return data;
    }

    /**
     * La durée court-elle hors combat ? Une durée absente ou nulle n'en est pas
     * une : l'effet dure alors le combat.
     *
     * @param {?object} duration - La durée de l'effet (`value`, `units`).
     *
     * @returns {boolean} True pour une durée en temps réel.
     */
    static #outlivesCombat(duration) {
        return Number(duration?.value) > 0 && !ActivityEffects.#COMBAT_UNITS.includes(duration?.units);
    }

    /**
     * Remplace chaque référence `@chemin` par la valeur que l'acteur qui agit
     * porte à ce chemin. Une référence absente, ou qui ne désigne ni un nombre
     * ni un texte, est laissée en place.
     *
     * @param {*}      value    - La valeur du changement.
     * @param {object} rollData - Les données de jet de l'acteur qui agit.
     *
     * @returns {*} La valeur, références résolues ; inchangée si ce n'est pas un texte.
     */
    static #resolveReferences(value, rollData) {
        if (typeof value !== "string") {
            return value;
        }
        return value.replace(/@([a-z0-9_.-]+)/gi, (match, path) => {
            const found = path.split(".").reduce((node, part) => node?.[part], rollData);
            return ["number", "string"].includes(typeof found) ? String(found).trim() : match;
        });
    }

    /**
     * Le nombre que vaut une valeur une fois ses références résolues
     * (« 1 + 2 » → 3), comme pour un effet de carte. Ce qui n'est pas un calcul
     * — une référence restée en place, un texte — est rendu tel quel.
     *
     * @param {string} value - La valeur, références résolues.
     *
     * @returns {number|string} Le nombre, ou la valeur d'origine.
     */
    static #numerise(value) {
        if (value.includes("@")) {
            return value;
        }
        try {
            const number = Number(RollService.rollDiceSync(value));
            return Number.isFinite(number) ? number : value;
        } catch {
            return value;
        }
    }

    /**
     * L'effet de combat du même nom que l'acteur porte déjà, pour un effet qui
     * ne se cumule pas.
     *
     * @param {?object} actor - L'acteur porteur.
     * @param {string}  name  - Le nom de l'effet.
     *
     * @returns {?object} L'effet déjà porté, ou null.
     */
    static #twinOn(actor, name) {
        return Array.from(actor?.effects ?? [])
            .find(known => known.name === name && known.origin === OriginFQEffectLabel) ?? null;
    }
}
