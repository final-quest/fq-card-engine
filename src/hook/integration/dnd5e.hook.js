import ResourceHandler from "../../domain/engine/shared/resource-handler.js";
import Damage from "../../domain/engine/roll/damage.js";
import HitProfile from "../../domain/engine/roll/hit-profile.js";
import RollReport, {ROLL_ROLE} from "../../domain/engine/roll/roll-report.js";
import ResultChatLog from "../../domain/engine/roll/result-chat-log.js";
import {presentResult} from "../../domain/engine/roll/result-presenter.js";
import {socket} from "./socketlib.hook.js";
import Constants from "../../domain/constants.js";
import Facing from "../../domain/engine/shared/facing.js";
import Fx from "../../domain/engine/shared/fx.js";
import ActivityEffects from "../../domain/engine/shared/activity-effects.js";
import SummonedCreature from "../../domain/engine/shared/summoned-creature.js";
import TargetingPredicates from "../../domain/engine/shared/targeting-predicates.js";
import TokenRef from "../../domain/engine/shared/token-ref.js";
import CombatRef from "../../domain/engine/shared/combat-ref.js";
import OpportunityAttack from "../../domain/engine/reaction/opportunity-attack.js";
import TradingCards, {DECK_TYPE} from "../../domain/trading/trading-cards.js";
import {removeModeToggle, stripEditingContextOptions} from "../../domain/interface/sheet/sheet-play-mode.js";
import HitPointsGuard from "../../domain/system/actors/hit-points-guard.js";
import CurrencyGuard from "../../domain/system/actors/currency-guard.js";
import BuildItemsGuard from "../../domain/system/actors/build-items-guard.js";
import StatTiles from "../../domain/interface/advancement/stat-tiles.js";
import AbilityTiles from "../../domain/interface/advancement/ability-tiles.js";
import CardsStep from "../../domain/interface/advancement/cards-step.js";
import {levelUpDraft} from "../../domain/interface/advancement/level-up-draft.js";

/**
 * Types d'activité qui INFLIGENT des dégâts, et dont la résolution passe donc
 * par l'échelle de dégâts du moteur — jet pour toucher, esquive, critique.
 *
 * La sauvegarde en fait partie : son jet est celui de la CIBLE contre le DD de
 * l'activité, mais il se résout au même endroit et se lit dans la même fenêtre
 * qu'une attaque. L'exclure laisserait tous les sorts à sauvegarde hors du
 * moteur, avec leur propre message et sans demi-dégâts.
 *
 * @type {string[]}
 */
const DAMAGING_TYPES = Object.freeze(["attack", "damage", "save"]);

/**
 * Types d'activité dont le coût FQ est prélevé au JET DE DÉS (`rollDamageV2`),
 * et non à l'usage.
 *
 * La distinction est délibérée : pour un soin comme pour une activité qui
 * inflige des dégâts, le coût ne doit être payé qu'une fois tous les dés lancés
 * — un usage abandonné en cours de résolution ne coûte rien. Les autres types
 * d'activité n'atteignent jamais `rollDamageV2` : sans prélèvement à l'usage,
 * leur coût ne serait jamais payé et l'activité resterait indéfiniment jouable.
 *
 * Liste unique, partagée par les deux points de prélèvement : deux listes
 * jumelles finiraient par diverger, et la divergence se paierait en ressources
 * prélevées deux fois ou jamais.
 *
 * @type {string[]}
 */
const ROLL_CONSUMING_TYPES = Object.freeze(["heal", ...DAMAGING_TYPES]);

/** Type d'activité dnd5e d'une invocation. */
const SUMMON_TYPE = "summon";

/** Cible « soi » d'une activité dnd5e (`target.affects.type`). */
const SELF_TARGET = "self";

/**
 * L'activité se joue-t-elle sur celui qui agit, d'après sa fiche : « Cible :
 * soi », sans portée, sans allonge et sans gabarit — une parade, une
 * transformation, un second souffle ?
 *
 * Elle ne vise alors personne d'autre : les cibles restées sélectionnées sur la
 * scène ne sont ni jugées, ni retenues, ni touchées. C'est la règle d'une carte
 * sans portée (cf. `TargetingPredicates.resolveTargets`).
 *
 * La fiche doit le DIRE : l'absence de portée ne suffit pas. La morsure d'une
 * nuée — allonge nulle, une cible dans sa propre case —, un souffle parti de
 * soi — un gabarit — ou une potion à donner au toucher n'ont pas de portée non
 * plus, et leurs cibles doivent rester jugées.
 *
 * @param {object} activity - L'activité dnd5e.
 *
 * @returns {boolean} True si l'activité ne vise que celui qui agit.
 */
const isSelfUse = (activity) => activity?.target?.affects?.type === SELF_TARGET
    && !activity?.target?.template?.type
    && !activity?.range?.value && !activity?.range?.reach;

/**
 * Indique si la logique FQ ne doit PAS s'appliquer à une activité dnd5e donnée :
 * c'est le cas lorsqu'il n'y a pas d'acteur et que l'activité n'est ni un soin,
 * ni une attaque, ni des dégâts.
 *
 * @param {object} activity - L'activité dnd5e en cours (`actor`, `type`…).
 *
 * @returns {boolean|undefined} True si la logique FQ doit être ignorée, undefined sinon.
 */
const notApplyFQOnActivity = (activity) => {
    if (!activity.actor && !ROLL_CONSUMING_TYPES.includes(activity.type)) {
        return true;
    }
};

/**
 * Prélève le coût FQ d'une activité qu'aucun jet de dés ne viendra facturer.
 *
 * Appelée sur les seuls chemins d'APPROBATION du garde d'usage, jamais sur un
 * refus : une activité écartée pour ciblage invalide ou ressources
 * insuffisantes ne coûte rien. Les types de `ROLL_CONSUMING_TYPES` sont laissés
 * à `rollDamageV2`, qui garde sa règle du prélèvement après les dés.
 *
 * @param {object} activity - L'activité dnd5e approuvée (`type`, `item`, `actor`).
 *
 * @returns {void}
 */
const consumeUnlessRolled = (activity) => {
    if (ROLL_CONSUMING_TYPES.includes(activity.type)) {
        return;
    }
    ResourceHandler.consumeResources(activity.item?.system?.fq, activity.actor);
    ResourceHandler.applyHpModification(activity.item?.system?.fq, activity.actor);
};

/**
 * Portées d'une activité dnd5e converties dans l'unité du moteur (les cases) :
 * une portée exprimée en distance (`range.value`) part de la case adjacente,
 * une allonge de mêlée (`range.reach`) part de 0. Lecture unique partagée par
 * le garde de ciblage (`preUseActivity`) et la résolution des dégâts
 * (`rollDamageV2`), qui doivent voir exactement la même portée.
 *
 * @param {object} range - Le bloc `range` de l'activité (`value`, `reach`).
 *
 * @returns {{minReach: number, maxReach: number}} Les portées en cases.
 */
const activityReachInCases = (range, actor) => {
    const squareDistance = game.system.grid.distance;
    // Bonus de portée de l'ACTEUR QUI AGIT, jamais `Constants.rangeBonus` :
    // celui-ci lit le personnage de l'utilisateur courant, ce qui donnerait à
    // un PNJ joué par le MJ le bonus du personnage du MJ. Le bonus s'exprime en
    // cases et ne s'ajoute qu'à la portée MAXIMALE, comme partout ailleurs.
    const rawBonus = Number(actor?.system?.fq?.bonus?.range ?? 0);
    const bonus = Number.isFinite(rawBonus) ? rawBonus : 0;
    return {
        minReach: Math.trunc((range.value ? squareDistance : range.reach) ?? 0) / squareDistance,
        maxReach: (Math.trunc((range.value ?? range.reach) ?? 0) / squareDistance) + bonus
    };
};

/**
 * Indique si la résolution FQ prendra ce jet de dégâts en charge, et publiera donc
 * son propre message de résultat.
 *
 * Lecture unique, partagée par la suppression du message de dnd5e et par la
 * résolution elle-même : deux conditions jumelles finiraient par diverger, et la
 * divergence se paierait en jet muet — message supprimé sans rien pour le
 * remplacer — ou en message publié deux fois.
 *
 * @param {object} activity - L'activité dnd5e dont les dégâts sont jetés.
 *
 * @returns {boolean} True si le moteur FQ publiera le résultat de ce jet.
 */
const fqPublishesDamageRoll = (activity) => !!activity?.item?.actor
    && ROLL_CONSUMING_TYPES.includes(activity?.type);

/**
 * L'activité est-elle un UTILITAIRE qui pose un effet sur autrui — un ordre
 * donné à un allié, une égide posée sur lui ?
 *
 * Le moteur la résout alors lui-même, comme une attaque sans dégâts : il pose
 * ses effets sur les cibles de l'usage et publie son résultat. La laisser à la
 * carte d'usage de dnd5e, c'était attendre un clic sur son bouton d'effet —
 * qu'un PNJ joué par une IA ne donne jamais : le coût était payé, et l'allié ne
 * recevait rien.
 *
 * Un utilitaire qui ne pose d'effet que sur celui qui agit garde sa carte
 * d'usage (cf. `dnd5e.postUseActivity`) : rien ne change pour lui.
 *
 * @param {object} activity - L'activité dnd5e.
 *
 * @returns {boolean} True si le moteur résout cet utilitaire.
 */
const resolvesEffectsOnOthers = (activity) => !!activity?.item?.actor
    && activity?.type === "utility" && ActivityEffects.reachesOthers(activity);

/**
 * Le moteur publie-t-il lui-même le résultat de cette activité ? La carte
 * d'usage de dnd5e est alors de trop : ses boutons rejoueraient à la main ce
 * que le moteur a déjà résolu.
 *
 * @param {object} activity - L'activité dnd5e.
 *
 * @returns {boolean} True si le moteur résout l'activité d'un seul tenant.
 */
const fqResolves = (activity) => fqPublishesDamageRoll(activity) || resolvesEffectsOnOthers(activity);

/**
 * L'activité a-t-elle quelque chose à JETER — une formule de dégâts ou de soin ?
 *
 * Un tir paralysant ou un cri étourdissant n'en ont pas : dnd5e ne leur jette
 * alors aucun dé, `dnd5e.rollDamageV2` ne vient jamais, et c'est ce hook qui
 * porte la résolution du moteur. Une telle activité se résout donc sans jet
 * (cf. `dnd5e.postUseActivity`).
 *
 * C'est dnd5e qui le dit (`getDamageConfig`), pour ne pas refaire sa lecture
 * des dégâts de base d'une arme ou de ses munitions. Dans le doute — une
 * activité qui ne sait pas répondre — elle est tenue pour jetable : rien ne
 * change pour elle.
 *
 * @param {object} activity - L'activité dnd5e.
 *
 * @returns {boolean} False si aucun dé ne sera jeté pour elle.
 */
const rollsDamage = (activity) => {
    if (typeof activity?.getDamageConfig !== "function") {
        return true;
    }
    try {
        return (activity.getDamageConfig({})?.rolls?.length ?? 0) > 0;
    } catch {
        return true;
    }
};

// Sous « Limitation des droits du joueur », les menus contextuels des feuilles
// ne proposent plus ce que le mode jeu verrouillé interdit déjà : modifier,
// dupliquer ou supprimer un objet, un effet ou une activité.
Hooks.on("dnd5e.getItemContextOptions", (_item, menuItems) => stripEditingContextOptions(menuItems));
Hooks.on("dnd5e.getActiveEffectContextOptions", (_effect, menuItems) => stripEditingContextOptions(menuItems));
Hooks.on("dnd5e.getItemActivityContext", (_activity, _target, menuItems) => stripEditingContextOptions(menuItems));

Hooks.on("dnd5e.shortRest", (actor, _config) => {
    actor.update({"system.fq.action.value": actor.system.fq.action.max});
    actor.update({"system.fq.zeal.value": actor.system.fq.zeal.init});
    let manaRest = Math.max(actor.system.abilities.wis.mod, actor.system.abilities.int.mod);
    if (manaRest < 1) {
        manaRest = 1;
    }
    actor.update({"system.fq.mana.value": (actor.system.fq.mana.value + manaRest > actor.system.fq.mana.max) ? actor.system.fq.mana.max : actor.system.fq.mana.value + manaRest});
});

Hooks.on("dnd5e.longRest", (actor, _config) => {
    actor.update({"system.fq.action.value": actor.system.fq.action.max});
    actor.update({"system.fq.zeal.value": actor.system.fq.zeal.init});
    actor.update({"system.fq.mana.value": actor.system.fq.mana.max});
});


Hooks.on("dnd5e.preUseActivity", (activity, _usageConfig, _dialogConfig, messageConfig) => {
    // Filter Activities
    if (notApplyFQOnActivity(activity)) {
        return true;
    }

    // Carte d'usage de dnd5e supprimée pour tout ce que le moteur résout : ses
    // boutons [Attaque], [Dégâts] et [Sauvegarde DD] rejoueraient à la main des
    // dés déjà lancés — le moteur a résolu l'activité d'un seul tenant, par
    // cible, et publie son propre message. Un usage refusé plus bas emporte
    // cette configuration avec lui, il n'y a donc rien à défaire.
    if (messageConfig && fqResolves(activity)) {
        messageConfig.create = false;
    }

    if (OpportunityAttack.rememberContextFor(activity)) {
        return true;
    }

    if (!ResourceHandler.checkResources(activity.item.system?.fq, activity.actor)) {
        return false;
    }
    // Point d'accroche : un autre module peut prendre à sa charge le ciblage
    // d'une activité dont le moteur ne connaît pas la forme — une ligne, par
    // exemple. Il règle alors lui-même la sélection de cibles et répond de sa
    // portée (`aim.handled = true`) : le moteur ne la rejuge pas, il la fige et
    // approuve l'usage. S'il dit lui-même qui est touché (`aim.targets`), c'est
    // sa liste qui est figée — une cible nommée deux fois y est touchée deux
    // fois. S'il dit où se trace l'effet (`aim.trace`), l'effet suit ce tracé
    // au lieu de partir du lanceur vers chaque cible. Un écouteur qui rend
    // `false` refuse l'usage, sans coût.
    const aim = {activity, handled: false, targets: null, trace: null};
    if (Hooks.call(TargetingPredicates.AIM_ACTIVITY_HOOK, aim) === false) {
        return false;
    }
    if (aim.handled === true) {
        consumeUnlessRolled(activity);
        TargetingPredicates.rememberTargetsFor(activity, aim.targets);
        Fx.rememberTraceFor(activity, aim.trace);
        return true;
    }
    // Une invocation se joue sur soi : la portée écrite sur elle dit où ses
    // créatures peuvent être posées, pas qui viser. Aucune cible n'est exigée
    // — une portée en pieds en réclamait une, que personne n'a de raison de
    // désigner — et aucune n'est retenue.
    if (activity.type === SUMMON_TYPE) {
        consumeUnlessRolled(activity);
        TargetingPredicates.rememberTargetsFor(activity, []);
        return true;
    }
    // Une activité que sa fiche dit « sur soi » ne vise personne d'autre : la
    // cible restée sélectionnée d'un coup précédent n'est pas jugée — elle
    // faisait refuser une parade, « hors de portée ». C'est le jeton de celui
    // qui agit qui est retenu, comme le serait une cible : la résolution, son
    // effet visuel et le journal n'ont plus à relire la sélection.
    if (isSelfUse(activity)) {
        consumeUnlessRolled(activity);
        TargetingPredicates.rememberTargetsFor(activity, TargetingPredicates.resolveTargets({}, activity.actor));
        return true;
    }

    const {minReach: minRange, maxReach: maxRange} = activityReachInCases(activity.range, activity.actor);
    const itemNbTargets = ResourceHandler.determineNbTargets(activity.target);
    // Use on yourself
    if (!Constants.myTargets()?.length && minRange === 0) {
        consumeUnlessRolled(activity);
        TargetingPredicates.rememberTargetsFor(activity);
        return true;
    }

    const {verdict, outOfReach} = ResourceHandler.evaluateTargeting(activity.actor, itemNbTargets, minRange, maxRange);
    if (verdict === ResourceHandler.TARGETING_VERDICT.OK) {
        consumeUnlessRolled(activity);
        TargetingPredicates.rememberTargetsFor(activity);
        return true;
    }
    ResourceHandler.warnTargeting(activity.actor, {verdict, nbTargets: itemNbTargets, minReach: minRange, maxReach: maxRange, outOfReach});
    return false;

});

Hooks.on("dnd5e.postUseActivity", (activity) => {
    // dnd5e enchaîne seul sur le jet après l'usage (`_triggerSubsequentActions`)
    // pour une attaque, des dégâts ou un soin — mais PAS pour une sauvegarde,
    // qui attend un clic sur le bouton [Dégâts] de sa carte d'usage. Cette carte
    // n'étant plus publiée, le moteur déclenche le jet lui-même : sans quoi un
    // sort à sauvegarde ne se résoudrait jamais.
    if (fqPublishesDamageRoll(activity)) {
        // Rien à jeter : aucun dé ne viendra déclencher la résolution, qui
        // part donc d'ici — coût, sauvegardes, résultat, effets.
        if (!rollsDamage(activity)) {
            resolveActivity([null], activity);
        } else if (activity.type === "save") {
            activity.rollDamage({}, {configure: false});
        }
        return;
    }
    // Un utilitaire qui pose un effet sur autrui se résout comme une activité
    // sans rien à jeter : effets sur les cibles de l'usage, résultat publié.
    // Son coût est déjà payé, à l'usage.
    if (resolvesEffectsOnOthers(activity)) {
        resolveActivity([null], activity);
        return;
    }
    // Ce que le moteur ne résout pas — un utilitaire sans effet, ou dont les
    // effets ne vont qu'à celui qui agit — garde sa carte d'usage. Ses effets
    // « sur soi » n'ont pas à attendre un clic : celui qui agit les reçoit
    // d'office, ce qu'un PNJ joué par une IA ne saurait pas cliquer.
    if (activity?.actor && ActivityEffects.has(activity)) {
        ActivityEffects.prepare(activity, {selfOnly: true}).then(pending => ActivityEffects.apply(pending));
    }
});

// dnd5e prépare le jeton d'une créature invoquée : s'il l'est par un combattant,
// le jeton est marqué pour entrer dans son combat et le quitter avec lui.
Hooks.on("dnd5e.summonToken", (activity, _profile, tokenData) => {
    SummonedCreature.stamp(tokenData, activity);
});

Hooks.on("dnd5e.preRollAttackV2", (config, _dialog, _message) => {
    // Le jet d'attaque de dnd5e est TOUJOURS écarté quand le moteur prend la
    // résolution en charge : ce n'est plus une option. dnd5e ne jette qu'UNE
    // fois pour toute la sélection, là où le moteur jette PAR CIBLE et présente
    // le résultat dans sa fenêtre, avec l'esquive et l'échelle de dégâts. Deux
    // jets d'attaque pour la même attaque n'auraient aucun sens.
    const activity = config.subject;
    if (!fqPublishesDamageRoll(activity)) {
        return true;
    }
    // Une attaque sans dégâts n'a rien à jeter : `postUseActivity` l'a résolue.
    if (rollsDamage(activity)) {
        activity.rollDamage({}, {configure: false});
    }
    return false;
});


Hooks.on("dnd5e.preRollDamageV2", (config, dialog, message) => {
    // Le message de dnd5e ferait doublon avec le message unique publié en fin de
    // résolution, qui porte déjà le détail de ces dés — et ses jets seraient
    // animés en 3D alors que le moteur affiche les siens dans sa propre fenêtre.
    if (!fqPublishesDamageRoll(config.subject)) {
        return true;
    }
    if (message) {
        message.create = false;
    }
    // Résolution d'un seul tenant : aucun dialogue de configuration ne
    // s'interpose entre le jeu de l'activité et son résultat.
    dialog.configure = false;
    return true;
});

/**
 * Résout une activité dnd5e dans le moteur : coût, jets par cible, résultat
 * montré, puis ce qu'elle change dans la partie — effets, points de vie, FX —
 * et ce qu'il en reste, le chat et le journal.
 *
 * Une activité qui jette des dégâts ou un soin passe ici une fois par jet
 * (`dnd5e.rollDamageV2`). Celle qui n'a rien à jeter y passe une fois, avec un
 * jet absent (`null`) : son coût, ses sauvegardes et ses effets se règlent de
 * la même façon, sans montant. Un utilitaire qui pose un effet sur autrui y
 * passe de même — son coût, lui, a été prélevé à l'usage.
 *
 * @param {Array<?object>} rolls   - Les jets de dnd5e, ou `[null]` sans jet.
 * @param {object}         subject - L'activité dnd5e.
 *
 * @returns {Promise<void>}
 */
const resolveActivity = async (rolls, subject) => {
    const opportunity = OpportunityAttack.consumeContextFor(subject);
    const opportunityTarget = opportunity?.target ?? null;
    const item = subject.item;
    // Une activité « sur soi » n'a aucune portée, bonus de portée de l'acteur
    // compris : ce bonus allonge une portée, il n'en donne pas. Son contenu ne
    // vise donc que celui qui agit (cf. `TargetingPredicates.cardTargetsOthers`).
    const {minReach, maxReach} = isSelfUse(subject)
        ? {minReach: 0, maxReach: 0} : activityReachInCases(subject.range, subject.actor);

    const token = opportunity?.source ?? Constants.tokenOf(subject.actor);
    if (!subject.item) {
        return;
    }

    // Une attaque d'opportunité est gratuite. Le coût d'une activité sans dés
    // (un utilitaire) a déjà été prélevé à l'usage : il n'est pas repris ici.
    const paysCost = !opportunityTarget && ROLL_CONSUMING_TYPES.includes(subject.type);
    if (paysCost) {
        ResourceHandler.consumeResources(item.system?.fq, subject.actor);
        ResourceHandler.applyHpModification(item.system?.fq, subject.actor);
    }
    // Ce que l'activité vient de payer, pour le journal de combat : une attaque
    // d'opportunité est gratuite et n'y inscrit donc rien.
    let loggedCost = opportunityTarget ? null : ResourceHandler.poolAmounts(item.system?.fq);
    // Le profil de toucher de l'activité voyage avec le contenu, comme les
    // cibles imposées : c'est l'activité qui porte le modificateur d'attaque ou
    // le DD de sauvegarde, pas des champs de carte.
    let cardContent = {
        heal: 0, damage: 0, minReach, maxReach, bonusCrit: 0, bonusEva: 0,
        hitProfile: HitProfile.ofActivity(subject)
    };
    // Les effets de l'activité se décident une fois, au premier jet : une
    // activité à plusieurs jets ne les pose pas plusieurs fois.
    let effectsSettled = false;
    if (opportunityTarget) {
        cardContent.forcedTargets = [opportunityTarget];
    } else {
        // Sélection figée à l'usage (voir `TargetingPredicates#targetsByActivity`).
        // Une sélection vide n'est pas imposée : la résolution garde alors son
        // chemin normal, dont l'auto-ciblage d'un sort sans portée.
        const remembered = TargetingPredicates.consumeTargetsFor(subject);
        if (remembered?.length) {
            cardContent.forcedTargets = remembered;
        }
        // Le tracé de l'effet, figé au même moment par le module qui a pris le
        // ciblage à sa charge (voir `Fx.rememberTraceFor`).
        const trace = Fx.consumeTraceFor(subject);
        if (trace) {
            cardContent.trace = trace;
        }
    }
    for (let roll of rolls) {
        if (item.actor) {
            let resultArray = [];
            const report = new RollReport();
            report.setHeader({
                actorName: item.actor?.name ?? null,
                cardName: item.name ?? null,
                // `opportunityTarget` n'est posé que par la résolution d'attaque
                // d'opportunité : sans cette mention, une AO serait indiscernable
                // d'une attaque ordinaire, dans la fenêtre comme dans le chat.
                tag: opportunityTarget
                    ? game.i18n.localize("FQCARDENGINE.ChatMessagePartOpportunityAttack") : null,
                targets: TargetingPredicates.resolveTargetLabels(cardContent, item.actor)
            });
            let fxType;
            let playFx = false;
            if (!roll) {
                // Rien à jeter : seule la sauvegarde des cibles se joue, pour
                // savoir lesquelles subissent les effets — comme une carte
                // sans dégâts (cf. `Damage.rollSaves`).
                await Damage.rollSaves(item.actor, cardContent, report);
            } else if (subject.type === "heal") {
                cardContent.heal = roll.formula;
                // Détail des dés relevé AVANT le jet de bonus : celui-ci repart du seul
                // total et n'a plus de dés, alors que ce sont ceux de dnd5e qu'il faut montrer.
                const rolled = {formula: roll.formula, dice: RollReport.diceOf(roll)};
                // Type relevé AVANT le jet de bonus, comme le détail des dés : ce jet
                // reconstruit ne repart que d'un total et a perdu les options de dnd5e,
                // dont le type de dégâts qui choisit les FX.
                fxType = roll.options?.type;
                const healBonus = item.actor.system?.fq?.bonus?.heal;
                if (healBonus) {
                    roll = await new Roll(Damage.getHealWithBonus(item.actor, roll.total)).evaluate();
                }
                report.setMainRoll({role: ROLL_ROLE.HEAL, ...rolled, total: roll.total, bonus: healBonus || null});
                resultArray.push(...await Damage.addCriticalToHeal(item.actor, roll.total, cardContent, report));
                playFx = true;
            } else if (DAMAGING_TYPES.includes(subject.type)) {
                cardContent.damage = roll.formula;
                const rolled = {formula: roll.formula, dice: RollReport.diceOf(roll)};
                fxType = roll.options?.type;
                // Les propriétés (magique, argenté…) sont relevées, comme le type,
                // AVANT le jet de bonus qui repart d'un simple total.
                const properties = [...(roll.options?.properties ?? [])];
                const damageBonus = item.actor.system?.fq?.bonus?.damage;
                if (damageBonus) {
                    roll = await new Roll(Damage.getDamageWithBonus(item.actor, roll.total)).evaluate();
                }
                report.setMainRoll({role: ROLL_ROLE.DAMAGE, ...rolled, total: roll.total, bonus: damageBonus || null});
                // Un jet d'activité dnd5e porte un seul type : ses dégâts, bonus
                // compris, sont de cet élément.
                resultArray.push(...await Damage.addCriticalEvasionToDamage(item.actor, roll.total, cardContent, report,
                    {types: fxType ? [fxType] : [], properties}));
                playFx = true;
            }
            // Les effets que l'activité pose, décidés maintenant que les
            // sauvegardes sont consignées : le rapport les montre, mais ils
            // n'apparaîtront sur les jetons qu'une fois le résultat vu.
            const pendingEffects = !effectsSettled && ActivityEffects.has(subject)
                ? await ActivityEffects.prepare(subject,
                    {targets: TargetingPredicates.resolveTargets(cardContent, item.actor), report})
                : [];
            effectsSettled = true;

            // Cibles figées avant l'animation. `forcedTargets` en porte déjà la
            // plupart — sélection retenue à l'usage, cible d'une attaque
            // d'opportunité — mais pas le cas d'un sort sans portée, qui retombe
            // sur la sélection vivante : après plusieurs secondes d'affichage,
            // celle-ci n'est plus forcément celle qui a été frappée.
            const frozenTargets = cardContent.forcedTargets ?? Constants.myTargets();
            // La scène est figée avec elles : c'est en elle que l'id d'une cible
            // désigne quelqu'un, et le MJ en reçoit la référence complète (cf.
            // `TokenRef`) pour écrire les points de vie sans avoir à l'afficher.
            // Le combat de même, pour le journal (cf. `CombatRef`).
            const frozenScene = game.canvas?.scene ?? null;
            const frozenCombat = CombatRef.current();

            // Lancé avant l'animation, jamais attendu : la vidéo de l'effet se
            // charge pendant que les dés roulent, et démarre donc sans retard une
            // fois le résultat affiché.
            if (playFx) {
                Fx.preloadEffectAssets(cardContent, fxType);
            }

            // Le rapport est complet : on le montre, et RIEN ne change dans la
            // partie tant que le joueur ne l’a pas vu. Les FX et les points de vie
            // attendent la fin de l’animation.
            await presentResult(report);

            // Le jet d'attaque a eu lieu : les effets « à la prochaine attaque »
            // du lanceur et des cibles visées tombent (voir Damage.consumeAttackEffects).
            const consumption = Damage.attackConsumption(item.actor, report, frozenScene);
            if (consumption) {
                await socket.executeAsGM("consumeAttackEffects", ...consumption);
            }

            // Les effets AVANT les points de vie, et après ceux que l'attaque
            // vient de consommer — l'ordre d'une carte (`CardResolution`).
            await ActivityEffects.apply(pendingEffects, frozenScene);

            if (token && playFx) {
                await Fx.handleSpecialEffect(cardContent, resultArray, token, fxType, frozenTargets);
            }

            for (const res of resultArray) {
                await socket.executeAsGM("applyActorHpModification", TokenRef.of(res.targetTokenId, frozenScene),
                    res.value, res.type);
            }

            // Orientation vers la cible : le token attaquant regarde ce qu'il
            // frappe. La première cible fait foi — une attaque de zone n'a pas
            // de direction unique, et suivre la première reste plus lisible que
            // ne pas bouger du tout.
            Facing.faceTarget(token, frozenTargets?.[0]);

            ResultChatLog.publish(item.actor, report);
            const {forcedTargets: _forcedTargets, hitProfile: _hitProfile, trace: _trace, ...loggedContent} = cardContent;
            // Nom de carte null : une attaque dnd5e n'est pas une carte, et le journal
            // ne doit pas la faire reconnaître comme telle par les conditions de carte.
            // Le coût voyage à côté du contenu, pas dedans : `loggedContent` est ce
            // que lisent les conditions de carte (cf. `PlayCard.logCardPlayed`).
            await socket.executeAsGM("logCardPlayed", resultArray, loggedContent, item.actor.id,
                TargetingPredicates.resolveTargetActorIds(cardContent, item.actor), null, token?.id ?? null,
                loggedCost, frozenCombat);
            // Payé une fois pour l'activité, journalisé une fois : une activité à
            // plusieurs jets écrit une entrée par jet, et seule la première le porte.
            loggedCost = null;
        }
    }
    // L'activité est résolue, tous jets confondus : les règles « chaque fois
    // qu'il attaque » d'un autre module partent d'ici.
    Hooks.callAll(TargetingPredicates.ACTIVITY_RESOLVED_HOOK, {
        activity: subject, token, damaging: DAMAGING_TYPES.includes(subject.type),
        opportunity: Boolean(opportunityTarget)
    });
};

Hooks.on("dnd5e.rollDamageV2", (rolls, {subject}) => resolveActivity(rolls, subject));

/**
 * Les brouillons de l'étape « Cartes » en attente, par ACTEUR, de la fin de la
 * reconstruction de ses jeux après une montée de niveau validée. La montée de
 * niveau n'ouvre pas le grimoire : le deck se compose dans l'assistant.
 *
 * Une `Map`, jamais un scalaire, pour que deux montées de niveau entrelacées
 * sur deux personnages différents n'effacent jamais l'attente l'une de l'autre.
 * Armée par le hook système d'avancement de dnd5e ci-dessous — un hook local au
 * SEUL client qui a fait tourner l'`AdvancementManager` jusqu'au bout,
 * contrairement aux hooks de document CRUD (`updateItem`…) rejoués sur chaque
 * client connecté : le brouillon ne s'applique donc qu'une fois, chez le
 * déclencheur, sans comparer un `userId` de socket. Consommée par le signal
 * explicite de fin de reconstruction émis par `TradingCards.updateDeckWhenChange`
 * une fois celle-ci réellement résolue : un délai calé sur la durée du debounce
 * serait non déterministe face aux `await Cards.create`/`deleteDocuments`
 * réseau qu'elle enchaîne.
 *
 * @type {Map<string, import("../../domain/trading/draft-deck.js").default>}
 */
const pendingDrafts = new Map();

Hooks.on("dnd5e.advancementManagerComplete", (manager) => {
    const actorId = manager.actor?.id;
    const draft = levelUpDraft(manager);
    if (!actorId || !draft) return;
    pendingDrafts.set(actorId, draft);
});

Hooks.on("fq-card-engine.deckRebuilt", async (actorId) => {
    const draft = pendingDrafts.get(actorId);
    if (!draft) return;
    pendingDrafts.delete(actorId);

    // Sans avertissement : une reconstruction interrompue en a déjà émis un,
    // le joueur en recevrait un second pour la même cause.
    const deck = TradingCards.getFirstDeck(actorId, DECK_TYPE, false);
    try {
        if (deck) await draft.applyTo(deck);
    } catch (err) {
        ui.notifications.error(err.message);
    }
});

// Étape « Cartes » de la montée de niveau (cf. CardsStep) : insérée en tête de
// l'assistant à son premier rendu, qui s'élargit pour elle et reprend sa largeur
// sur les autres étapes.
Hooks.on("dnd5e.preAdvancementManagerRender", CardsStep.insert);
Hooks.on("renderAdvancementManager", CardsStep.fitManager);

// Points de vie de montée de niveau : le joueur limité prend la moyenne et rien
// d'autre (cf. HitPointsGuard, dont `forceAverage` s'enregistre dans
// `setup.hook.js`). Le dernier doit rendre `false` pour annuler l'avancement :
// `preAdvancementManagerComplete` passe par `Hooks.call`.
Hooks.on("renderHitPointsFlow", HitPointsGuard.hideAverageOption);
Hooks.on("renderHitPointsFlow", HitPointsGuard.lockRollInput);
Hooks.on("dnd5e.preAdvancementManagerComplete", HitPointsGuard.validateRolledHitPoints);

// Montée de niveau en tuiles : le choix de statistiques FQ et l'amélioration de
// caractéristiques se lisent par tuile, chacune avec ce qu'elle fait et ce que le
// deck du personnage en tire. Les deux écrans se posent SUR le rendu de dnd5e,
// qui garde la main sur la validation et l'application : à la moindre erreur,
// c'est son affichage d'origine que le joueur retrouve.
Hooks.on("renderItemChoiceFlow", StatTiles.enhance);
Hooks.on("renderAbilityScoreImprovementFlow", AbilityTiles.enhance);

// Bourse : sous « Limitation des droits du joueur », un joueur ne touche plus à
// son argent (cf. CurrencyGuard). Les champs de monnaie et le bouton du
// gestionnaire de monnaie échappent au verrouillage du mode jeu de dnd5e, d'où
// le verrou au rendu — sur les feuilles d'acteur ET d'objet, la bourse d'un
// conteneur étant la même porte. Le refus d'écriture couvre tous les autres
// chemins ; il ne vaut que pour les écritures parties de ce client, les hooks
// `preUpdate*` ne se jouant pas ailleurs.
Hooks.on("renderActorSheetV2", CurrencyGuard.lockFields);
Hooks.on("renderItemSheetV2", CurrencyGuard.lockFields);
Hooks.on("preUpdateActor", CurrencyGuard.blockUpdate);
Hooks.on("preUpdateItem", CurrencyGuard.blockUpdate);

// Espèce et historique : sous « Limitation des droits du joueur », le joueur ne
// change plus l'identité de son personnage (cf. BuildItemsGuard). Les deux
// chemins de dnd5e — la pastille « Ajouter une espèce / un historique » et le
// dépôt d'un objet sur la feuille — passent par le même hook de création.
Hooks.on("dnd5e.dropCreateItems", BuildItemsGuard.blockCreation);
Hooks.on("preDeleteItem", BuildItemsGuard.blockDeletion);

// Et la bascule d'édition quitte l'en-tête de toutes les feuilles d'objet, celles
// que dnd5e garde pour lui comprises (espèce, historique, classe, conteneur) :
// sans quoi le mode jeu posé par `lockItemSheetPlayMode` se rouvrirait d'un clic.
Hooks.on("renderItemSheet5e", (sheet) => removeModeToggle(sheet));
