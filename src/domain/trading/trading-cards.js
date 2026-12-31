import Constants, {isGeneratedCard} from "../constants.js";
import {MAX_CLASS_LEVEL} from "../classes.js";
import {sampleItems} from "../../core/utils/random.utils.js";
import PackUtils from "../../core/utils/pack.utils.js";
import {actorOf, DECK_TYPE, findStack, HAND_TYPE, PILE_TYPE, SPELLBOOK_TYPE} from "./card-stacks.js";
import {
    ACQUIRED_FLAG,
    addAcquired,
    cardReference,
    mergeByName,
    readAcquired,
    resolveAcquired
} from "./acquired-cards.js";

// Les types FQ de jeux de cartes vivent dans `card-stacks.js`, sans dépendance :
// le contexte d'acteur en a besoin sans pouvoir importer ce module-ci. Ils sont
// réexportés ici, où tout le module a pris l'habitude de les lire.
export {DECK_TYPE, HAND_TYPE, PILE_TYPE, SPELLBOOK_TYPE} from "./card-stacks.js";

/**
 * Nom du deck de compendium portant les cartes neutres, communes à toutes les
 * classes FQ : elles se débloquent au niveau global du personnage (somme des
 * niveaux de ses classes FQ), pas au niveau d'une classe particulière.
 */
export const NEUTRAL_PATTERN_DECK_NAME = "Neutral Base";

/**
 * Le nom du compendium des decks patrons, dans tous les modules qui en
 * fournissent un (cf. `PackUtils.packsNamed`).
 */
const PATTERN_PACK_NAME = "decks-pattern-fq8";

/**
 * Le suffixe du deck patron d'une classe (`"Monk Base"`) : seuls ces decks, et
 * le deck neutre, portent des cartes de grimoire. Les autres decks du
 * compendium (`"… Generated"`, runes) ne tiennent que des cartes fabriquées en
 * combat.
 */
const CLASS_PATTERN_SUFFIX = " Base";

/**
 * Niveau des cartes de départ : le premier niveau du jeu. Le deck de combat
 * est créé avec tous les exemplaires des cartes de ce niveau de la classe FQ
 * principale et du deck neutre, et le total de ces exemplaires fixe le
 * plancher du deck, figé dans `system.fq.minSize` à sa création (cf.
 * {@link TradingCards.buildStartingCards} et {@link TradingCards.deckMinSize}) :
 * le joueur peut ensuite remplacer ces cartes par d'autres, jamais descendre
 * sous ce nombre. Il n'existe pas de niveau 0.
 */
export const STARTING_CARD_LEVEL = 1;

/**
 * Exécutant de la reconstruction des jeux d'un acteur, ou null tant qu'aucun
 * n'est enregistré (tests, ou moteur chargé sans socket) : la reconstruction se
 * fait alors sur le client local.
 *
 * @type {?function(string): Promise<void>}
 */
let rebuildRunner = null;

/**
 * Diffuseur du signal de fin de reconstruction, ou null tant qu'aucun n'est
 * enregistré : le signal reste alors local au client qui a reconstruit.
 *
 * @type {?function(string): void}
 */
let rebuiltBroadcaster = null;

/**
 * Enregistre l'exécutant de la reconstruction des jeux d'un acteur.
 *
 * La reconstruction détruit et recrée des documents `Cards` du monde : un
 * joueur n'a pas le droit d'en créer (permission `CARDS_CREATE`), et deux
 * clients qui la mèneraient de front se disputeraient la suppression du
 * grimoire — le perdant levant « Cards "id" does not exist! » puis renonçant à
 * reconstruire. Elle n'est donc menée que par un seul client, côté MJ, et c'est
 * le hook qui possède le socket qui vient s'annoncer ici : le moteur continue
 * de n'en rien savoir.
 *
 * @param {function(string): Promise<void>} fn - L'exécutant, appelé avec l'id de l'acteur à reconstruire.
 *
 * @returns {void}
 */
export function registerDeckRebuildRunner(fn) {
    rebuildRunner = fn;
}

/**
 * Enregistre le diffuseur du signal de fin de reconstruction.
 *
 * Le signal doit atteindre TOUS les clients et non le seul qui a mené la
 * reconstruction : le grimoire du déclencheur de l'advancement s'ouvre dessus
 * (cf. `hook/integration/dnd5e.hook.js`) et les barres de main s'y
 * rafraîchissent (cf. `domain/interface/window/hand-board.js`), chacun chez
 * lui.
 *
 * @param {function(string): void} fn - Le diffuseur, appelé avec l'id de l'acteur reconstruit.
 *
 * @returns {void}
 */
export function registerDeckRebuiltBroadcaster(fn) {
    rebuiltBroadcaster = fn;
}

export default class TradingCards {

    /**
     * Fonctions debounce indexées par id d'ACTEUR.
     * Garantit qu'une seule reconstruction est menée par acteur dans une fenêtre
     * de 300 ms, même si updateItem est déclenché plusieurs fois simultanément
     * (cas du multi-classe).
     *
     * @type {Object<string, function>}
     */
    static debouncedUpdateDeckByActor = {};

    /**
     * Les droits d'un jeu de cartes FQ : ceux de l'ACTEUR auquel il appartient,
     * recopiés tels quels.
     *
     * Un jeu n'est plus attribué à un utilisateur mais à un personnage : tous
     * ceux qui possèdent le personnage jouent sa main, et eux seuls. Recopier
     * l'`ownership` de l'acteur — y compris ses niveaux intermédiaires — fait
     * que les droits sur les cartes suivent exactement les droits sur la fiche,
     * sans seconde règle à tenir à jour.
     *
     * @param {object} [actor] - L'acteur propriétaire du jeu.
     *
     * @returns {object} Les droits à poser sur le document `Cards`.
     */
    static stackOwnership(actor) {
        return {default: 0, ...(actor?.ownership ?? {})};
    }

    /**
     * Vérifie si les cartes à créer peuvent être ajoutées au deck cible,
     * en respectant la limite `maxSameCard` par carte.
     *
     * @param {object} to                              - Le deck cible.
     * @param {object[]} [to.cards]                    - Les cartes déjà présentes dans le deck.
     * @param {object} action                          - L'action contenant les cartes à créer.
     * @param {object[]} [action.toCreate]             - Les cartes à ajouter.
     * @param {object} [action.toCreate[].system.fq.maxSameCard] - Limite d'exemplaires autorisés.
     *
     * @returns {boolean} True si toutes les cartes peuvent être ajoutées, false sinon.
     *
     * @example
     * const canAdd = Deck.canPassCardsToDeck(deck, { toCreate: [card] });
     */
    static canPassCardsToDeck(to, action) {
        if (action?.toCreate && action.toCreate.length > 0) {
            let canAddCard = true;
            action.toCreate.forEach(card => {
                if (card.system?.fq?.maxSameCard && to.cards.filter(c => c.name === card.name).length >= card.system?.fq?.maxSameCard) {
                    canAddCard = false;
                }
            });
            if (!canAddCard) {
                return false;
            }
        }
        return true;
    }

    /**
     * Vérifie si un advancement de classe peut être appliqué pour le document donné.
     *
     * Une classe FQ sans parent (item du répertoire du monde) n'a par construction aucun
     * porteur : elle est refusée, avec un warning, plutôt que de faire lever une erreur
     * au hook appelant. Tout personnage porteur est en revanche accepté : les jeux
     * appartiennent au personnage, pas à un utilisateur, et aucune attribution n'est
     * donc attendue.
     *
     * @param {ItemData} document               - Le document item concerné par l'advancement.
     * @param {object}   [options]              - Les options du Hook appelant.
     * @param {boolean}  [options.isAdvancement] - True si la mise à jour est un advancement.
     *
     * @returns {boolean} True si l'advancement peut être appliqué, false sinon.
     *
     * @example
     * Hooks.on("preUpdateItem", (document, changed, options) => {
     *     if (!Deck.checkIfCanUpdateClasses(document, options)) return false;
     * });
     */
    static checkIfCanUpdateClasses(document, options) {
        if (options?.isAdvancement && Constants.isFQClasses(document) && !document.parent?.id) {
            ui.notifications.warn("FQCARDENGINE.NoActorForClass", {localize: true});
            return false;
        }
        return true;
    }

    /**
     * Vérifie qu'une classe FQ ne dépasse pas le plafond de niveau du jeu
     * ({@link MAX_CLASS_LEVEL}). Affiche un avertissement et refuse l'opération
     * au-delà : la progression d'un personnage passe alors obligatoirement par
     * une autre classe.
     *
     * Le niveau demandé n'est lu que sur le porteur fourni — jamais sur le
     * document lui-même lors d'une mise à jour — pour qu'un personnage déjà
     * au-delà du plafond (partie antérieure au plafond, correction du MJ) reste
     * modifiable sur tout le reste de sa fiche.
     *
     * @param {ItemData} document - Le document item concerné.
     * @param {object}   source   - Le porteur du niveau demandé : le delta de
     *                              mise à jour, ou le document lui-même à la création.
     *
     * @returns {boolean} True si le niveau demandé est acceptable, false sinon.
     *
     * @example
     * Hooks.on("preUpdateItem", (document, changed) => TradingCards.checkClassLevelCap(document, changed));
     */
    static checkClassLevelCap(document, source) {
        if (!Constants.isFQClasses(document)) return true;

        // Le delta d'une mise à jour Foundry arrive imbriqué ou aplati selon l'appelant.
        const requested = source?.system?.levels ?? source?.["system.levels"];
        if (requested === undefined || requested === null) return true;

        if (Number(requested) <= MAX_CLASS_LEVEL) return true;

        ui.notifications.warn(game.i18n.format("FQCARDENGINE.MaxClassLevelReached", {max: MAX_CLASS_LEVEL}));
        return false;
    }

    /**
     * Gère la mise à jour des jeux d'un personnage lors d'un changement de niveau (advancement).
     *
     * Foundry déclenche `updateItem` autant de fois qu'il y a de classes sur le personnage
     * lors d'un advancement. Pour éviter de recréer les jeux N fois, un debounce par id
     * d'acteur est maintenu dans `debouncedUpdateDeckByActor` : seul le dernier événement
     * dans la fenêtre de 300 ms déclenche effectivement le delete + create.
     * Plusieurs personnages sont gérés indépendamment grâce au Map.
     * Les hooks CRUD de document étant rejoués sur CHAQUE client connecté, seul celui qui
     * a réellement fait la modification programme la reconstruction : deux clients qui la
     * mèneraient de front se disputeraient la suppression du grimoire (cf.
     * {@link registerDeckRebuildRunner}). La reconstruction elle-même part ensuite chez le
     * MJ, seul habilité à créer des documents `Cards`.
     * Une fois le rebuild réellement résolu, émet chez tous les clients un hook custom
     * portant l'id de l'ACTEUR : c'est l'unique signal fiable de fin de reconstruction
     * (D4-07), consommé par `src/hook/integration/dnd5e.hook.js` pour appliquer au deck
     * le brouillon de l'étape « Cartes » de la montée de niveau une fois le grimoire
     * réellement reconstruit.
     *
     * @example
     * // Déclaration du Hook au chargement du module
     * Hooks.on("updateItem", (document, changed, options, userId) => {
     *     Deck.updateDeckWhenChange(document, options, userId);
     * });
     *
     * @param {ItemData} document  - Le document item mis à jour par Foundry.
     * @param {object}   options   - Les options passées par le Hook updateItem.
     * @param {boolean}  options.isAdvancement - True si la mise à jour provient d'un advancement.
     * @param {object}   options.parent        - Le parent de l'item (le personnage).
     * @param {string}   options.parent.id     - L'id du personnage concerné par l'advancement.
     * @param {string}   userId                - L'id de l'utilisateur à l'origine de la modification.
     *
     * @returns {void}
     */
    static updateDeckWhenChange(document, options, userId) {
        if (!options.isAdvancement || !Constants.isFQClasses(document)) return;
        if (userId !== game.user?.id) return;

        const actorId = options.parent?.id ?? document.parent?.id;
        if (!actorId) return;

        if (!TradingCards.debouncedUpdateDeckByActor[actorId]) {
            TradingCards.debouncedUpdateDeckByActor[actorId] = foundry.utils.debounce(async (targetActorId) => {
                // Le signal part dans tous les cas, échec compris : les
                // consommateurs qui attendent la fin de la reconstruction
                // resteraient sinon armés indéfiniment, sans jamais rien
                // recevoir ni pouvoir se désarmer.
                try {
                    await TradingCards.rebuildDeckForActor(targetActorId);
                } catch (err) {
                    ui.notifications.error(err.message);
                } finally {
                    TradingCards.signalDeckRebuilt(targetActorId);
                }
            }, 300);
        }

        TradingCards.debouncedUpdateDeckByActor[actorId](actorId);
    }

    /**
     * Reconstruit les jeux d'un acteur par l'exécutant enregistré — le MJ
     * (cf. {@link registerDeckRebuildRunner}) — ou localement à défaut
     * d'exécutant.
     *
     * @param {string} actorId - L'id de l'acteur dont les jeux sont reconstruits.
     *
     * @returns {Promise<void>}
     */
    static async rebuildDeckForActor(actorId) {
        if (rebuildRunner) {
            return await rebuildRunner(actorId);
        }
        return await TradingCards.updateDeckForActor(actorId);
    }

    /**
     * Émet le signal de fin de reconstruction des jeux d'un acteur : chez tous
     * les clients si un diffuseur est enregistré (cf.
     * {@link registerDeckRebuiltBroadcaster}), localement à défaut.
     *
     * @param {string} actorId - L'id de l'acteur dont les jeux viennent d'être reconstruits.
     *
     * @returns {void}
     */
    static signalDeckRebuilt(actorId) {
        if (rebuiltBroadcaster) {
            rebuiltBroadcaster(actorId);
            return;
        }
        Hooks.callAll("fq-card-engine.deckRebuilt", actorId);
    }

    /**
     * Met à jour l'ensemble des jeux (Deck, Hand, Pile, et éventuellement Spellbook)
     * d'un ACTEUR donné, à partir des compendiums FQ.
     * Les cartes de classe se débloquent au niveau de leur classe ; les cartes du deck
     * neutre (cf. {@link NEUTRAL_PATTERN_DECK_NAME}) se débloquent au niveau global du
     * personnage — somme des niveaux de ses classes FQ — dès qu'il en a au moins une.
     *
     * À sa création — c'est-à-dire quand le personnage reçoit sa première
     * classe FQ — le deck de combat reçoit les cartes de départ de la classe
     * principale et du deck neutre (cf. {@link TradingCards.buildStartingCards})
     * et fige leur nombre comme plancher (`system.fq.minSize`). C'est le seul peuplement
     * automatique du deck ET le seul calcul du plancher : un deck existant
     * n'est plus jamais ni rempli ni recalculé, quoi qu'il arrive ensuite aux
     * classes du personnage. Perdre toutes ses classes FQ n'est pas un cas
     * géré : faute de classe principale, la reconstruction s'arrête avant
     * d'arriver ici.
     *
     * @param {string} actorId - L'id Foundry de l'acteur cible.
     *
     * @returns {Promise<void>}
     *
     * @example
     * await Deck.updateDeckForActor(actor.id);
     */
    static async updateDeckForActor(actorId) {
        const actor = actorOf(actorId);

        if (!actor?.name) {
            if (!game.user?.isGM) ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoOwnedCharacter"));
            return;
        }

        const ownership = TradingCards.stackOwnership(actor);
        const allFQClasses = Constants.actorFQClasses(actor);
        const mainClass = allFQClasses.find(c => c.system.isOriginalClass);

        const compendium = await PackUtils.documentsFrom(PATTERN_PACK_NAME);
        const nameOriginDeck = mainClass?.name + " Base";
        const originDeck = compendium.find(pack => pack.name === nameOriginDeck);
        if (!mainClass || !originDeck) {
            if (!game.user?.isGM) ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoMainClass"));
            return;
        }
        // Create Hand if not exist
        let hand = TradingCards.getFirstDeck(actor.id, HAND_TYPE, false);
        if (!hand) {
            let handName = game.i18n.localize("FQCARDENGINE.HandPrefixName") + actor.name;
            await Cards.create({
                name: handName,
                type: "hand",
                system: {...originDeck?.system, fq: {type: "HAND", owner: actor.id}},
                ownership
            });
        }

        // Create Pile if not exist
        let pile = TradingCards.getFirstDeck(actor.id, PILE_TYPE, false);
        if (!pile) {
            let pileName = game.i18n.localize("FQCARDENGINE.PilePrefixName") + actor.name;
            await Cards.create({
                name: pileName,
                type: "pile",
                system: {...originDeck?.system, fq: {type: "PILE", owner: actor.id}},
                ownership
            });
        }

        // --- Calcul des niveaux actuels par classe et recréation du spellbook ---
        let spellBook = TradingCards.getFirstDeck(actor.id, SPELLBOOK_TYPE, false);
        const oldClassLevels = spellBook?.system?.fq?.classLevels ?? {};
        const newClassLevels = TradingCards.classLevels(allFQClasses);
        if (spellBook) {
            await Cards.deleteDocuments([spellBook.id]);
        }

        // Ce que le personnage a acquis hors de ses niveaux de classe (booster,
        // récompense) rejoint ce que ses niveaux débloquent : sans cette
        // relecture, la reconstruction l'effacerait du grimoire.
        const acquired = (await resolveAcquired(readAcquired(actor))).map(({card}) => card);
        const allCards = mergeByName(TradingCards.unlockedCards(compendium, newClassLevels), acquired);
        const neutralDeck = compendium.find(pack => pack.name === NEUTRAL_PATTERN_DECK_NAME);
        const neutralCards = neutralDeck ? [...neutralDeck.cards] : [];
        const newGlobalLevel = Object.values(newClassLevels).reduce((sum, level) => sum + level, 0);
        let spellBookName = game.i18n.localize("FQCARDENGINE.SpellBookPrefixName") + actor.name;
        spellBook = await Cards.create({
            ...originDeck,
            name: spellBookName,
            type: "deck",
            cards: [],
            system: {...originDeck?.system, fq: {type: "SPELLBOOK", owner: actor.id, classLevels: newClassLevels}},
            ownership
        });
        await TradingCards.createCardsForDeck(spellBook, allCards);

        // --- Calcul du delta des cartes perdues par classe (D4-01/D4-02 : le
        // deck de combat n'est jamais peuplé automatiquement, hors cartes
        // obligatoires ; le retrait des cartes devenues indisponibles reste
        // nécessaire) ---
        let cardsToRemove = [];

        const allClassNames = new Set([...Object.keys(oldClassLevels), ...Object.keys(newClassLevels)]);
        for (const className of allClassNames) {
            const oldLevel = oldClassLevels[className] ?? 0;
            const newLevel = newClassLevels[className] ?? 0;
            if (newLevel === oldLevel) continue;

            const nameOriginPatternDeck = className + " Base";
            const deckCompendium = compendium.find(pack => pack.name === nameOriginPatternDeck);
            if (!deckCompendium) continue;
            const classeCards = [...deckCompendium.cards];

            if (newLevel < oldLevel) {
                // Classe rétrogradée : cartes perdues entre le nouveau niveau (exclu) et l'ancien (inclus).
                // Classe disparue : ses cartes de départ partent aussi, d'où la borne sous le premier niveau.
                const lowerBound = className in newClassLevels ? newLevel : STARTING_CARD_LEVEL - 1;
                cardsToRemove = cardsToRemove.concat(
                    classeCards.filter(c => c.system.fq.level > lowerBound && c.system.fq.level <= oldLevel)
                );
            }
        }

        // Delta des cartes perdues neutres : même mécanique que les classes,
        // appliquée au niveau global (sommes des snapshots de niveaux avant/après).
        const oldGlobalLevel = Object.values(oldClassLevels).reduce((sum, level) => sum + level, 0);
        if (newGlobalLevel < oldGlobalLevel) {
            cardsToRemove = cardsToRemove.concat(
                neutralCards.filter(c => c.system.fq.level > newGlobalLevel && c.system.fq.level <= oldGlobalLevel)
            );
        }

        // Create deck if not exist
        let deck = TradingCards.getFirstDeck(actor.id, DECK_TYPE, false);
        if (!deck) {
            // Cartes de départ et plancher ne sont calculés QUE sur ce chemin :
            // un deck déjà né n'y repasse jamais.
            // Les cartes acquises AVANT la naissance du deck en sont des cartes
            // de départ, quel que soit leur niveau : un personnage qui tient ses
            // cartes d'un booster plutôt que d'un deck patron ne naît pas les
            // mains vides.
            const startingCards = TradingCards.buildStartingCards(
                [...(originDeck.cards ?? []), ...neutralCards], acquired);
            let deckName = game.i18n.localize("FQCARDENGINE.DeckPrefixName") + actor.name;
            deck = await Cards.create({
                ...originDeck,
                name: deckName,
                type: "deck",
                cards: [],
                system: {...originDeck?.system, fq: {type: "DECK", owner: actor.id, minSize: startingCards.length}},
                ownership
            });
            // Unique peuplement automatique du deck, et unique calcul de son
            // plancher : les cartes de départ de la classe principale et du deck
            // neutre, posées une seule fois à la création. Tout le reste de la
            // construction appartient ensuite au joueur.
            if (startingCards.length) {
                await TradingCards.createCardsForDeck(deck, startingCards);
            }
        }

        // Retire du deck uniquement les cartes concernées par la baisse de niveau
        if (cardsToRemove.length) {
            // Une carte acquise reste au personnage quoi qu'il arrive à ses
            // niveaux : elle ne tient pas à eux.
            const acquiredNames = new Set(acquired.map(card => card.name));
            const removeNames = new Set(cardsToRemove.map(rc => rc.name).filter(name => !acquiredNames.has(name)));
            const removeInDeck = deck.cards.filter(c => removeNames.has(c.name));
            await TradingCards.deleteCardsForDeck(deck, removeInDeck);
        }
    }

    /**
     * Le niveau de chaque classe FQ d'un personnage, par nom de classe — la
     * forme que garde le grimoire (`system.fq.classLevels`) et que lit
     * {@link TradingCards.unlockedCards}. Un niveau absent ou non numérique
     * vaut zéro.
     *
     * @param {object[]} classes - Les objets de classe FQ du personnage.
     *
     * @returns {Record<string, number>} Le niveau par nom de classe.
     */
    static classLevels(classes) {
        return Object.fromEntries(classes.map(classItem => [classItem.name, Number(classItem.system?.levels) || 0]));
    }

    /**
     * Les cartes que débloquent des niveaux de classe : celles du deck patron de
     * chaque classe (`"<Classe> Base"`) jusqu'au niveau de la classe, puis celles
     * du deck neutre (cf. {@link NEUTRAL_PATTERN_DECK_NAME}) jusqu'au niveau
     * global, somme des niveaux de classe. Un deck patron absent du compendium
     * ne débloque rien.
     *
     * C'est le contenu du grimoire : la reconstruction l'y écrit, et l'étape
     * « Cartes » de la montée de niveau le lit aux niveaux visés, avant qu'ils
     * ne soient acquis.
     *
     * @param {object[]} patterns    - Les decks patrons du compendium.
     * @param {Record<string, number>} classLevels - Le niveau par nom de classe
     *                                 (cf. {@link TradingCards.classLevels}).
     *
     * @returns {object[]} Les cartes débloquées, classe par classe, puis les neutres.
     */
    static unlockedCards(patterns, classLevels) {
        const upTo = (pattern, level) => [...(pattern?.cards ?? [])].filter(card => card.system.fq.level <= level);
        const unlocked = Object.entries(classLevels).flatMap(([className, level]) =>
            upTo(patterns.find(pattern => pattern.name === className + " Base"), level));
        const globalLevel = Object.values(classLevels).reduce((sum, level) => sum + level, 0);
        return unlocked.concat(upTo(patterns.find(pattern => pattern.name === NEUTRAL_PATTERN_DECK_NAME), globalLevel));
    }

    /**
     * Le niveau global d'un personnage : la somme des niveaux de ses classes FQ,
     * celui auquel se débloquent les cartes neutres.
     *
     * @param {object} [actor] - Le personnage.
     *
     * @returns {number} Le niveau global, zéro sans classe FQ.
     */
    static globalLevel(actor) {
        return Object.values(TradingCards.classLevels(Constants.actorFQClasses(actor)))
            .reduce((sum, level) => sum + level, 0);
    }

    /**
     * Les références des cartes qu'un personnage a acquises hors de ses niveaux
     * de classe, dans l'ordre où il les a reçues.
     *
     * @param {string} actorId - L'id du personnage.
     *
     * @returns {string[]} Les références `compendium.deck.carte`, vide sans acquisition.
     */
    static acquiredReferences(actorId) {
        return readAcquired(actorOf(actorId)).map(entry => entry.reference);
    }

    /**
     * Les cartes de classe que les compendiums proposent : celles des decks
     * patrons de classe (`"<Classe> Base"`) de tous les modules, sans le deck
     * neutre — que tout personnage débloque déjà par son niveau global — ni les
     * decks de cartes fabriquées en combat. Une carte portée par deux decks n'y
     * figure qu'une fois, celle du premier deck lu (cf. `PackUtils.packsNamed`).
     *
     * Pour un personnage donné, les cartes qu'il a déjà — dans son grimoire ou
     * parmi ses acquisitions — sont écartées : c'est le vivier de ce qu'il peut
     * encore acquérir. Lecture seule ; c'est l'appelant qui tire dedans.
     *
     * @param {string} [actorId] - L'id du personnage ; sans lui, tout le vivier.
     *
     * @returns {Promise<Array<{reference: string, name: string, level: number, classId: string}>>}
     *          Une entrée par carte, dans l'ordre des decks.
     */
    static async classCardPool(actorId) {
        const known = new Set([...(findStack(actorId, SPELLBOOK_TYPE)?.cards ?? [])].map(card => card.name));
        const acquired = new Set(TradingCards.acquiredReferences(actorId));
        const pool = [];
        for (const deck of await PackUtils.documentsFrom(PATTERN_PACK_NAME)) {
            if (!deck.name?.endsWith(CLASS_PATTERN_SUFFIX) || deck.name === NEUTRAL_PATTERN_DECK_NAME) {
                continue;
            }
            for (const card of deck.cards ?? []) {
                const reference = cardReference(card);
                if (!reference || known.has(card.name) || acquired.has(reference)) {
                    continue;
                }
                known.add(card.name);
                pool.push({
                    reference,
                    name: card.name,
                    level: Number(card.system?.fq?.level) || 0,
                    classId: card.system?.fq?.class ?? ""
                });
            }
        }
        return pool;
    }

    /**
     * Donne des cartes de compendium à un personnage, POUR DE BON : elles sont
     * retenues sur sa fiche (cf. `acquired-cards.js`), entrent dans son
     * grimoire s'il en a un, et y reviennent à chaque reconstruction. Le deck de
     * combat n'est pas touché — sa composition appartient au joueur —, sauf à sa
     * naissance, où les cartes déjà acquises comptent parmi ses cartes de départ.
     *
     * Une carte déjà acquise, ou une référence qui ne se résout pas, est ignorée.
     * Mené par un propriétaire du personnage : la fiche et le grimoire portent
     * les mêmes droits.
     *
     * @param {string}   actorId    - L'id du personnage.
     * @param {string[]} references - Les références `compendium.deck.carte` à donner.
     *
     * @returns {Promise<string[]>} Les références réellement acquises, en forme canonique.
     */
    static async grantCards(actorId, references) {
        const actor = actorOf(actorId);
        if (!actor) {
            return [];
        }
        const cards = (await resolveAcquired((references ?? []).map(reference => ({reference, at: 0}))))
            .map(({card}) => card);
        const byReference = new Map(cards.map(card => [cardReference(card), card]));
        byReference.delete(null);
        const {entries, added} = addAcquired(readAcquired(actor), [...byReference.keys()],
            TradingCards.globalLevel(actor));
        if (!added.length) {
            return [];
        }
        await actor.setFlag(globalThis.FqCardEngineModule?.moduleName ?? "fq-card-engine", ACQUIRED_FLAG, entries);

        const spellBook = findStack(actorId, SPELLBOOK_TYPE);
        if (spellBook) {
            const present = new Set([...spellBook.cards].map(card => card.name));
            const missing = added.map(reference => byReference.get(reference))
                .filter(card => !present.has(card.name));
            if (missing.length) {
                await TradingCards.createCardsForDeck(spellBook, missing);
            }
        }
        return added;
    }

    /**
     * Cartes de départ d'un deck de combat : tous les exemplaires
     * (`maxSameCard`, 1 à défaut) de chaque carte de niveau
     * {@link STARTING_CARD_LEVEL} des patrons fournis — celui de la classe FQ
     * principale, puis le deck neutre. Le tableau renvoyé porte une entrée PAR
     * EXEMPLAIRE : c'est exactement ce qui est créé dans le deck, et sa
     * longueur est le plancher du deck. Des patrons sans carte de premier
     * niveau donnent un tableau vide, donc aucun plancher.
     *
     * Les cartes ACQUISES avant la naissance du deck (cf. `acquired-cards.js`)
     * en sont des cartes de départ QUEL QUE SOIT LEUR NIVEAU : le personnage
     * les a choisies pour jouer avec. Un booster tiré à tous les niveaux — celui
     * de l'Arpenteur — donnerait sinon un deck vide à un personnage qui vient
     * de garder cinq cartes. Une carte acquise que les patrons portent déjà ne
     * compte qu'une fois.
     *
     * @param {Card[]|object[]} patternCards   - Les cartes des decks patrons de départ.
     * @param {Card[]|object[]} [acquiredCards] - Les cartes que le personnage a déjà acquises.
     *
     * @returns {object[]} Les cartes de départ, un élément par exemplaire.
     */
    static buildStartingCards(patternCards, acquiredCards = []) {
        const acquired = (acquiredCards ?? []).filter(Boolean);
        const kept = new Set(acquired.map(card => card.name));
        const startingCards = [];
        for (const card of mergeByName((patternCards ?? []).filter(Boolean), acquired)) {
            if (!kept.has(card.name) && Number(card.system?.fq?.level) !== STARTING_CARD_LEVEL) continue;
            const rawMax = card.system?.fq?.maxSameCard;
            const max = Number.isFinite(rawMax) ? rawMax : 1;
            for (let i = 0; i < max; i++) {
                startingCards.push(card);
            }
        }
        return startingCards;
    }

    /**
     * Supprime le Deck principal et le Spellbook d'un acteur.
     * Le Deck n'est supprimé que si l'acteur est monoclasse de niveau 5 ou moins
     * (cas où il peut être reconstruit automatiquement).
     *
     * @param {string} actorId - L'id Foundry de l'acteur cible.
     *
     * @returns {Promise<void>}
     *
     * @example
     * await Deck.deleteDeckForActor(actor.id);
     */
    static async deleteDeckForActor(actorId) {
        const actor = actorOf(actorId);
        if (!actor?.name) {
            if (!game.user?.isGM) ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoOwnedCharacter"));
            return;
        }
        const allFQClasses = Constants.actorFQClasses(actor);
        let mainClass = allFQClasses.find(c => c.system.isOriginalClass);
        if (!mainClass) {
            if (!game.user?.isGM) ui.notifications.warn(game.i18n.localize("FQCARDENGINE.NoMainClass"));
            return;
        }

        let deck = TradingCards.getFirstDeck(actor.id, DECK_TYPE, false);
        // On ne détruit le deck que si on sait le reconstruire (niveau1 à 5, monoclasse)
        if (deck && mainClass?.system?.levels <= 5 && allFQClasses.length === 1) {
            await Cards.deleteDocuments([deck.id]);
        }
        let spellBook = TradingCards.getFirstDeck(actor.id, SPELLBOOK_TYPE, false);
        if (spellBook) {
            await Cards.deleteDocuments([spellBook.id]);
        }
    }

    /**
     * Crée les cartes dans un deck via `createEmbeddedDocuments`.
     * Pour un deck de type SPELLBOOK, filtre les doublons déjà présents.
     *
     * @param {Cards}    deck     - Le deck Foundry dans lequel créer les cartes.
     * @param {object[]} cards    - Les cartes à insérer.
     *
     * @returns {Promise<Cards>}
     *
     * @example
     * await Deck.createCardsForDeck(deck, originDeck.cards);
     */
    static async createCardsForDeck(deck, cards) {
        return await deck.createEmbeddedDocuments("Card", [...cards], {keepId: false});
    }

    /**
     * Supprime les cartes d'un deck via `deleteEmbeddedDocuments`. Chemin
     * interne au moteur : il lève le plancher du deck (option
     * `fqAllowBelowMin`, lue par le hook `preDeleteCard`), les appelants
     * d'interface filtrant eux-mêmes ce que le joueur a le droit de retirer.
     *
     * @param {Cards}    deck     - Le deck Foundry dont on retire les cartes.
     * @param {object[]} cards    - Les cartes à supprimer.
     *
     * @returns {Promise<Cards>}
     */
    static async deleteCardsForDeck(deck, cards) {
        return await deck.deleteEmbeddedDocuments("Card", cards.map(c => c.id), {fqAllowBelowMin: true});
    }

    /**
     * Garde du plancher du deck de combat : refuse (et avertit) toute
     * suppression qui ferait passer le deck sous son nombre minimal de cartes
     * (`system.fq.minSize`) sans passer par un chemin interne du moteur
     * (option `fqAllowBelowMin`). Couvre la feuille du deck, y compris le
     * bouton natif du MJ. La garde raisonne sur la taille AVANT suppression :
     * un deck strictement au-dessus du plancher laisse passer la suppression,
     * ce hook ne voyant jamais qu'une carte à la fois — les retraits groupés
     * du grimoire sont, eux, décidés en amont sur le lot entier
     * (cf. `computeRemoveAction`).
     *
     * @param {Card}   card      - La carte en cours de suppression.
     * @param {object} [options] - Les options de suppression Foundry.
     *
     * @returns {boolean} False pour bloquer la suppression, true sinon.
     */
    static canDeleteDeckCard(card, options) {
        if (options?.fqAllowBelowMin) return true;
        const parent = card?.parent;
        if (parent?.system?.fq?.type !== DECK_TYPE) return true;
        const min = TradingCards.deckMinSize(parent);
        if (TradingCards.countDeckCards(parent) > min) return true;
        ui.notifications.warn(game.i18n.format("FQCARDENGINE.WarningDeckMinSize", {min}));
        return false;
    }

    /**
     * Nombre de cartes que porte un jeu, exemplaires piochés compris — même
     * discipline de comptage que le badge du grimoire (BOOK-07). `Cards#cards`
     * est une `Collection` Foundry (donc `size`) ; le repli sur `length` couvre
     * les collections simulées sous forme de tableau.
     *
     * @param {Cards} [stack] - Le jeu inspecté.
     *
     * @returns {number} Le nombre de cartes (0 sans jeu).
     */
    static countDeckCards(stack) {
        return stack?.cards?.size ?? stack?.cards?.length ?? 0;
    }

    /**
     * Plancher d'un deck de combat : le nombre de cartes sous lequel il ne peut
     * pas descendre, figé une fois pour toutes dans `system.fq.minSize` à sa
     * création, sur le total des exemplaires de départ de la classe FQ
     * principale et du deck neutre (cf. {@link TradingCards.buildStartingCards}).
     * Jamais recalculé après coup : la valeur lue est celle du document, pour que la grille du
     * grimoire, l'indicateur de taille et le garde de suppression parlent
     * toujours du même nombre, sans lecture de compendium sur un chemin
     * synchrone.
     *
     * Une valeur absente, nulle ou non numérique vaut zéro — un deck sans
     * plancher, où tout se retire (decks d'avant la règle).
     *
     * @param {Cards} [deck] - Le deck inspecté (absent = pas de plancher).
     *
     * @returns {number} Le nombre minimal de cartes du deck.
     */
    static deckMinSize(deck) {
        const raw = Number(deck?.system?.fq?.minSize);
        return Number.isFinite(raw) && raw > 0 ? raw : 0;
    }

    /**
     * La composition du deck de combat d'un personnage : ses cartes regroupées
     * par nom, avec le nombre d'exemplaires et le nom de chacun de leurs choix.
     *
     * Le deck porte TOUTES ses cartes, piochées ou non (une carte en main y
     * reste, marquée tirée) : la lecture vaut donc à n'importe quel moment du
     * combat. Les cartes générées en cours de combat (invoquées, dupliquées,
     * gravées…) n'en font pas partie — elles ne sont pas un choix de
     * construction du deck.
     *
     * Lecture seule, sans avertissement : un personnage sans deck a une
     * composition vide. C'est l'entrée des modules qui mesurent ce que devient
     * une carte selon qu'elle est dans un deck ou non (FQ Arcades).
     *
     * @param {string} actorId - L'id du personnage.
     *
     * @returns {Array<{name: string, count: number, choices: Array<?string>}>}
     *          Une entrée par carte distincte ; `choices` nomme ses choix (clé
     *          i18n, ou null pour un choix sans nom).
     */
    static deckComposition(actorId) {
        const composition = new Map();
        for (const card of findStack(actorId, DECK_TYPE)?.cards ?? []) {
            if (!card?.name || isGeneratedCard(card)) {
                continue;
            }
            const entry = composition.get(card.name) ?? {
                name: card.name,
                count: 0,
                choices: Array.from(card.system?.fq?.choices ?? [], choice => choice?.name || null)
            };
            entry.count += 1;
            composition.set(card.name, entry);
        }
        return [...composition.values()];
    }

    /**
     * Retourne le premier jeu correspondant au type FQ et appartenant à l'ACTEUR.
     * Affiche un warning si aucun jeu n'est trouvé (sauf si `warning` est false).
     *
     * @param {string}  actorId  - L'id de l'acteur propriétaire.
     * @param {string}  typeFq   - Le type FQ du jeu (DECK, HAND, PILE, SPELLBOOK).
     * @param {boolean} [warning=true] - Si true, affiche un warning quand le jeu est absent.
     *
     * @returns {Cards|undefined} Le premier jeu trouvé, ou undefined.
     *
     * @example
     * const hand = Deck.getFirstDeck(actor.id, HAND_TYPE);
     */
    static getFirstDeck(actorId, typeFq, warning = true) {
        const deck = findStack(actorId, typeFq);
        if (!deck && warning) {
            const warningKey = {
                [HAND_TYPE]: "FQCARDENGINE.WarningHandMissingForPlayer",
                [DECK_TYPE]: "FQCARDENGINE.WarningDeckMissingForPlayer",
                [PILE_TYPE]: "FQCARDENGINE.WarningPileMissingForPlayer",
                [SPELLBOOK_TYPE]: "FQCARDENGINE.WarningSpellBookMissingForPlayer"
            }[typeFq];
            if (warningKey) {
                ui.notifications.warn(warningKey, {localize: true});
            }
        }
        return deck;
    }



    /**
     * Nombre de cartes encore piochables dans un deck : ses cartes moins celles
     * déjà tirées. Définition unique de « ce que la pioche peut encore fournir »,
     * partagée par le garde de lançabilité d'une carte qui fait piocher et par le
     * prédicat de condition `deckHasCards`.
     *
     * @param {Cards} [deck] - Le deck inspecté.
     *
     * @returns {number} Le nombre de cartes disponibles (0 sans deck).
     */
    static countAvailableCards(deck) {
        return (deck?.cards?.size ?? 0) - (deck?.drawnCards?.length ?? 0);
    }

    /**
     * Liste, pile par pile, les cartes qu'un rappel ramènerait dans le deck :
     * les cartes du deck qui y sont défaussées, et les cartes GÉNÉRÉES présentes
     * dans la pile du même propriétaire (elles n'ont pas d'originale dans le
     * deck, et leur origine éventuelle n'est jamais un deck). Source unique de
     * sélection du rappel (cf. {@link TradingCards.recallCardsFromPiles}) et de
     * son décompte (cf. {@link TradingCards.countRecallableCards}).
     *
     * @param {Cards} deck - Le deck FQ concerné.
     *
     * @returns {{pile: Cards, pileCards: Card[], generated: Card[]}[]} Les piles porteuses et leurs cartes rappelables.
     */
    static getRecallableCardsByPile(deck) {
        return game.cards.filter(c => c.system.fq.type === PILE_TYPE)
            .map(pile => ({
                pile,
                pileCards: pile.cards.filter(c => c.origin?.id === deck.id),
                generated: pile.system.fq.owner === deck.system.fq.owner
                    ? pile.cards.filter(c => isGeneratedCard(c) && c.origin?.type !== "deck")
                    : []
            }))
            .filter(entry => entry.pileCards.length || entry.generated.length);
    }

    /**
     * Compte les cartes qu'un rappel ramènerait dans le deck, sans rien déplacer.
     * Sert aux gardes de lançabilité : une pioche est possible tant que le deck
     * ET sa défausse réunis contiennent assez de cartes.
     *
     * @param {Cards} deck - Le deck FQ concerné.
     *
     * @returns {number} Le nombre de cartes rappelables.
     */
    static countRecallableCards(deck) {
        return TradingCards.getRecallableCardsByPile(deck)
            .reduce((total, {pileCards, generated}) => total + pileCards.length + generated.length, 0);
    }

    /**
     * Ramène dans le deck toutes ses cartes actuellement défaussées, en balayant
     * TOUTES les piles FQ : le dialogue de jeu permet de défausser dans une autre
     * pile que la sienne (cas du MJ qui a permission sur toutes les piles), les
     * cartes d'un deck peuvent donc être dispersées. Même mécanique que
     * `Cards#recall` d'une pile : l'originale du deck est remarquée non piochée,
     * la copie défaussée est supprimée. Les cartes GÉNÉRÉES (flag `generated`,
     * sans deck d'origine) défaussées dans la pile du même joueur sont quant à
     * elles DÉPLACÉES dans le deck — elles redeviennent piochables le temps du
     * combat, avant leur destruction au nettoyage (`deleteGeneratedDeckCards`).
     *
     * @param {Cards} deck - Le deck FQ dont on récupère les cartes défaussées.
     *
     * @returns {Promise<number>} Le nombre de cartes ramenées dans le deck.
     */
    static async recallCardsFromPiles(deck) {
        let recalled = 0;
        for (const {pile, pileCards, generated} of TradingCards.getRecallableCardsByPile(deck)) {
            const toUpdate = pileCards.filter(c => deck.cards.get(c.id))
                .map(c => ({_id: c.id, drawn: false}));
            if (toUpdate.length) {
                await deck.updateEmbeddedDocuments("Card", toUpdate);
            }
            if (generated.length) {
                const data = generated.map(c => {
                    const d = c.toObject();
                    delete d._id;
                    d.drawn = false;
                    d.origin = null;
                    return d;
                });
                await deck.createEmbeddedDocuments("Card", data, {keepId: false});
            }
            await pile.deleteEmbeddedDocuments("Card", pileCards.concat(generated).map(c => c.id));
            recalled += pileCards.length + generated.length;
        }
        return recalled;
    }

    /**
     * Pioche des cartes depuis un deck vers une main. La pioche est attendue :
     * l'appelant (y compris via socket) n'est libéré qu'une fois les cartes
     * effectivement transférées, ce qui permet d'enchaîner sans course une
     * seconde pioche après recyclage de la défausse.
     *
     * Un score nul ou négatif ne pioche RIEN. Le garde est indispensable : en mode
     * de tirage aléatoire, `Cards#draw` de Foundry découpe le vivier mélangé avec
     * `slice(-number)`, et `slice(-0)` vaut `slice(0)` — un score de 0 ferait donc
     * passer TOUT le deck dans la main (personnage dont la main de départ ou le
     * score de pioche vaut 0).
     *
     * @param {string} handId    - L'id du jeu de type « hand » qui reçoit les cartes.
     * @param {string} deckId    - L'id du deck source.
     * @param {number} drawScore - Le nombre de cartes à piocher.
     *
     * @returns {Promise<void>}
     */
    static async drawCard(handId, deckId, drawScore) {
        const score = Number(drawScore);
        if (!(score > 0)) {
            return;
        }
        const hand = game.cards.get(handId);
        const deck = game.cards.get(deckId);
        await hand.draw(deck, score, {
            chatNotification: false, how: 2
        });
    }

    /**
     * Pioche des cartes désignées par leurs ids depuis un deck vers une main, en
     * un seul transfert. Contrairement à `drawCard` (tirage aléatoire), les
     * cartes sont choisies par l'appelant — utilisé pour regrouper en une seule
     * pioche (donc une seule animation de révélation) les cartes restantes du
     * deck et celles issues du recyclage de la défausse.
     *
     * @param {string}   handId  - L'id du jeu de type « hand » qui reçoit les cartes.
     * @param {string}   deckId  - L'id du deck source.
     * @param {string[]} cardIds - Les ids des cartes du deck à piocher.
     *
     * @returns {Promise<void>}
     */
    static async passCards(handId, deckId, cardIds) {
        const hand = game.cards.get(handId);
        const deck = game.cards.get(deckId);
        await deck.pass(hand, cardIds, {chatNotification: false});
    }

    /**
     * Tire au hasard jusqu'à `count` ids parmi les cartes fournies
     * (mélange de Fisher-Yates partiel, sans doublon).
     *
     * @param {object[]} cards - Les cartes candidates.
     * @param {number}   count - Le nombre d'ids souhaité.
     *
     * @returns {string[]} Les ids tirés (moins si le vivier est plus petit).
     */
    static sampleCardIds(cards, count) {
        return sampleItems(cards.map(c => c.id), count);
    }
}
