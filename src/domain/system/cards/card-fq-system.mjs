import StatusEffects from "../effects/status-effects.js";
import {ABILITY_CHOICE} from "../../abilities.js";
import {WEAPON_TOKEN_CHOICE} from "../../weapon-tokens.js";
import {NEUTRAL_CLASS as NEUTRAL, fqClassChoices} from "../../classes.js";
import CardBound from "./card-bound.js";

const {SchemaField, StringField, NumberField, BooleanField, ArrayField, FilePathField} = foundry.data.fields;

/**
 * Data model for system card.
 *
 * @mixin
 */
export default class CardFqSystem extends foundry.abstract.TypeDataModel {
    static DEFAULT_ICON = "icons/consumables/drinks/alcohol-beer-mug-yellow.webp";
    static TARGET_TYPE_SKELETON = "Skeletons";
    static TARGET_TYPE_DEFAULT = "Default";
    static TARGET_TYPE_ZONE = "Zone";
    static TARGET_TYPE_ADJACENT = "Adjacent";
    static TARGET_TYPE_COMBAT_ENEMIES = "CombatEnemies";
    static TARGET_TYPE_COMBAT_ALLIES = "CombatAllies";
    static NEUTRAL_CLASS = NEUTRAL;
    static REPLAYABLE_PASSIVE = "passif";
    static REPLAYABLE_EPHEMERAL = "ephemere";
    static REPLAYABLE_AUTO = "auto";
    static TARGET_TYPE_CHOICE = {
        "Default": "FQCARDENGINE.TargetTypeDefault",
        "Skeletons": "FQCARDENGINE.TargetTypeSkeletons",
        "Zone": "FQCARDENGINE.TargetTypeZone",
        "Adjacent": "FQCARDENGINE.TargetTypeAdjacent",
        "CombatEnemies": "FQCARDENGINE.TargetTypeCombatEnemies",
        "CombatAllies": "FQCARDENGINE.TargetTypeCombatAllies"
    };

    /**
     * Comment un choix TOUCHE sa cible. Vide : aucun jet pour toucher, la carte
     * se résout comme avant l'introduction de la classe d'armure. Les deux
     * autres s'excluent : un choix demande soit un jet d'attaque contre la
     * classe d'armure, soit un jet de sauvegarde de la cible contre un DD.
     */
    static HIT_TYPE_NONE = "";
    static HIT_TYPE_ATTACK = "attack";
    static HIT_TYPE_SAVE = "save";
    static HIT_TYPE_CHOICE = {
        "": "FQCARDENGINE.HitTypeNone",
        "attack": "FQCARDENGINE.HitTypeAttack",
        "save": "FQCARDENGINE.HitTypeSave"
    };

    /**
     * D'où vient la base du modificateur de toucher : une caractéristique du
     * lanceur (plus son bonus de maîtrise, comme une attaque de sort), ou l'arme
     * équipée du type demandé — dont dnd5e calcule déjà le modificateur complet.
     * Les jetons d'arme sont ceux des formules de dégâts (`@wpnM`/`@wpnR`) : le
     * choix de l'arme est EXPLICITE, jamais déduit du contenu de la carte.
     */
    static HIT_SOURCE_NONE = "";
    static HIT_SOURCE_ABILITY = "ability";
    static HIT_SOURCE_CHOICE = {
        "": "FQCARDENGINE.HitSourceNone",
        "ability": "FQCARDENGINE.HitSourceAbility",
        ...WEAPON_TOKEN_CHOICE
    };

    /**
     * Indique si un choix demande un jet pour toucher (attaque ou sauvegarde).
     * Un `hitType` vide ou inconnu — le cas de toutes les cartes antérieures à
     * la classe d'armure — répond faux.
     *
     * @param {object} [choice] - Le choix (contenu) d'une carte.
     *
     * @returns {boolean} True si le choix demande un jet pour toucher.
     */
    static hasHitRoll(choice) {
        return choice?.hitType === CardFqSystem.HIT_TYPE_ATTACK
            || choice?.hitType === CardFqSystem.HIT_TYPE_SAVE;
    }

    /**
     * Camp des cibles qu'un réactif PRÉPARÉ se choisit seul à son déclenchement
     * (`ReactiveTargets`). Vide : le camp se déduit du choix — des dégâts, une
     * attaque ou une sauvegarde visent l'ennemi, le reste l'allié. Les deux
     * autres valeurs tranchent les cartes que cette déduction trompe : une
     * carte hostile sans dégâts ni jet, par exemple.
     */
    static REACTIVE_CAMP_AUTO = "";
    static REACTIVE_CAMP_ENEMIES = "enemies";
    static REACTIVE_CAMP_ALLIES = "allies";
    static REACTIVE_CAMP_CHOICE = {
        "": "FQCARDENGINE.ReactiveCampAuto",
        "enemies": "FQCARDENGINE.ReactiveCampEnemies",
        "allies": "FQCARDENGINE.ReactiveCampAllies"
    };

    static MINION_TYPE_NONE = "";
    static MINION_TYPE_BEAST = "beast";
    static MINION_TYPE_SKELETON = "skeleton";
    // Le Squelette Géant a son propre type — et non le type `skeleton` — pour deux
    // raisons : il ne consomme pas le plafond de la piétaille, et les bonus
    // d'invocation stockés sur `system.fq.minions.giantSkeleton` ne profitent
    // qu'à lui (cf. `Minion.statBonus`). C'est le type que les cartes de rituel
    // (Couronne d'ossements, Sceptre de l'ossuaire…) dopent avant son invocation.
    // Il reste un squelette pour tout le reste : voir `MINION_FAMILY`.
    static MINION_TYPE_GIANT_SKELETON = "giantSkeleton";
    // Le Fantôme n'est pas invoqué depuis le compendium des sbires comme les
    // autres types : c'est une COPIE de la cible visée (acteur et jeton), posée
    // sur sa case et confiée au lanceur. Il n'en reste pas moins un sbire pour
    // tout le reste — plafond d'invocations, estampille d'invocateur, comptage
    // sur la scène — d'où un type à part entière plutôt qu'un chemin parallèle.
    static MINION_TYPE_GHOST = "ghost";
    static MINION_TYPE_CHOICE = {
        "": "FQCARDENGINE.MinionTypeNone",
        "beast": "FQCARDENGINE.MinionTypeBeast",
        "skeleton": "FQCARDENGINE.MinionTypeSkeleton",
        "giantSkeleton": "FQCARDENGINE.MinionTypeGiantSkeleton",
        "ghost": "FQCARDENGINE.MinionTypeGhost"
    };

    /**
     * Indique si un type de sbire désigne un fantôme — la COPIE d'une cible, par
     * opposition aux sbires tirés du compendium. La question se pose partout où
     * l'invocation lit sa source : le chemin de création, et les gardes qui
     * exigent une cible.
     *
     * @param {string} [type] - Le type de sbire déclaré par le choix.
     *
     * @returns {boolean} True si le type est celui du fantôme.
     */
    static isGhostType(type) {
        return type === CardFqSystem.MINION_TYPE_GHOST;
    }

    /**
     * La FAMILLE de chaque type de sbire — le GENRE de créature, là où le type
     * est son emplacement d'invocation.
     *
     * Les deux notions ne se séparent aujourd'hui que sur une créature, et c'est
     * tout l'objet de cette table : le Squelette Géant a son propre TYPE
     * (plafond dédié, compteurs de rituel dédiés) mais reste un squelette pour
     * qui le regarde — un sort qui dope « tous vos squelettes » doit le prendre,
     * un comptage d'armée doit le compter. Un type absent de la table est sa
     * propre famille.
     * @type {Object<string, string>}
     */
    static MINION_FAMILY = Object.freeze({
        "beast": "beast",
        "skeleton": "skeleton",
        "giantSkeleton": "skeleton"
    });

    /**
     * La famille d'un type de sbire : le genre auquel s'adressent les cartes de
     * masse et les comptages d'armée.
     *
     * @param {string} [type] - Le type de sbire estampillé à l'invocation.
     *
     * @returns {string} La famille du type (le type lui-même s'il n'en déclare pas).
     */
    static minionFamily(type) {
        return CardFqSystem.MINION_FAMILY[type] ?? type;
    }

    /**
     * Indique si un type de ciblage est un ciblage « combat » (ennemis ou alliés
     * du combat actif) — les deux variantes partagent la même acquisition
     * automatique et les mêmes gardes.
     *
     * @param {string} targetType - Le type de ciblage FQ.
     *
     * @returns {boolean} True pour `CombatEnemies` et `CombatAllies`.
     */
    static isCombatTargetType(targetType) {
        return targetType === this.TARGET_TYPE_COMBAT_ENEMIES || targetType === this.TARGET_TYPE_COMBAT_ALLIES;
    }

    /**
     * Indique si un choix est éphémère : jouer ce choix détruit définitivement la
     * carte (copie de la main ET exemplaire du deck) au lieu de l'envoyer à la
     * défausse. Éphémère et rejouable s'excluent : le champ `replayable` porte
     * l'un ou l'autre.
     *
     * @param {object} [choice] - Le choix (contenu) d'une carte.
     *
     * @returns {boolean} True si le choix est éphémère.
     */
    static isEphemeralChoice(choice) {
        return choice?.replayable === this.REPLAYABLE_EPHEMERAL;
    }

    /**
     * Indique si une carte porte au moins un choix éphémère. Une telle carte ne
     * peut pas servir à payer le coût en défausse d'une autre : sa seule sortie
     * de la main est le jeu, qui la détruit.
     *
     * @param {Card} [card] - La carte.
     *
     * @returns {boolean} True si l'un des choix de la carte est éphémère.
     */
    static hasEphemeralChoice(card) {
        return (card?.system?.fq?.choices ?? []).some(choice => CardFqSystem.isEphemeralChoice(choice));
    }

    /**
     * Indique si un choix est AUTOMATIQUE : le jouer l'installe, et le moteur le
     * rejoue seul au début de chaque tour de son porteur en repayant le coût de
     * la carte. La carte reste en main comme un passif ; elle rejoint la défausse
     * le tour où le coût ne peut plus être payé. Automatique, passif, charges et
     * éphémère se partagent le champ `replayable` et s'excluent donc.
     *
     * @param {object} [choice] - Le choix (contenu) d'une carte.
     *
     * @returns {boolean} True si le choix est automatique.
     */
    static isAutoChoice(choice) {
        return choice?.replayable === this.REPLAYABLE_AUTO;
    }

    /**
     * Retourne l'indice du premier choix automatique d'une carte, ou -1 si la
     * carte n'en porte aucun — le repère du rejeu de début de tour.
     *
     * @param {Card} [card] - La carte.
     *
     * @returns {number} L'indice du choix automatique, ou -1.
     */
    static autoChoiceIndex(card) {
        return (card?.system?.fq?.choices ?? []).findIndex(choice => CardFqSystem.isAutoChoice(choice));
    }

    /**
     * Indique si un choix a déjà été joué pendant le round de combat courant et
     * ne peut donc pas l'être à nouveau. Le verdict combine le marquage
     * `hasBeenPlayed` et l'horodatage `playedRound`, posés au jeu d'un choix
     * passif comme à la génération d'une copie déjà marquée jouée (qui arrive
     * alors en main épuisée pour le round de sa création).
     *
     * Un `replayable` numérique porte des CHARGES : la carte reste rejouable
     * autant de fois que ses charges le permettent, y compris plusieurs fois dans
     * le même tour — et sans compter du tout pour un `replayable` sans limite
     * (`infini`). Seul un `replayable` vide ou l'un des mots-clés `passif`,
     * `auto`, `ephemere` bloque.
     *
     * @param {object} [choice] - Le choix (contenu) d'une carte.
     *
     * @returns {boolean} True si le choix ne peut pas être rejoué avant le round suivant.
     */
    static isPlayedThisRound(choice) {
        const replayable = choice?.replayable ?? "";
        if (CardBound.isUnlimited(replayable) || (replayable !== "" && Number.isFinite(Number(replayable)))) {
            return false;
        }
        return !!choice?.hasBeenPlayed && !!game.combat && choice?.playedRound === game.combat.round?.toString();
    }

    /**
     * Indique quelles variables libres un choix expose au joueur : `XXX` et
     * `YYY` sont saisies au dialogue tant que le choix ne les fixe pas lui-même
     * (`xvalue`/`yvalue`). Le verdict est le même pour le dialogue de jeu, qui
     * affiche les champs, et pour le déclenchement d'une carte préparée, qui
     * doit resubstituer les mêmes valeurs sans passer par un formulaire.
     *
     * @param {object} [choice] - Le choix (contenu) d'une carte.
     *
     * @returns {{hasXVariable: boolean, hasYVariable: boolean, hasVariables: boolean}} Les variables libres du choix.
     */
    static choiceVariables(choice) {
        const serialized = JSON.stringify(choice ?? {});
        const hasXVariable = !choice?.xvalue && serialized.includes("XXX");
        const hasYVariable = !choice?.yvalue && serialized.includes("YYY");
        return {hasXVariable, hasYVariable, hasVariables: hasXVariable || hasYVariable};
    }
    // Formes de zone posables sur le canvas (types de RegionShapeData Foundry v14).
    static ZONE_SHAPE_CHOICE = {
        circle: "FQCARDENGINE.ZoneShapeCircle",
        cone: "FQCARDENGINE.ZoneShapeCone",
        rectangle: "FQCARDENGINE.ZoneShapeRectangle",
        line: "FQCARDENGINE.ZoneShapeLine"
    };
    /**
     * Les classes declarees dans ce monde, en table de choix. Lue au registre
     * (`domain/classes.js`) a chaque acces et non figee ici : un module de
     * contenu peut en ajouter ou en retirer depuis son hook `init`.
     *
     * Les libelles sont des cles de localisation, que le gabarit traduit via son
     * drapeau `localize=true` (`fq-form/card/attributes.hbs`).
     *
     * @returns {Object<string, string>} Identifiant de classe vers cle de libelle.
     */
    static get CLASS_CHOICE() {
        return fqClassChoices();
    }

    static CHANGE_TYPE_CHOICES = Object.fromEntries(
        Object.keys(CONST.ACTIVE_EFFECT_CHANGE_TYPES).map(key => [key, key])
    );

    static DURATION_UNITS_CHOICES = {
        rounds: "FQCARDENGINE.DurationUnitRounds",
        turns: "FQCARDENGINE.DurationUnitTurns"
    };

    static SHOW_ICON_CHOICES = {
        0: "FQCARDENGINE.ShowIconNever",
        1: "FQCARDENGINE.ShowIconConditional",
        2: "FQCARDENGINE.ShowIconAlways"
    };

    /**
     * Définit le schéma de données FQ d'une carte : nombre max d'exemplaires,
     * classe, niveau, indicateur de carte innée, et la liste des choix jouables.
     *
     * @inheritdoc
     * @returns {object} Le schéma de données FQ de la carte.
     */
    static defineSchema() {
        return {
            fq: new SchemaField({
                maxSameCard: new NumberField({required: true, label: "FQCARDENGINE.MaxSameCard"}),
                class: new StringField({
                    required: true, label: "FQCARDENGINE.Class",
                    choices: this.CLASS_CHOICE,
                    initial: () => this.NEUTRAL_CLASS
                }),
                level: new NumberField({required: true, label: "FQCARDENGINE.CardLevel"}),
                isInnate: new BooleanField({required: true, label: "FQCARDENGINE.CardFQInnate"}),
                choices: new ArrayField(this.getChoiceSchema())
            })
        };
    }

    /**
     * Construit le schéma d'un « choix » de carte : coûts (action, mana, zèle, hp,
     * pioche, défausse), ciblage et portée, dégâts/soins et bonus, variables X/Y,
     * formules d'effets, messages, sbires, rejouabilité, son, visuels, actions
     * personnalisées et données de rejeu.
     *
     * @returns {SchemaField} Le schéma d'un choix de carte.
     */
    static getChoiceSchema() {
        return new SchemaField({
            name: new StringField({required: true, label: "FQCARDENGINE.ChoiceName"}),

            action: new StringField({required: true, label: "FQCARDENGINE.ActionPoints"}),
            mana: new StringField({required: true, label: "FQCARDENGINE.ManaPoints"}),
            zeal: new StringField({required: true, label: "FQCARDENGINE.ZealPoints"}),
            reactive: new BooleanField({required: true, label: "FQCARDENGINE.ReactiveCard"}),
            // `blank` : sans lui, la valeur vide (camp déduit) serait rejetée et
            // viderait tous les choix des cartes.
            reactiveCamp: new StringField({
                required: true, blank: true, label: "FQCARDENGINE.ReactiveCamp",
                choices: this.REACTIVE_CAMP_CHOICE,
                localize: true,
                initial: () => this.REACTIVE_CAMP_AUTO,
            }),

            hp: new StringField({required: true, label: "FQCARDENGINE.HpModifier"}),
            draw: new StringField({required: true, label: "FQCARDENGINE.Draw"}),
            drop: new StringField({required: true, label: "FQCARDENGINE.Drop"}),

            targetType: new StringField({
                required: true,
                label: "FQCARDENGINE.TargetType",
                choices: this.TARGET_TYPE_CHOICE,
                initial: () => this.TARGET_TYPE_DEFAULT,
            }),
            minReach: new StringField({required: true, label: "FQCARDENGINE.MinReach"}),
            maxReach: new StringField({required: true, label: "FQCARDENGINE.MaxReach"}),
            nbTargets: new StringField({required: true, label: "FQCARDENGINE.NbTargets"}),

            // Zone (targetType « Zone ») : forme posée sur le canvas et dimensions en cases.
            // zoneSize = rayon (cercle/cône), largeur (rectangle) ou longueur (ligne) ;
            // zoneAngle = ouverture du cône en degrés ; zoneWidth = hauteur du rectangle
            // ou épaisseur de la ligne (défaut : zoneSize / 1 case).
            zoneShape: new StringField({
                required: true,
                label: "FQCARDENGINE.ZoneShape",
                choices: this.ZONE_SHAPE_CHOICE,
                initial: () => "circle",
            }),
            zoneSize: new StringField({required: true, label: "FQCARDENGINE.ZoneSize"}),
            zoneAngle: new StringField({required: true, label: "FQCARDENGINE.ZoneAngle"}),
            zoneWidth: new StringField({required: true, label: "FQCARDENGINE.ZoneWidth"}),
            // Zone réservée aux cases libres (un ouvrage qui s'élève sur la zone) : un
            // seul jeton dessus, et la pose est refusée.
            zoneMustBeFree: new BooleanField({required: false, label: "FQCARDENGINE.ZoneMustBeFree"}),

            damage: new StringField({required: true, label: "FQCARDENGINE.Damage"}),
            // Des dégâts magiques passent outre les résistances qui l'excluent (le
            // loup-garou et ses « attaques non magiques »). Une carte est un sort,
            // donc magique par défaut ; une technique d'arme ordinaire ne l'est pas.
            magical: new BooleanField({required: true, initial: true, label: "FQCARDENGINE.MagicalDamage"}),
            heal: new StringField({required: true, label: "FQCARDENGINE.Heal"}),
            bonusCrit: new StringField({required: true, label: "FQCARDENGINE.BonusCrit"}),
            bonusEva: new StringField({required: true, label: "FQCARDENGINE.BonusEva"}),
            // Les règles de toucher qui ne sont pas des bonus : elles s'écrivaient par
            // un bonus démesuré (`-9999` de critique, `-9999` d'esquive), elles sont
            // des cases à cocher. `noCrit` l'emporte sur `sureCrit`.
            noCrit: new BooleanField({required: false, label: "FQCARDENGINE.NoCrit"}),
            sureCrit: new BooleanField({required: false, label: "FQCARDENGINE.SureCrit"}),
            unavoidable: new BooleanField({required: false, label: "FQCARDENGINE.Unavoidable"}),

            // Jet pour toucher. Un seul modificateur sert aux deux cas : l'attaque
            // jette `d20 + modificateur` contre la classe d'armure, la sauvegarde
            // oppose à la cible un DD de `8 + modificateur` — la règle D&D, où le
            // DD d'un sort vaut `8 + maîtrise + caractéristique`, soit exactement
            // `8 + son modificateur d'attaque`.
            hitType: new StringField({
                required: true, blank: true, label: "FQCARDENGINE.HitType",
                choices: this.HIT_TYPE_CHOICE,
                localize: true,
                initial: () => this.HIT_TYPE_NONE,
            }),
            hitSource: new StringField({
                required: true, blank: true, label: "FQCARDENGINE.HitSource",
                choices: this.HIT_SOURCE_CHOICE,
                localize: true,
                initial: () => this.HIT_SOURCE_NONE,
            }),
            // La caractéristique du LANCEUR, quand la source est `ability`.
            hitAbility: new StringField({
                required: true, blank: true, label: "FQCARDENGINE.HitAbility",
                choices: ABILITY_CHOICE,
                localize: true,
                initial: () => "",
            }),
            // La sauvegarde que lance la CIBLE (`hitType` = « save » uniquement).
            saveAbility: new StringField({
                required: true, blank: true, label: "FQCARDENGINE.SaveAbility",
                choices: ABILITY_CHOICE,
                localize: true,
                initial: () => "",
            }),
            hitBonus: new StringField({required: true, label: "FQCARDENGINE.HitBonus"}),
            // Surcharge complète du DD ; vide, le DD vaut `8 + modificateur`.
            saveDc: new StringField({required: true, label: "FQCARDENGINE.SaveDc"}),

            // Options avancées
            // Controle les valeurs 'XXX' et 'YYY' placés dans les champs textes
            xmin: new StringField({required: true, label: "FQCARDENGINE.Xmin"}),
            xmax: new StringField({required: true, label: "FQCARDENGINE.Xmax"}),
            ymin: new StringField({required: true, label: "FQCARDENGINE.Ymin"}),
            ymax: new StringField({required: true, label: "FQCARDENGINE.Ymax"}),
            // Si remplie, alors ce n'est plus un champ rempli par l'utilisateur mais prérempli par un attribut
            xvalue: new StringField({required: true, label: "FQCARDENGINE.Xvalue"}),
            yvalue: new StringField({required: true, label: "FQCARDENGINE.Yvalue"}),

            chooseCardsList: new StringField({required: true, label: "FQCARDENGINE.ChooseCardsList"}),
            chooseCardsFrom: new StringField({required: true, label: "FQCARDENGINE.ChooseCardsFrom"}),
            chooseCardsLevels: new StringField({required: true, label: "FQCARDENGINE.ChooseCardsLevels"}),
            chooseCardsProposed: new StringField({required: true, label: "FQCARDENGINE.ChooseCardsProposed"}),
            chooseCardsCount: new StringField({required: true, label: "FQCARDENGINE.ChooseCardsCount"}),
            chooseCardsExcludeDeck: new BooleanField({required: false, label: "FQCARDENGINE.ChooseCardsExcludeDeck"}),
            chooseCardsPlayNow: new BooleanField({required: false, label: "FQCARDENGINE.ChooseCardsPlayNow"}),

            // Formule supplémentaire pour apppliquer des effets
            applyEffectsFormulas: new ArrayField(this.getApplyEffectsFormulaSchema(), {label: "FQCARDENGINE.ApplyEffectsFormulas"}),
            // Messages spéciaux à display aux joueurs après utilisation de la carte (utilise localize)
            messages: new ArrayField(this.getMessageSchema(), {label: "FQCARDENGINE.AddingMessages"}),

            // Minions to invoke after use of cards
            minions: new ArrayField(new SchemaField({
                // test to eval in javascript for custom check/ exec
                name: new StringField({required: true, label: "FQCARDENGINE.MinionName"}),
                // Le type décide du plafond d'invocations simultanées appliqué au sbire.
                type: new StringField({
                    required: false,
                    blank: true,
                    label: "FQCARDENGINE.MinionType",
                    choices: this.MINION_TYPE_CHOICE,
                    localize: true,
                    initial: () => this.MINION_TYPE_NONE,
                }),
                // message to display if test false
                data: new SchemaField({
                    hp: new StringField({required: true, label: "FQCARDENGINE.MinionHp"}),
                    damageBonus: new StringField({required: true, label: "FQCARDENGINE.MinionDamageBonus"}),
                    movement: new StringField({required: true, label: "FQCARDENGINE.MinionMovement"}),
                })
            }), {label: "FQCARDENGINE.Minions"}),
            // Le sbire apparaît sur la case de la zone posée (ciblage « Zone ») au lieu
            // d'une case adjacente au lanceur : la pose de la zone TIENT LIEU de choix
            // d'emplacement, et un seul sbire est invoqué.
            minionsOnZone: new BooleanField({required: false, label: "FQCARDENGINE.InvokeMinionOnZone"}),

            // La carte est rejouable (« passif » = reste en main, nombre de charges,
            // ou « infini » = rejouable sans limite, cf. CardBound),
            // « auto » = rejouée seule au début de chaque tour du porteur,
            // ou « ephemere » = détruite définitivement au jeu, sans passer par la défausse
            replayable: new StringField({required: true, label: "FQCARDENGINE.Replayable"}),
            retrieveFromDiscard: new StringField({required: true, label: "FQCARDENGINE.RetrieveFromDiscard"}),
            // Pioche CHOISIE dans le deck de combat : seules les cartes encore dans
            // la pioche (non `drawn`) sont éligibles
            retrieveFromDeck: new StringField({required: true, label: "FQCARDENGINE.RetrieveFromDeck"}),
            destroyFromDiscard: new StringField({required: true, label: "FQCARDENGINE.DestroyFromDiscard"}),
            // `*` = le joueur choisit une carte de sa main, liste de noms = toutes
            duplicateFromHand: new StringField({required: true, label: "FQCARDENGINE.DuplicateFromHand"}),

            // Custom actions
            customEvals: new ArrayField(new SchemaField({
                // script to eval in javascript for custom check/ exec
                script: new StringField({required: true, label: "FQCARDENGINE.CustomEvalScript"}),
                // message to display if test false
                errorMessages: new ArrayField(this.getMessageSchema(), {label: "FQCARDENGINE.CustomEvalErrorMessages"}),
            }), {label: "FQCARDENGINE.CustomEvals"}),
            // Script à effets de bord exécuté au jeu effectif de la carte (CardResolution.resolve),
            // contrairement aux customEvals qui doivent rester des prédicats purs
            executeEval: new StringField({required: true, label: "FQCARDENGINE.ExecuteEval"}),

            // Specific sound to play after card use
            sound: new StringField({required: true, label: "FQCARDENGINE.CardSound"}),
            // Specific FX with Sequence to display after card use
            visual: new SchemaField({
                path: new StringField({required: true, label: "FQCARDENGINE.CardVisual"}),
                onTarget: new BooleanField({required: true, label: "FQCARDENGINE.CardVisualOnTarget"}),
                onCaster: new BooleanField({required: true, label: "FQCARDENGINE.CardVisualOnCaster"}),
            }),

            playedRound: new StringField({required: false}),
            hasBeenPlayed: new BooleanField({required: false}),
        });
    }

    /**
     * Construit le schéma d'une « formule d'effets » : un titre, une formule de
     * jet, et une liste d'effets déclenchés selon le résultat (données d'effet
     * actif, changements, durée, messages, application sur soi ou sur la cible).
     *
     * @returns {SchemaField} Le schéma d'une formule d'effets.
     */
    static getApplyEffectsFormulaSchema() {
        return new SchemaField({
            title: new StringField({required: true, label: "FQCARDENGINE.FormulaTitle"}),
            formula: new StringField({required: true, label: "FQCARDENGINE.Formula"}),
            effects: new ArrayField(new SchemaField({
                // Le resultat pour appliquer l'effet sur la formule du applyEffectsFormulas
                result: new StringField({required: true, label: "FQCARDENGINE.FormulaResultToApplyEffect"}),
                self: new BooleanField({required: true, label: "FQCARDENGINE.SelfApplyEffect"}),
                // Le données de l'effets
                data: new ArrayField(new SchemaField({
                    status: new StringField({
                        required: true,
                        blank: true,
                        initial: "",
                        choices: StatusEffects.STATUS_CHOICES,
                        localize: true,
                        label: "FQCARDENGINE.EffectStatus"
                    }),
                    name: new StringField({required: true, label: "FQCARDENGINE.EffectLabel"}),
                    img: new FilePathField({
                        categories: ["IMAGE"],
                        initial: () => this.DEFAULT_ICON,
                        required: true,
                        label: "FQCARDENGINE.EffectIcon"
                    }),
                    expireOnDamage: new BooleanField({required: true, label: "FQCARDENGINE.EffectExpireOnDamage"}),
                    expireOnTempHpSpent: new BooleanField({
                        required: true,
                        label: "FQCARDENGINE.EffectExpireOnTempHpSpent"
                    }),
                    showIcon: new NumberField({
                        required: true,
                        initial: 1,
                        choices: this.SHOW_ICON_CHOICES,
                        localize: true,
                        label: "FQCARDENGINE.EffectShowIcon"
                    }),
                    // Les changements d'état de l'effet
                    changes: new ArrayField(new SchemaField({
                        key: new StringField({required: true, label: "FQCARDENGINE.EffectChangeKey"}),
                        value: new StringField({required: true, label: "FQCARDENGINE.EffectChangeValue"}),
                        type: new StringField({
                            required: true,
                            label: "FQCARDENGINE.EffectChangeType",
                            choices: this.CHANGE_TYPE_CHOICES,
                            initial: () => "add"
                        }),
                        priority: new NumberField({
                            required: false,
                            nullable: true,
                            integer: true,
                            label: "FQCARDENGINE.EffectChangePriority",
                            initial: null
                        }),
                    }), {label: "FQCARDENGINE.EffectChanges"}),
                    duration: new SchemaField({
                        value: new StringField({required: true, label: "FQCARDENGINE.EffectDurationValue"}),
                        units: new StringField({
                            required: true,
                            choices: this.DURATION_UNITS_CHOICES,
                            initial: () => "rounds",
                            localize: true,
                            label: "FQCARDENGINE.EffectDurationUnits"
                        }),
                    }),
                }), {label: "FQCARDENGINE.EffectDatas"}),
                removeEffectName: new StringField({required: true, label: "FQCARDENGINE.RemoveEffectName"}),
                messages: new ArrayField(this.getMessageSchema(), {label: "FQCARDENGINE.EffectMessages"}),
            }), {label: "FQCARDENGINE.FormulaEffects"}),
        });
    }

    /**
     * Construit le schéma d'un message localisable : une clé de traduction et un
     * argument de formatage optionnel.
     *
     * @returns {SchemaField} Le schéma d'un message.
     */
    static getMessageSchema() {
        return new SchemaField({
            key: new StringField({required: true, label: "FQCARDENGINE.MessageKey"}),
            arg: new StringField({required: true, label: "FQCARDENGINE.MessageArg"}),
        });
    }
}
