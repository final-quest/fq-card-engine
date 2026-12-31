import Constants from "../../constants.js";
import CardGenerated from "../../engine/shared/card-generated.js";
import TradingCards, {DECK_TYPE, PILE_TYPE, SPELLBOOK_TYPE} from "../../trading/trading-cards.js";
import {cardReference} from "../../trading/acquired-cards.js";
import {actorOf} from "../../trading/card-stacks.js";
import DisplayCard from "../card-svg/display-card.js";
import CardDestruction from "./card-destruction.js";
import UiSound from "../ui-sound.js";
import ObjectUtils from "../../../core/utils/object.utils.js";
import {createInfo, createWarning} from "../../../core/utils/chat.utils.js";
import {sampleItems} from "../../../core/utils/random.utils.js";

/** Les destinations acceptées par {@link CardSelection.chooseCards}. */
const SELECTION_DESTINATIONS = ["discard", "deck"];

// Classe posée sur le voile pendant que les cartes choisies se consument
// (cf. styles/card-engine/card-selection.css) : il ne répond plus, ses boutons
// et les cartes non retenues s'effacent.
const CONSUMING_CLASS = "fq-card-selection-consuming";

// L'écart entre deux cartes qui se consument, en millisecondes — et le retard
// total que le lot ne dépasse jamais, quel que soit le nombre de cartes : un
// coût de six cartes ne fait pas attendre plus qu'un coût de cinq.
const CONSUME_STAGGER_MS = 90;
const CONSUME_STAGGER_TOTAL_MS = 360;

/**
 * Sélection de cartes proposées : à partir d'une liste de références de
 * compendium, présente les cartes dans un voile plein écran (même pattern
 * visuel que la révélation de pioche) où le joueur en sélectionne un nombre
 * exact, puis les ajoute à sa défausse (copies générées, nettoyées en combat)
 * ou à son deck + spellbook (acquisition permanente). Point d'entrée macro :
 * `FqCardEngineModule.chooseCards`.
 */
export default class CardSelection {

    /**
     * Résout une liste de références `compendium.deck.carte` vers les cartes de
     * compendium correspondantes. Les références irrésolubles sont rapportées
     * dans `missing` sans bloquer les autres.
     *
     * @param {string[]} references - Les références à résoudre.
     *
     * @returns {Promise<{cards: Card[], missing: string[]}>} Les cartes résolues et les références manquantes.
     */
    static async resolveCardPool(references) {
        // Résolution en lot : une seule lecture par compendium pour tout le
        // vivier, l'ordre des résultats restant celui des références.
        const resolved = await CardGenerated.resolveCompendiumCards(references);
        const cards = [];
        const missing = [];
        resolved.forEach((card, i) => {
            if (card) {
                cards.push(card);
            } else {
                missing.push((references ?? [])[i]);
            }
        });
        return {cards, missing};
    }

    /**
     * Résout une source `compendium` ou `compendium.deck` vers ses decks : le
     * pack est résolu par id complet (`scope.nom`) ou par nom seul, le segment
     * restant éventuel désigne un deck précis (sinon tous les decks du pack).
     *
     * @param {string} from - La source (`compendium` ou `compendium.deck`).
     *
     * @returns {Promise<{pack: object, decks: object[]}|null>} Le pack et ses decks retenus, ou null si irrésoluble.
     */
    static async resolveCardSource(from) {
        const parts = (from ?? "").split(".").map(part => part.trim()).filter(Boolean);
        if (!parts.length) {
            return null;
        }
        const byFullId = parts.length > 1 ? game.packs.get(parts.slice(0, 2).join(".")) : null;
        const pack = byFullId ?? game.packs.find(p => p.metadata?.name === parts[0]);
        if (!pack) {
            return null;
        }
        const deckName = parts.slice(byFullId ? 2 : 1).join(".");
        const documents = await pack.getDocuments();
        const decks = deckName ? documents.filter(doc => doc.name === deckName) : documents;
        return decks.length ? {pack, decks} : null;
    }

    /**
     * Tire au hasard des références de cartes d'un compendium, filtrées par
     * niveau : les candidates sont les cartes des decks résolus par `from` dont
     * le niveau (`system.fq.level`) appartient à `levels` (liste vide ou absente
     * = tous les niveaux), moins celles déjà présentes (par nom) dans le deck
     * `exclude` éventuel, dédupliquées par référence ; `count` références
     * distinctes sont tirées (mélange de Fisher-Yates partiel — moins si le
     * vivier est plus petit). Les références renvoyées se donnent telles quelles
     * à {@link CardSelection.chooseCards}.
     *
     * @param {object}       options            - Les options de tirage.
     * @param {string}       options.from       - La source (`compendium` ou `compendium.deck`).
     * @param {number[]}     [options.levels]   - Les niveaux de carte acceptés (vide = tous).
     * @param {number}       [options.count=1]  - Le nombre de références à tirer (0 = toutes, mélangées).
     * @param {Cards|string} [options.exclude]  - Un deck (document ou id `game.cards`) dont les
     *                                          cartes sont écartées des candidates (par nom).
     *
     * @returns {Promise<string[]>} Les références `compendium.deck.carte` tirées.
     *
     * @example
     * const refs = await FqCardEngineModule.pickRandomCardRefs({
     *     from: "fq-card-engine.decks-pattern-fq8.Elementalist Base",
     *     levels: [1, 2],
     *     count: 3,
     *     exclude: playerDeck
     * });
     */
    static async pickRandomCardRefs({from, levels = [], count = 1, exclude} = {}) {
        if (!Number.isInteger(count) || count < 0) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningMsgRandomCardsInvalidArgs"));
            return [];
        }
        const source = await CardSelection.resolveCardSource(from);
        if (!source) {
            ui.notifications.warn(game.i18n.format("FQCARDENGINE.WarningMsgRandomCardsSourceNotFound", {name: from ?? ""}));
            return [];
        }
        let excludedNames = new Set();
        if (exclude) {
            const excludeDeck = typeof exclude === "string" ? game.cards.get(exclude) : exclude;
            if (!excludeDeck?.cards) {
                // L'appelant veut éviter des doublons : mieux vaut ne rien tirer
                // que de tirer sans l'exclusion demandée.
                ui.notifications.warn(game.i18n.format("FQCARDENGINE.WarningMsgRandomCardsExcludeNotFound",
                    {name: typeof exclude === "string" ? exclude : ""}));
                return [];
            }
            excludedNames = new Set([...excludeDeck.cards].map(card => card.name));
        }
        const wantedLevels = (levels ?? []).map(Number);
        const pool = [];
        const seen = new Set();
        for (const deck of source.decks) {
            for (const card of deck.cards ?? []) {
                if (wantedLevels.length && !wantedLevels.includes(Number(card.system?.fq?.level))) {
                    continue;
                }
                if (excludedNames.has(card.name)) {
                    continue;
                }
                const reference = `${source.pack.collection}.${deck.name}.${card.name}`;
                if (!seen.has(reference)) {
                    seen.add(reference);
                    pool.push(reference);
                }
            }
        }
        return CardSelection.sampleDistinct(pool, count);
    }

    /**
     * Tire au hasard `count` éléments distincts (mélange de Fisher-Yates
     * partiel) ; `count` nul ou supérieur au vivier renvoie tout le vivier
     * mélangé.
     *
     * @param {*[]}    items - Le vivier.
     * @param {number} count - Le nombre d'éléments souhaité (0 = tous).
     *
     * @returns {*[]} Les éléments tirés.
     */
    static sampleDistinct(items, count) {
        return sampleItems(items, count > 0 ? count : items.length);
    }

    /**
     * Analyse une liste de niveaux saisie sur la carte (`"1,2,3"`) en nombres,
     * en ignorant les segments vides ou non numériques.
     *
     * @param {string} spec - La liste de niveaux séparés par des virgules.
     *
     * @returns {number[]} Les niveaux retenus (vide = tous les niveaux).
     */
    static parseLevels(spec) {
        return (spec ?? "").split(",")
            .map(part => part.trim())
            .filter(Boolean)
            .map(Number)
            .filter(level => !Number.isNaN(level));
    }

    /**
     * Résout les piles de destination d'une sélection pour un ACTEUR :
     * `discard` → sa défausse (PILE) ; `deck` → son deck ET son spellbook.
     * `getFirstDeck` publie l'avertissement localisé si une pile manque.
     *
     * @param {string} destination - `discard` ou `deck`.
     * @param {string} actorId     - L'id de l'acteur cible.
     *
     * @returns {Cards[]|null} Les piles de destination, ou null si l'une manque.
     */
    static resolveDestinationStacks(destination, actorId) {
        if (destination === "discard") {
            const pile = TradingCards.getFirstDeck(actorId, PILE_TYPE);
            return pile ? [pile] : null;
        }
        const deck = TradingCards.getFirstDeck(actorId, DECK_TYPE);
        const spellBook = TradingCards.getFirstDeck(actorId, SPELLBOOK_TYPE);
        return (deck && spellBook) ? [deck, spellBook] : null;
    }

    /**
     * Applique la sélection validée : `discard` → copies « générées » (sans deck
     * d'origine, donc supprimées par le nettoyage de combat des cartes
     * orphelines) créées dans la défausse ; `deck` → copie de chaque carte dans
     * le deck ET le spellbook (la carte appartient alors aux deux ; le spellbook
     * étant reconstruit au changement de niveau, l'ajout n'y survit pas — limite
     * assumée tant que la montée de niveau n'est pas outillée).
     *
     * @param {Card[]}  chosen      - Les cartes de compendium choisies.
     * @param {string}  destination - `discard` ou `deck`.
     * @param {Cards[]} stacks      - Les piles résolues par {@link CardSelection.resolveDestinationStacks}.
     *
     * @returns {Promise<Card[]>} Les cartes créées dans la première pile de destination.
     */
    static async applySelection(chosen, destination, stacks) {
        if (destination === "discard") {
            const data = chosen.map(card => CardGenerated.buildGeneratedCardData(card));
            return await stacks[0].createEmbeddedDocuments("Card", data);
        }
        const [deck, spellBook] = stacks;
        const created = await TradingCards.createCardsForDeck(deck, chosen);
        await TradingCards.createCardsForDeck(spellBook, chosen);
        return created;
    }

    /**
     * Construit les données de rendu `card.hbs` d'une carte de compendium hors
     * de toute pile (pendant de `HandBoard.buildCardRenderData`, sans les états
     * propres à la main : pas de pile porteuse, pas d'états joué/généré).
     *
     * @param {Card} c - La carte de compendium à rendre.
     *
     * @returns {object} Les données consommables par le template `card.hbs`.
     */
    static buildCardRenderData(c) {
        return {
            ...DisplayCard.buildBaseCardRenderData(c, c.face ?? 0),
            cardsid: "",
            back: false,
        };
    }

    /**
     * Ouvre le voile de sélection plein écran : les cartes candidates sont
     * rendues face visible sur fond noir, un clic sélectionne/désélectionne
     * (dans la limite de `count`), le compteur et le bouton « Valider » suivent
     * l'état, « Annuler » ou Échap ferment sans effet. En mode non annulable
     * (sélection déclenchée par une carte jouée, coûts déjà payés), ni bouton
     * Annuler ni Échap : le joueur doit valider une sélection.
     *
     * Avec `consume`, les cartes choisies sont PERDUES par le joueur (coût en
     * défausse) : à la validation elles se consument sous ses yeux, dans le
     * voile, et la sélection n'est rendue qu'une fois l'animation terminée —
     * l'appelant écrit ensuite la défausse (cf. {@link CardSelection.consumeChosen}).
     *
     * @param {Card[]}  cards                       - Les cartes candidates.
     * @param {number}  count                       - Le nombre exact de cartes à sélectionner.
     * @param {object}  [options]                   - Options du voile.
     * @param {boolean} [options.cancellable=true]  - Si false, l'annulation est impossible.
     * @param {string}  [options.title]             - Le bandeau du voile (défaut : « choisissez N cartes »).
     * @param {boolean} [options.consume=false]     - Si true, les cartes choisies se consument avant la fermeture.
     * @param {number}  [options.columns]           - Le nombre de cartes par rangée. Donné, TOUTES les cartes
     *        tiennent à l'écran, réduites s'il le faut, au lieu de défiler par rangées de cinq : c'est ce
     *        que demande un booster, qui se lit d'un regard. Celle qu'on survole grossit alors pour se lire.
     *
     * @returns {Promise<Card[]|null>} Les cartes choisies, ou null si annulé.
     */
    static async openSelectionVeil(cards, count, {cancellable = true, title, consume = false, columns} = {}) {
        const overlay = document.createElement("div");
        overlay.className = "fq-card-selection-overlay";

        const banner = document.createElement("div");
        banner.className = "fq-card-selection-banner";
        banner.textContent = title ?? game.i18n.format("FQCARDENGINE.CardSelectionTitle", {count});
        overlay.appendChild(banner);

        const stage = document.createElement("div");
        stage.className = "fq-card-selection-stage";
        overlay.appendChild(stage);

        // Taille responsive : jusqu'à 5 cartes par rangée à pleine taille, le
        // stage replie au-delà (budget hauteur réduit dès 2 rangées pour
        // limiter le défilement) ; bandeau et boutons gardent leur place.
        const fitted = Number.isInteger(columns) && columns > 0;
        const perRow = Math.min(cards.length, fitted ? columns : 5);
        const rows = Math.ceil(cards.length / perRow);
        // Rangées imposées : la hauteur se partage entre elles, espacement compris.
        const scaleByHeight = fitted
            ? (window.innerHeight * 0.64) / (rows * 130 * 1.14)
            : (window.innerHeight * (rows > 1 ? 0.38 : 0.55)) / 130;
        const scaleByWidth = (window.innerWidth * 0.9) / (perRow * 94 * 1.15);
        const floor = fitted ? 1.2 : 1.4;
        const wanted = Math.min(scaleByHeight, scaleByWidth, 4.5);
        const scale = Math.max(floor, wanted);
        stage.style.setProperty("--fq-scale", scale);
        if (fitted) {
            // La largeur d'une rangée, espacements compris, et pas une carte de
            // plus : le repli se fait où il est demandé.
            stage.style.maxWidth = `${Math.ceil(94 * scale * (perRow * 1.1 + 0.3))}px`;
            // Des cartes nombreuses sont petites. Quand l'écran les tient toutes
            // à la taille voulue — rien ne défile —, celle qu'on survole grossit
            // pour se lire, quitte à déborder du cadre. Sur un écran trop petit
            // la taille plancher l'emporte, le cadre défile, et rien ne déborde.
            if (wanted >= floor) {
                stage.classList.add("fq-card-selection-stage--fitted");
            }
        }

        const selected = new Set();

        const footer = document.createElement("div");
        footer.className = "fq-card-selection-footer";
        const counter = document.createElement("span");
        counter.className = "fq-card-selection-counter";
        const validate = document.createElement("button");
        validate.type = "button";
        validate.className = "fq-card-selection-validate";
        validate.textContent = game.i18n.localize("FQCARDENGINE.CardSelectionValidate");
        footer.append(counter, validate);
        let cancel = null;
        if (cancellable) {
            cancel = document.createElement("button");
            cancel.type = "button";
            cancel.className = "fq-card-selection-cancel";
            cancel.textContent = game.i18n.localize("FQCARDENGINE.CardSelectionCancel");
            footer.append(cancel);
        }
        overlay.appendChild(footer);

        const refreshFooter = () => {
            counter.textContent = `${selected.size} / ${count}`;
            validate.disabled = selected.size !== count;
        };
        refreshFooter();

        const elements = await Promise.all(cards.map(async (c, i) => {
            const html = await foundry.applications.handlebars.renderTemplate(
                "modules/fq-card-engine/src/templates/board/card.hbs", CardSelection.buildCardRenderData(c));
            const el = $(html)[0];
            el.classList.add("fq-card-selection-card");
            el.setAttribute("draggable", "false");
            el.style.setProperty("--fq-selection-delay", (i * 60) + "ms");
            el.addEventListener("click", () => {
                if (selected.has(i)) {
                    selected.delete(i);
                } else if (selected.size < count) {
                    selected.add(i);
                } else {
                    return;
                }
                el.classList.toggle("fq-card-selection-card--selected", selected.has(i));
                refreshFooter();
            });
            return el;
        }));
        elements.forEach(el => stage.appendChild(el));

        document.body.appendChild(overlay);
        DisplayCard.fitDescriptionSize(overlay);
        // Force un reflow avant de déclencher l'entrée (sinon la transition est ignorée).
        void overlay.offsetWidth;
        overlay.classList.add("fq-card-selection-in");

        return new Promise(resolve => {
            // La sélection est rendue UNE fois : une validation engagée (les
            // cartes se consument) ne s'annule plus et ne se valide pas deux fois.
            let settled = false;
            const close = (result) => {
                window.removeEventListener("keydown", onKeyDown);
                overlay.classList.remove("fq-card-selection-in");
                setTimeout(() => overlay.remove(), 300);
                resolve(result);
            };
            const onKeyDown = (event) => {
                if (event.key === "Escape") {
                    event.stopPropagation();
                    if (!settled) {
                        settled = true;
                        close(null);
                    }
                }
            };
            if (cancellable) {
                window.addEventListener("keydown", onKeyDown);
                cancel.addEventListener("click", () => {
                    if (!settled) {
                        settled = true;
                        close(null);
                    }
                });
            }
            validate.addEventListener("click", async () => {
                if (selected.size !== count || settled) {
                    return;
                }
                settled = true;
                const picked = [...selected].sort((a, b) => a - b);
                if (consume) {
                    window.removeEventListener("keydown", onKeyDown);
                    await CardSelection.consumeChosen(overlay,
                        picked.map(i => ({element: elements[i], card: cards[i]})));
                }
                close(picked.map(i => cards[i]));
            });
        });
    }

    /**
     * Consume, dans le voile, les cartes que le joueur vient de choisir pour
     * payer un coût en défausse : le voile se fige, les cartes non retenues
     * s'effacent, et chaque carte choisie joue l'anéantissement d'une carte
     * sacrifiée (cf. {@link CardDestruction}), l'une après l'autre à peu
     * d'intervalle. Un seul son pour le lot, celui du sacrifice.
     *
     * L'animation porte sur les COPIES du voile, jamais sur la main : celle-ci
     * peut se redessiner sans rien interrompre, et les cartes la quittent
     * derrière le voile qui se referme.
     *
     * Purement cosmétique et LOCAL au client qui paie. Une erreur de mise en
     * scène est consignée et étouffée : elle ne doit jamais retenir le paiement.
     *
     * @param {Element} overlay - Le voile de sélection.
     * @param {{element: Element, card: Card}[]} chosen - Les cartes choisies, dans l'ordre du voile.
     *
     * @returns {Promise<void>} Résolue quand toutes les cartes sont consumées.
     */
    static async consumeChosen(overlay, chosen) {
        try {
            overlay.classList.add(CONSUMING_CLASS);
            // Une volée qui tient dans le voile peut déborder de son cadre
            // (soulèvement, braise) ; une volée qui défile garde le sien.
            const stage = overlay.querySelector(".fq-card-selection-stage");
            if (stage && stage.scrollHeight <= stage.clientHeight + 1) {
                stage.classList.add("fq-card-selection-stage--free");
            }
            UiSound.play(UiSound.EVENT.SACRIFICE);
            const step = chosen.length > 1
                ? Math.min(CONSUME_STAGGER_MS, CONSUME_STAGGER_TOTAL_MS / (chosen.length - 1))
                : 0;
            await Promise.all(chosen.map(({element, card}, rank) =>
                new Promise(resolve => setTimeout(resolve, rank * step))
                    .then(() => CardDestruction.playOn(element, DisplayCard.getImgFromCard(card, null)))));
        } catch (error) {
            console.error("fq-card-engine | Animation des cartes défaussées impossible", error);
        }
    }

    /**
     * Propose une liste de cartes au joueur et ajoute sa sélection à la
     * destination demandée. Entrée macro (via `FqCardEngineModule.chooseCards`) ;
     * servira ensuite de brique aux cartes « deck builder » et au choix de
     * cartes à la montée de niveau.
     *
     * @param {object}   options               - Les options de sélection.
     * @param {string[]} options.cards         - Les références `compendium.deck.carte` proposées.
     * @param {number}   [options.count=1]     - Le nombre exact de cartes à choisir.
     * @param {string}   options.destination   - `discard` (copies générées dans la défausse,
     *                                          détruites au nettoyage de combat) ou `deck`
     *                                          (copie dans le deck ET le spellbook).
     *
     * @returns {Promise<Card[]|null>} Les cartes créées, ou null si annulé/irréalisable.
     *
     * @example
     * FqCardEngineModule.chooseCards({
     *     cards: ["fq-card-engine.decks-pattern-fq8.Elementalist Base.FQCARDTITLE.Fireball"],
     *     count: 1,
     *     destination: "discard"
     * });
     */
    static async chooseCards({cards = [], count = 1, destination} = {}) {
        if (!SELECTION_DESTINATIONS.includes(destination) || !Number.isInteger(count) || count < 1) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningMsgChooseCardsInvalidArgs"));
            return null;
        }
        const pool = await CardSelection.resolveCardPool(cards);
        if (pool.missing.length) {
            ui.notifications.warn(game.i18n.format("FQCARDENGINE.WarningMsgChooseCardsNotFound",
                {names: pool.missing.join(", ")}));
        }
        if (pool.cards.length < count) {
            ui.notifications.warn(game.i18n.format("FQCARDENGINE.WarningMsgChooseCardsPoolTooSmall",
                {available: pool.cards.length, count}));
            return null;
        }
        // Piles vérifiées AVANT d'ouvrir le voile : inutile de faire choisir le
        // joueur si la destination manque (getFirstDeck a déjà averti).
        const stacks = CardSelection.resolveDestinationStacks(destination, Constants.myId);
        if (!stacks) {
            return null;
        }
        const chosen = await CardSelection.openSelectionVeil(pool.cards, count);
        if (!chosen) {
            return null;
        }
        return CardSelection.applySelection(chosen, destination, stacks);
    }

    /**
     * Propose des cartes à un personnage DONNÉ et lui donne POUR DE BON celles
     * qu'il retient : elles entrent dans son grimoire et y restent d'une
     * reconstruction à l'autre (cf. `TradingCards.grantCards`). C'est le booster
     * d'un « deck builder » : l'appelant tire les cartes à proposer, le moteur
     * les montre et retient le choix.
     *
     * Contrairement à {@link CardSelection.chooseCards}, rien ne va au deck de
     * combat — sa composition reste au joueur — et le personnage n'a pas besoin
     * d'avoir déjà ses jeux : un personnage sans classe garde ce qu'il a choisi
     * sur sa fiche, et son grimoire naîtra avec.
     *
     * Le nombre à choisir est ramené à ce qui est réellement proposé : une
     * référence qui ne se résout plus ne bloque pas les autres.
     *
     * @param {string}   actorId                     - L'id du personnage.
     * @param {object}   options                     - Les options de l'offre.
     * @param {string[]} options.cards               - Les références `compendium.deck.carte` proposées.
     * @param {number}   [options.count=1]           - Le nombre de cartes à retenir.
     * @param {string}   [options.title]             - Le bandeau du voile.
     * @param {boolean}  [options.cancellable=true]  - Si false, le joueur doit choisir.
     * @param {number}   [options.columns]           - Le nombre de cartes par rangée (cf. `openSelectionVeil`).
     *
     * @returns {Promise<string[]|null>} Les références acquises (vide si le
     *          personnage les avait déjà), ou null si rien n'a été choisi :
     *          offre annulée, vide ou irréalisable.
     */
    static async offerForLibrary(actorId, {cards = [], count = 1, title, cancellable = true, columns} = {}) {
        if (!Number.isInteger(count) || count < 1) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningMsgChooseCardsInvalidArgs"));
            return null;
        }
        if (actorOf(actorId)?.isOwner !== true) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningNoPlayableActor"));
            return null;
        }
        const pool = await CardSelection.resolveCardPool(cards);
        if (!pool.cards.length) {
            ui.notifications.warn(game.i18n.localize("FQCARDENGINE.WarningMsgChooseCardsNoCandidates"));
            return null;
        }
        const chosen = await CardSelection.openSelectionVeil(
            pool.cards, Math.min(count, pool.cards.length), {cancellable, title, columns});
        if (!chosen) {
            return null;
        }
        return TradingCards.grantCards(actorId, chosen.map(card => cardReference(card)).filter(Boolean));
    }

    /**
     * Indique si un choix de carte porte l'encart « proposer des cartes » :
     * actif dès qu'une source (liste de références ou deck de compendium) est
     * renseignée.
     *
     * @param {object} cardContent - Le contenu (choix) de la carte.
     *
     * @returns {boolean} True si le choix déclenche une proposition de cartes.
     */
    static hasCardSelection(cardContent) {
        return Boolean(cardContent?.chooseCardsList?.trim() || cardContent?.chooseCardsFrom?.trim());
    }

    /**
     * Découpe la source de l'encart « proposer des cartes » en sources
     * indépendantes, séparées par `;`. Chaque source vaut une proposition
     * distincte : une carte bicolore (`Blue Runes;Red Runes`) propose ainsi une
     * rune de chaque couleur, avec les mêmes `proposed`/`count` de chaque côté.
     *
     * @param {string} from - La ou les sources (`compendium.deck`, séparées par `;`).
     *
     * @returns {string[]} Les sources non vides, dans l'ordre déclaré.
     */
    static parseSources(from) {
        return (from ?? "").split(";").map(part => part.trim()).filter(Boolean);
    }

    /**
     * Déroule UNE proposition : résout les références en cartes, écarte les
     * cartes exclues, tire au hasard le nombre proposé (vide = toutes), réduit le
     * nombre à choisir au vivier réellement disponible (vivier vide →
     * avertissement de chat, la proposition est passée), puis ouvre le voile SANS
     * annulation possible (les coûts de la carte sont déjà payés) — sauf si le
     * nombre à choisir couvre tout le vivier, auquel cas toutes les cartes sont
     * prises directement sans voile — et crée les copies générées dans la MAIN du
     * joueur — sans deck d'origine, elles se défaussent normalement puis sont
     * détruites au nettoyage de combat.
     *
     * @param {string[]} references            - Les références de cartes du vivier.
     * @param {object}   options               - Les paramètres de la proposition.
     * @param {number}   options.proposed      - Le nombre de cartes proposées (0 = toutes).
     * @param {number}   options.wanted        - Le nombre de cartes à retenir.
     * @param {Set<string>|null} options.excludedNames - Les noms de cartes écartés du vivier.
     * @param {Cards}    options.hand          - La main où créer les copies générées.
     * @param {boolean}  options.warnMissing   - True pour signaler les références irrésolues.
     *
     * @returns {Promise<Card[]|null>} Les cartes créées, ou null si rien n'a été proposé.
     */
    static async playSelectionPass(references, {proposed, wanted, excludedNames, hand, warnMissing}) {
        const pool = await CardSelection.resolveCardPool(references);
        if (warnMissing && pool.missing.length) {
            createWarning(game.i18n.format("FQCARDENGINE.WarningMsgChooseCardsNotFound",
                {names: pool.missing.join(", ")}), {actor: Constants.actorCurrent});
        }
        const candidates = CardSelection.sampleDistinct(
            pool.cards.filter(card => !excludedNames?.has(card.name)), proposed);

        const count = Math.min(wanted, candidates.length);
        if (!count) {
            createWarning(game.i18n.localize("FQCARDENGINE.WarningMsgChooseCardsNoCandidates"),
                {actor: Constants.actorCurrent});
            return null;
        }
        // Choix forcé (autant de cartes à choisir que de proposées) : le voile
        // non annulable n'offrirait aucune décision réelle, on prend tout direct.
        const chosen = count === candidates.length
            ? candidates
            : await CardSelection.openSelectionVeil(candidates, count, {cancellable: false});
        if (!chosen) {
            return null;
        }
        const data = chosen.map(card => CardGenerated.buildGeneratedCardData(card));
        const created = await hand.createEmbeddedDocuments("Card", data);
        createInfo(game.i18n.format("FQCARDENGINE.InfoMsgCardsAddedToHand",
            {names: chosen.map(card => game.i18n.localize(card.name)).join(", ")}), {actor: Constants.actorCurrent});
        return created;
    }

    /**
     * Applique l'encart « proposer des cartes » d'un choix joué : construit le
     * vivier (liste de références prioritaire, sinon deck(s) source filtré(s) par
     * niveaux) et déroule une proposition par source (cf.
     * {@link CardSelection.playSelectionPass}). Une liste de références décrit
     * toujours un vivier unique ; une source de deck peut en déclarer plusieurs
     * (`;`), chacune proposant alors son propre lot de cartes.
     *
     * Si le choix demande le jeu immédiat (`chooseCardsPlayNow`), les cartes
     * retenues ne s'arrêtent pas en main : elles sont jouées dans la foulée, sans
     * dialogue (cf. {@link CardSelection.playGeneratedCards}).
     *
     * @param {object} cardContent - Le contenu (choix) de la carte jouée.
     * @param {Cards}  hand        - La main du joueur ayant joué la carte.
     *
     * @returns {Promise<Card[]|null>} Les cartes créées, ou null si rien à proposer.
     */
    static async playCardSelection(cardContent, hand) {
        const list = cardContent.chooseCardsList?.trim();
        const proposed = Number(cardContent.chooseCardsProposed) || 0;
        const wanted = Number(cardContent.chooseCardsCount) || 1;

        let excludedNames = null;
        if (cardContent.chooseCardsExcludeDeck) {
            const deck = TradingCards.getFirstDeck(Constants.myId, DECK_TYPE);
            if (!deck) {
                return null;
            }
            excludedNames = new Set([...deck.cards].map(card => card.name));
        }

        const levels = CardSelection.parseLevels(cardContent.chooseCardsLevels);
        const sources = list ? [null] : CardSelection.parseSources(cardContent.chooseCardsFrom);
        const created = [];
        for (const source of sources) {
            const references = list
                ? list.split(",").map(part => part.trim()).filter(Boolean)
                : await CardSelection.pickRandomCardRefs({from: source, levels, count: 0});
            const cards = await CardSelection.playSelectionPass(references,
                {proposed, wanted, excludedNames, hand, warnMissing: Boolean(list)});
            if (cards) {
                created.push(...cards);
            }
        }
        if (!created.length) {
            return null;
        }
        if (cardContent.chooseCardsPlayNow) {
            await CardSelection.playGeneratedCards(created, hand);
        }
        return created;
    }

    /**
     * Indique si une carte générée peut être jouée dans la foulée, c'est-à-dire
     * telle quelle, sans dialogue.
     *
     * Le jeu immédiat n'a personne à qui demander : il prend le premier choix et
     * ne substitue aucune variable (`hasVariables` faux). Une carte à plusieurs
     * choix y perdrait silencieusement les autres — le joueur ne verrait jamais
     * que le premier soit un choix. Et une carte dont une valeur dépend de
     * `XXX`/`YYY` sans `xvalue`/`yvalue` pour la calculer partirait avec le
     * littéral `"XXX"` dans ses champs : un score de pioche `"XXX"` ne vaut même
     * pas zéro, il déraille à la première comparaison numérique.
     *
     * Ces cartes restent donc en main, à jouer par leur porteur, qui aura son
     * dialogue pour choisir et saisir.
     *
     * @param {object[]} cardContents - Les choix de la carte générée.
     *
     * @returns {boolean} True si la carte se joue telle quelle.
     */
    static isAutoPlayable(cardContents) {
        if ((cardContents?.length ?? 0) !== 1) {
            return false;
        }
        const choice = cardContents[0];
        // Un choix est une donnée pure : la sérialisation suffit à repérer un
        // jeton de variable où qu'il soit — coût, dégâts, pioche ou script.
        const serialized = JSON.stringify(choice ?? null);
        return !(serialized.includes("XXX") && !choice.xvalue)
            && !(serialized.includes("YYY") && !choice.yvalue);
    }

    /**
     * Joue les cartes générées dans la foulée de leur création, l'une après
     * l'autre : chacune part dans `playValidatedCard`, le chemin de jeu de
     * toutes les cartes, comme si le dialogue avait été validé sans rien saisir
     * (unique choix, défausse du joueur). Une carte qui ne se joue pas telle
     * quelle reste en main (cf. {@link CardSelection.isAutoPlayable}). Le jeu est
     * appelé via la façade globale plutôt qu'importé : l'import fermerait le
     * cycle `card-selection` → `card-actions` → `card-effect` → `card-selection`.
     *
     * Une carte qui PROPOSE elle-même des cartes ne part jamais d'ici : elle
     * rejoint simplement la main, et c'est son porteur qui la jouera. Le jeu
     * immédiat ne descend donc jamais qu'un palier — une carte proposée, jouée —
     * là où l'enchaîner reviendrait à dérouler sans fin une carte qui figure dans
     * son propre vivier. Ce renvoi en main est le cas NORMAL, pas une anomalie :
     * il ne dit rien au joueur, qui voit la carte arriver dans sa main.
     *
     * @param {Card[]} cards - Les cartes générées à jouer.
     * @param {Cards}  hand  - La main portant ces cartes.
     *
     * @returns {Promise<void>}
     */
    static async playGeneratedCards(cards, hand) {
        const to = TradingCards.getFirstDeck(Constants.myId, PILE_TYPE);
        for (const card of cards) {
            const initCardContents = card.system.fq.choices;
            const cardContents = ObjectUtils.deepCopy(initCardContents);
            const firstChoice = cardContents[0];
            if (!CardSelection.isAutoPlayable(cardContents)) {
                createWarning(game.i18n.format("FQCARDENGINE.WarningMsgGeneratedCardKeptInHand",
                    {name: game.i18n.localize(card.name)}), {actor: Constants.actorCurrent, notify: true});
                continue;
            }
            if (CardSelection.hasCardSelection(firstChoice)) {
                continue;
            }
            await globalThis.FqCardEngineModule.playValidatedCard(
                to, {to: to.id, nameContent: firstChoice.name}, firstChoice,
                {firstChoice, cardContents, hasVariables: false, initCardContents, currentCards: hand, card});
        }
    }
}
