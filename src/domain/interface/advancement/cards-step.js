/**
 * Étape « Cartes » de la montée de niveau : composer son deck parmi les cartes
 * que débloquent les niveaux visés, DANS l'assistant d'avancement de dnd5e, avec
 * Précédent et Suivant, avant les autres choix du niveau.
 *
 * L'étape n'est inscrite dans aucune classe : elle s'insère en tête de
 * l'assistant à son ouverture (`insert`, sur `dnd5e.preAdvancementManagerRender`)
 * quand il monte une classe FQ d'un personnage qui a déjà un deck. La première
 * classe d'un personnage n'en a pas : son deck naît de ses cartes de départ.
 *
 * Le joueur y compose un BROUILLON (`DraftDeck`) avec la vue du grimoire
 * (`SpellbookView`), la même que dans la fenêtre du grimoire : mêmes gestes,
 * mêmes badges, mêmes filtres, mêmes verrous (plancher du deck, combat). Les
 * cartes que le niveau débloque y portent la marque « Nouveau », et toutes se
 * chiffrent pour le personnage qui monte, tel que l'assistant le tient. Les
 * tuiles des étapes suivantes fondent leur conseil sur ce brouillon. Refermer
 * l'assistant l'oublie ; le valider l'applique au deck réel, une fois le
 * grimoire reconstruit (cf. `dnd5e.hook.js`).
 */
import DisplayCard from "../card-svg/display-card.js";
import PackUtils from "../../../core/utils/pack.utils.js";
import Constants from "../../constants.js";
import {PATTERN_PACK_NAME} from "../../engine/shared/card-encyclopedia.js";
import {isFqClass} from "../../engine/shared/class-progression.js";
import {isRecent, mergeByName, readAcquired, resolveAcquired} from "../../trading/acquired-cards.js";
import DraftDeck from "../../trading/draft-deck.js";
import TradingCards, {DECK_TYPE} from "../../trading/trading-cards.js";
import SpellbookView from "../window/spellbook-view.js";
import {whenInPage} from "./level-up-deck.js";
import {setLevelUpDraft} from "./level-up-draft.js";

/** Le gabarit du contenu de l'étape. */
const TEMPLATE = "modules/fq-card-engine/src/templates/advancement/cards-step.hbs";

/** La largeur de l'assistant sur l'étape « Cartes », en pixels, bornée par l'écran. */
const WIDE_WIDTH = 1280;

/**
 * L'« avancement » que l'étape présente à dnd5e : l'assistant et la classe de
 * flux de dnd5e n'en lisent que le nom, l'aide, l'objet porteur, et les
 * méthodes d'application, qui n'ont ici rien à écrire sur le personnage — le
 * brouillon vit à côté, et ne touche au deck qu'à la validation.
 */
export class CardsAdvancement {

    /** Le type lu par dnd5e pour l'attribut `data-type` du flux. */
    static typeName = "FqCards";

    /**
     * @param {object} item - L'objet de classe de la copie de travail.
     * @param {{draft: DraftDeck, current: Record<string, number>, target: Record<string, number>, actor: ?object}} plan
     *        Le brouillon, les niveaux de classe avant et après la montée, et le
     *        personnage dont les cartes parlent.
     */
    constructor(item, plan) {
        this.id = "fq-cards";
        this.item = item;
        this.plan = plan;
    }

    /** @returns {string} Le titre de l'étape. */
    get name() {
        return game.i18n.localize("FQCARDENGINE.LevelUpCardsTitle");
    }

    /** @returns {string} L'aide affichée sous le titre. */
    get hint() {
        return game.i18n.localize("FQCARDENGINE.LevelUpCardsHint");
    }

    /** Rien à écrire sur la copie de travail. */
    async apply() {}

    /** Rien à restaurer : le brouillon survit aux allers-retours. */
    async restore() {}

    /**
     * Rien à défaire ; dnd5e garde la valeur rendue et la repasse à `restore`.
     *
     * @returns {Promise<object>} Une valeur vide.
     */
    async reverse() {
        return {};
    }

    /**
     * L'étape attend toujours le joueur.
     *
     * @returns {Promise<false>}
     */
    async automaticApplicationValue() {
        return false;
    }

    /** @returns {Promise<string>} Pas de résumé. */
    async summaryForLevel() {
        return "";
    }
}

/** @type {WeakSet<object>} Les assistants déjà examinés, pour n'insérer l'étape qu'une fois. */
const examined = new WeakSet();

/** @type {?Function} La classe de flux, construite au premier besoin (dnd5e doit être chargé). */
let flowClass = null;

/**
 * La classe de flux de l'étape, sous-classe du flux V2 de dnd5e.
 *
 * Construite à la demande : la classe de base n'existe qu'une fois dnd5e chargé.
 * Le flux n'est qu'un hôte de la vue du grimoire ; il ne soumet rien (les
 * filtres de la vue sont des champs du formulaire, et un rendu à chaque
 * changement effacerait la saisie en cours).
 *
 * @returns {Function} La classe de flux.
 */
export function cardsFlowClass() {
    if (flowClass) {
        return flowClass;
    }
    const {AdvancementFlowV2} = dnd5e.applications.advancement;
    flowClass = class CardsFlow extends AdvancementFlowV2 {

        /** @override */
        static DEFAULT_OPTIONS = {
            // `fq-spellbook-window` apporte les tailles de carte et les styles de
            // la vue, comme pour l'encyclopédie.
            classes: ["fq-spellbook-window", "fq-cards-flow"],
            form: {submitOnChange: false},
            actions: {
                fqAddCopy(event, target) {
                    return this.view?.add(target, event?.shiftKey === true);
                },
                fqResetFilters() {
                    this.view?.resetFilters();
                }
            }
        };

        /** @override */
        static PARTS = {
            ...AdvancementFlowV2.PARTS,
            content: {template: TEMPLATE}
        };

        /** @type {?SpellbookView} La vue, créée au premier rendu et gardée d'un rendu à l'autre. */
        view = null;

        /** @inheritDoc */
        async _prepareContentContext(context, _options) {
            const plan = this.advancement.plan;
            this.view ??= await CardsStep.createView(plan);
            return Object.assign(context, this.view.prepareContext(), {
                intro: CardsStep.intro(this.view.newNames.size)
            });
        }

        /** @inheritDoc */
        async _onRender(context, options) {
            await super._onRender(context, options);
            await this.view?.mount(this.element);
            // dnd5e insère le flux dans l'assistant après son rendu : la taille des
            // descriptions se mesure une fois la vue dans la page.
            whenInPage(this.element, () => DisplayCard.fitDescriptionSize(this.element));
        }

        /** Le brouillon est déjà à jour : rien à soumettre. */
        async _handleForm() {}

        /** @inheritDoc */
        _onClose(options) {
            this.view?.dispose();
            super._onClose(options);
        }
    };
    return flowClass;
}

/**
 * L'étape « Cartes » : quand l'insérer, quoi présenter, et la place qu'elle
 * prend dans l'assistant.
 */
export default class CardsStep {

    /**
     * Les niveaux de classe FQ du personnage avant la montée, et ceux qu'il aura
     * à la fin de l'assistant, par nom de classe.
     *
     * @param {object} manager - L'assistant d'avancement.
     *
     * @returns {{current: Record<string, number>, target: Record<string, number>}}
     */
    static levels(manager) {
        const current = TradingCards.classLevels(Constants.actorFQClasses(manager.actor));
        const target = {...current};
        for (const step of manager.steps ?? []) {
            const classItem = step.class?.item;
            if (!classItem || !isFqClass(classItem)) continue;
            target[classItem.name] = Math.max(target[classItem.name] ?? 0, Number(step.class.level) || 0);
        }
        return {current, target};
    }

    /**
     * Ce qu'il faut à l'étape pour cet assistant, ou null s'il n'en faut pas :
     * l'assistant doit monter au moins une classe FQ sans en descendre aucune,
     * pour un personnage qui a déjà un deck.
     *
     * @param {object} manager - L'assistant d'avancement.
     *
     * @returns {?{deck: Cards, firstStep: object, current: Record<string, number>, target: Record<string, number>}}
     */
    static plan(manager) {
        const steps = manager.steps ?? [];
        const firstStep = steps.find(step => step.class?.item && isFqClass(step.class.item));
        if (!firstStep || steps.some(step => step.type === "reverse")) {
            return null;
        }
        const {current, target} = CardsStep.levels(manager);
        if (!Object.keys(target).some(name => target[name] > (current[name] ?? 0))) {
            return null;
        }
        const deck = TradingCards.getFirstDeck(manager.actor?.id, DECK_TYPE, false);
        return deck ? {deck, firstStep, current, target} : null;
    }

    /**
     * Insère l'étape en tête de l'assistant, une seule fois, au premier rendu.
     *
     * Appelée sur `dnd5e.preAdvancementManagerRender`, que dnd5e déclenche juste
     * avant de présenter l'étape courante : à la première, l'étape insérée
     * devient celle que le joueur voit en premier. Elle porte la classe et le
     * niveau de la première étape de classe, pour que dnd5e règle la copie de
     * travail exactement comme il l'aurait fait.
     *
     * @param {object} manager - L'assistant d'avancement.
     *
     * @returns {void}
     */
    static insert(manager) {
        if (examined.has(manager)) {
            return;
        }
        examined.add(manager);
        if (manager.step !== manager.steps?.[0]) {
            return;
        }
        const plan = CardsStep.plan(manager);
        if (!plan) {
            return;
        }
        const draft = new DraftDeck(plan.deck);
        setLevelUpDraft(manager, draft);
        const {item, level} = plan.firstStep.class;
        // La copie de travail de l'assistant, et non la fiche : c'est elle que
        // la montée fait évoluer d'une étape à l'autre.
        const actor = manager.clone ?? manager.actor ?? null;
        const Flow = cardsFlowClass();
        const flow = new Flow({
            document: new CardsAdvancement(item, {draft, current: plan.current, target: plan.target, actor}),
            level
        });
        manager.steps.unshift({type: "forward", flow, class: {item, level}});
    }

    /**
     * La bibliothèque de l'étape : les cartes que débloquent les niveaux visés,
     * lues dans les decks patrons comme le fait la reconstruction du grimoire,
     * celles que le personnage a acquises par ailleurs (cf. `acquired-cards.js`),
     * et les noms de celles que la montée apporte.
     *
     * Une carte acquise depuis le dernier niveau pris — le booster ouvert juste
     * avant cette montée — est « nouvelle » au même titre qu'une carte débloquée :
     * c'est elle que le joueur vient chercher ici. Acquise plus tôt, elle est
     * connue.
     *
     * @param {{current: Record<string, number>, target: Record<string, number>, actor: ?object}} plan
     *        Les niveaux avant et après, et le personnage qui monte.
     *
     * @returns {Promise<{library: {cards: {contents: object[], get: Function}}, newNames: Set<string>}>}
     */
    static async readLibrary(plan) {
        const patterns = await PackUtils.documentsFrom(PATTERN_PACK_NAME);
        const acquired = await resolveAcquired(readAcquired(plan.actor));
        const cards = mergeByName(TradingCards.unlockedCards(patterns, plan.target), acquired.map(({card}) => card));
        const currentLevel = Object.values(plan.current ?? {}).reduce((sum, level) => sum + level, 0);
        const known = new Set(TradingCards.unlockedCards(patterns, plan.current).map(card => card.name));
        for (const {entry, card} of acquired) {
            if (!isRecent(entry, currentLevel)) {
                known.add(card.name);
            }
        }
        const byId = new Map(cards.map(card => [card.id, card]));
        return {
            library: {cards: {contents: cards, get: id => byId.get(id)}},
            newNames: new Set(cards.map(card => card.name).filter(name => !known.has(name)))
        };
    }

    /**
     * La vue du grimoire de l'étape, sur sa bibliothèque et son brouillon.
     *
     * Les cartes viennent des decks patrons, qui ne sont à personne : c'est le
     * plan qui dit pour quel personnage les chiffrer.
     *
     * @param {{draft: DraftDeck, current: Record<string, number>, target: Record<string, number>, actor: ?object}} plan
     *
     * @returns {Promise<SpellbookView>}
     */
    static async createView(plan) {
        const {library, newNames} = await CardsStep.readLibrary(plan);
        return new SpellbookView(library, plan.draft, {newNames, actor: plan.actor});
    }

    /**
     * La phrase d'accueil de l'étape.
     *
     * @param {number} newCount - Le nombre de cartes que la montée débloque.
     *
     * @returns {string} La phrase localisée.
     */
    static intro(newCount) {
        return newCount > 0
            ? game.i18n.format("FQCARDENGINE.LevelUpCardsIntro", {count: newCount})
            : game.i18n.localize("FQCARDENGINE.LevelUpCardsIntroNone");
    }

    /**
     * Élargit l'assistant sur l'étape « Cartes » et lui rend sa largeur sur les
     * autres. Appelée après chaque rendu de l'assistant : dnd5e y repose sa
     * propre largeur.
     *
     * @param {object} manager - L'assistant d'avancement.
     *
     * @returns {void}
     */
    static fitManager(manager) {
        const onCards = manager.step?.flow?.advancement instanceof CardsAdvancement;
        const width = onCards
            ? Math.min(WIDE_WIDTH, Math.round(window.innerWidth * 0.9))
            : manager.options?.position?.width;
        if (!Number.isFinite(width) || manager.position?.width === width) {
            return;
        }
        manager.setPosition({width, left: Math.max(0, Math.round((window.innerWidth - width) / 2))});
    }
}
