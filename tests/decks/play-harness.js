import {vi} from "vitest";
import fs from "fs";
import path from "path";
import {fileURLToPath} from "url";
import {forceDie, installDeterministicRoll, pushDie, resetDiceControl} from "./deterministic-roll.js";
import {defaultFdFor} from "./fd-table.js";
import ActorContext from "../../src/domain/actor-context.js";
import ZoneTargeting from "../../src/domain/interface/targeting/zone-targeting.js";
import CardSelection from "../../src/domain/interface/window/card-selection.js";

/**
 * Socle du driver de test exhaustif (07-02) : monte un `game` Foundry cohérent
 * depuis `tests/decks/world-fixture.json`, enrobe une carte JSON brute en
 * espions, et appelle le VRAI `FqCardEngineModule.playValidatedCard` pour
 * laisser tourner tout le pipeline réel (`callBackplayCard` -> `CardResolution.resolve`),
 * avec les briques Foundry mockées en espions (socket MJ, `ChatMessage`,
 * `ActiveEffect`, `card.parent.draw`) et un `Roll` déterministe pilotable
 * (`tests/decks/deterministic-roll-service.js`).
 *
 * IMPORTANT — `vi.mock` est hissé PAR FICHIER (limitation Vitest) : chaque fichier
 * de test qui importe ce harnais DOIT déclarer, tout en haut du fichier et AVANT
 * tout import, exactement les mocks listés dans `REQUIRED_MOCKS` ci-dessous
 * (copier-coller depuis `tests/decks/harness.smoke.test.js`) :
 *
 *   vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
 *   vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
 *   vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
 *   vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
 *   vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
 *   vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));
 *   vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({socket: {executeAsGM: vi.fn()}}));
 *
 * Puis `globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};`
 * avant tout appel à `ensureEngineLoaded`/`playChoice` (voir `harness.smoke.test.js`).
 *
 * `playChoice` réinstalle `global.Roll` (déterministe) et remet à zéro les files
 * de dés pilotés à CHAQUE appel — après le `beforeEach` de `tests/setup.js`
 * (l'ordre d'enregistrement Vitest = l'ordre d'exécution), donc sans fuite entre
 * suites ni entre appels successifs au sein d'un même test.
 */

// Liste informative des mocks requis (à déclarer soi-même dans le fichier de test,
// vi.mock ne pouvant pas être appelé indirectement depuis un module importé).
export const REQUIRED_MOCKS = [
    "../../src/domain/interface/sheet/actor/fq-character-sheet.js",
    "../../src/domain/interface/sheet/actor/fq-npc-sheet.js",
    "../../src/domain/interface/sheet/items/fq-item-sheet.js",
    "../../src/domain/interface/sheet/cards/fq-cards-sheet.js",
    "../../src/domain/interface/sheet/cards/fq-card-sheet.js",
    "../../src/domain/interface/window/hand-board.js",
    "../../src/hook/integration/socketlib.hook.js"
];

// Utilisateur du monde monté (`game.userId` et `game.user.id`).
const HARNESS_USER_ID = "harness-user";

let enginePromise = null;
let worldFixtureCache = null;
let lastDiscardPile = null;
let lastPlayerDeck = null;

/**
 * Importe dynamiquement `src/init-engine.js` (une seule fois par process) pour
 * peupler `window.FqCardEngineModule`, après avoir défini `globalThis.socketlib`
 * si besoin. Doit être appelée APRÈS que le fichier de test ait déclaré les
 * `vi.mock` listés dans `REQUIRED_MOCKS`.
 *
 * @returns {Promise<void>}
 */
export async function ensureEngineLoaded() {
    if (!globalThis.socketlib) {
        globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};
    }
    if (!enginePromise) {
        enginePromise = import("../../src/init-engine.js");
    }
    await enginePromise;
}

/**
 * Renvoie la pile de défausse du dernier monde monté. Utile aux tests qui doivent
 * la fournir AVANT `playChoice` (ex. espion sur `TradingCards.getFirstDeck` pour
 * le jeu direct d'une carte générée) : l'accesseur est résolu à l'appel, donc
 * après le montage du monde.
 *
 * @returns {object|null} La pile de défausse mockée, ou null avant tout montage.
 */
export function getDiscardPile() {
    return lastDiscardPile;
}

/**
 * Renvoie le deck de combat du dernier monde monté (publié dans `game.cards`),
 * pendant de {@link getDiscardPile} pour les tests qui doivent l'inspecter
 * après le montage (ex. espion sur `pass` pour la récupération dans le deck).
 *
 * @returns {object|null} Le deck de combat mocké, ou null avant tout montage.
 */
export function getPlayerDeck() {
    return lastPlayerDeck;
}

/**
 * Renvoie l'objet `socket` du module mocké `src/hook/integration/socketlib.hook.js` (l'espion
 * `executeAsGM` assertable). Suppose que le fichier de test appelant a bien
 * déclaré `vi.mock("../../src/hook/integration/socketlib.hook.js", ...)`.
 *
 * @returns {Promise<{executeAsGM: import("vitest").Mock}>} L'objet socket mocké.
 */
export async function getSocketSpy() {
    const mod = await import("../../src/hook/integration/socketlib.hook.js");
    return mod.socket;
}

/**
 * Arme dnd5e équipée d'une catégorie donnée (`weapon.system.type.value`), à
 * placer dans `character.items` via les surcharges de `mountWorld`. Une carte
 * dont les dégâts portent un jeton d'arme (`@wpnM`/`@wpnR`) est injouable tant
 * qu'aucune arme de la catégorie n'est équipée : sans arme montée, sa mécanique
 * n'est jamais atteinte. L'activité d'attaque produit une formule de dégâts
 * CONSTANTE, pour ne consommer aucun dé et laisser intacte la séquence de dés
 * pilotée par le test appelant.
 *
 * @param {string} category - La catégorie dnd5e (`simpleM`, `martialM`, `simpleR`, `martialR`).
 * @param {string} [damage="2"] - La formule de dégâts rendue par l'activité d'attaque.
 *
 * @returns {object} L'arme consommable par `mountWorld` via `character.items`.
 */
export function makeEquippedWeapon(category, damage = "2", {parts, data = {}, activityType = "attack"} = {}) {
    const activity = {
        type: activityType,
        use: vi.fn(),
        getDamageConfig: vi.fn(() => ({rolls: [{parts: parts ?? [damage], data}]}))
    };
    return {
        type: "weapon",
        system: {
            equipped: true,
            type: {value: category},
            activities: {getByType: type => (type === activityType ? [activity] : [])}
        }
    };
}

/**
 * Réinstalle le `Roll` déterministe et vide les files de dés pilotés. Appelée
 * automatiquement par `playChoice`.
 *
 * @returns {void}
 */
function resetHarness() {
    installDeterministicRoll();
    resetDiceControl();
}

/**
 * Charge (et met en cache) `tests/decks/world-fixture.json`, puis renvoie une
 * COPIE profonde à chaque appel : chaque monde monté doit pouvoir être muté
 * (espions, overrides) sans affecter les autres tests (le module JSON n'est
 * chargé qu'une fois par process Node).
 *
 * @returns {object} Une copie profonde de la fixture monde.
 */
function loadWorldFixture() {
    if (!worldFixtureCache) {
        // À côté de ce fichier, pas depuis le dossier courant : le harnais sert
        // aussi aux suites d'un module qui requiert le moteur, lancées de chez lui.
        const fixturePath = path.join(path.dirname(fileURLToPath(import.meta.url)), "world-fixture.json");
        worldFixtureCache = JSON.parse(fs.readFileSync(fixturePath, "utf-8"));
    }
    return JSON.parse(JSON.stringify(worldFixtureCache));
}

function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Fusionne récursivement `source` dans `target` (les objets simples sont
 * fusionnés clé à clé, les tableaux et primitives sont remplacés tels quels).
 *
 * @param {object} target - L'objet de base.
 * @param {object} source - Les valeurs à fusionner par-dessus.
 *
 * @returns {object} Le résultat fusionné (nouvel objet, `target` non muté).
 */
function deepMerge(target, source) {
    if (!isPlainObject(source)) {
        return source;
    }
    const result = isPlainObject(target) ? {...target} : {};
    for (const key of Object.keys(source)) {
        result[key] = isPlainObject(source[key]) && isPlainObject(result[key])
            ? deepMerge(result[key], source[key])
            : source[key];
    }
    return result;
}

/**
 * Monte un `game` Foundry cohérent depuis `world-fixture.json` : un personnage
 * complet (hp/abilities/fq), un token à (5,5), une cible unique à (0,5) — grille
 * de taille 5, distance 1 — et une pile de défausse. `overrides.character` et
 * `overrides.targetActor` sont fusionnés en profondeur dans le personnage/la
 * cible ; `overrides.combat` positionne `game.combat` (`null` par défaut, hors
 * combat) ; `overrides.discardPile` est fusionné dans la pile de défausse (ex.
 * `cards` pour peupler la pile, consommé par `retrieveFromDiscard`) ;
 * `overrides.deck` est fusionné dans le deck de combat du joueur, publié dans
 * `game.cards` (consommé par `retrieveFromDeck`) ; tout autre champ de premier
 * niveau est fusionné dans `game`.
 *
 * @param {object} [overrides] - Surcharges (voir description).
 *
 * @returns {object} Le `game` monté (aussi assigné à `globalThis.game`).
 */
export function mountWorld(overrides = {}) {
    const {character: characterOverrides, targetActor: targetActorOverrides, combat, discardPile: discardPileOverrides,
        deck: deckOverrides, ...gameOverrides} = overrides;
    const fixture = loadWorldFixture();

    let character = {
        _id: fixture.character.id,
        id: fixture.character.id,
        name: fixture.character.name,
        system: fixture.character.system
    };
    character = deepMerge(character, characterOverrides ?? {});
    // L'utilisateur possède son personnage : c'est la seule condition pour que le
    // moteur agisse en son nom.
    character.isOwner = true;
    character.testUserPermission = (user) => user?.id === HARNESS_USER_ID;
    character.update = vi.fn().mockResolvedValue(null);
    character.deleteEmbeddedDocuments = vi.fn().mockResolvedValue(null);

    let targetActor = {
        _id: fixture.target.actorId,
        id: fixture.target.actorId,
        name: fixture.target.name,
        system: fixture.target.system
    };
    targetActor = deepMerge(targetActor, targetActorOverrides ?? {});

    const target = {
        id: fixture.target.tokenId,
        actor: targetActor,
        document: {
            name: fixture.target.name,
            actorId: fixture.target.actorId,
            x: fixture.target.x,
            y: fixture.target.y,
            width: fixture.target.width,
            height: fixture.target.height
        }
    };

    const myToken = {
        id: fixture.myToken.tokenId,
        name: character.name,
        actorId: character.id,
        actor: character,
        x: fixture.myToken.x, y: fixture.myToken.y,
        width: fixture.myToken.width, height: fixture.myToken.height
    };
    // Placeable du token du lanceur : les cibles de `game.user.targets` sont des
    // placeables, et la résolution « sort sans portée = sur soi » rend le token du
    // lanceur sous la même forme (document + placeable), d'où ce miroir.
    myToken.object = {id: myToken.id, actor: character, document: myToken};
    const targetToken = {
        actorId: fixture.target.actorId,
        x: fixture.target.x, y: fixture.target.y,
        width: fixture.target.width, height: fixture.target.height
    };

    // ActiveEffect : espion global assertable (createEffectsFromData/playApplyEffectsFormulas).
    globalThis.ActiveEffect = {implementation: {create: vi.fn()}};

    lastDiscardPile = deepMerge({
        id: fixture.discardPile.id,
        // Les jeux de cartes appartiennent au PERSONNAGE : c'est son id que porte
        // `system.fq.owner`, et par lui que le moteur les retrouve.
        system: {fq: {type: "PILE", owner: character.id}},
        cards: []
    }, discardPileOverrides ?? {});
    lastDiscardPile.testUserPermission = vi.fn(() => true);
    lastDiscardPile.pass = vi.fn().mockResolvedValue([]);
    lastDiscardPile.createEmbeddedDocuments = vi.fn().mockResolvedValue([]);
    lastDiscardPile.deleteEmbeddedDocuments = vi.fn().mockResolvedValue([]);

    // Deck de combat du joueur, publié dans `game.cards` : une carte encore dans
    // la pioche suffit à satisfaire la garde de lançabilité de tout choix
    // `retrieveFromDeck` (en mode `*`, l'unique éligible est auto-choisie SANS
    // voile de sélection), au même titre que la main duplicable par
    // défaut de `wrapCard` ; les autres choix ignorent le deck.
    lastPlayerDeck = deepMerge({
        id: "harness-player-deck",
        ownership: {[HARNESS_USER_ID]: 3},
        system: {fq: {type: "DECK", owner: character.id}},
        cards: [makeHandCard("harness-deck-card", "FQCARDTITLE.HarnessDeckCard")]
    }, deckOverrides ?? {});
    lastPlayerDeck.pass = vi.fn().mockResolvedValue([]);

    // L'utilisateur du monde monté. Il n'est NI connecté (`active`) ni listé dans
    // `game.users` : la pioche part donc côté MJ, ce qui évite aux suites qui ne
    // la visent pas d'espionner `socket.executeAsUser`. Les suites qui doivent
    // désigner qui agit pour un personnage (cartes automatiques, préparées)
    // appellent `connectHarnessUser`.
    const harnessUser = {
        id: HARNESS_USER_ID,
        character,
        isGM: false,
        color: "#ff0000",
        targets: new Set([target])
    };

    const base = {
        canvas: {scene: {dimensions: {size: fixture.gridSize}, tokens: [myToken, targetToken]}},
        scenes: [{active: true, tokens: [myToken, targetToken]}],
        folders: [],
        modules: new Map(), // "sequencer" absent -> FX Sequencer inactif par défaut (documenté)
        macros: {getName: vi.fn(() => null)},
        dice3d: {waitFor3DAnimationByMessageID: vi.fn(async () => {})},
        i18n: {
            localize: vi.fn(str => str),
            format: vi.fn((str, args) => `${str} ${JSON.stringify(args)}`)
        },
        settings: {get: vi.fn(() => undefined), register: vi.fn()},
        packs: {filter: vi.fn(() => []), get: vi.fn(() => ({getDocuments: vi.fn(async () => [])}))},
        userId: HARNESS_USER_ID,
        user: harnessUser,
        combat: combat ?? null,
        cards: [lastPlayerDeck]
    };

    globalThis.game = deepMerge(base, gameOverrides);
    // Foundry résout un acteur par son document : le harnais pose les siens, le
    // moteur ne connaissant plus de « personnage de l'utilisateur ».
    // Un monde monté sans personnage reste possible (le lanceur absent de la
    // scène) : la résolution ne rend alors que la cible.
    const mounted = globalThis.game.user?.character;
    globalThis.fromUuidSync = (uuid) => {
        if (mounted && String(uuid) === `Actor.${mounted.id}`) return mounted;
        if (String(uuid) === `Actor.${targetActor.id}`) return targetActor;
        return undefined;
    };
    // Le personnage monté est celui pour lequel le moteur agit, comme la barre de
    // main le désigne en jeu : sans lui, aucune ressource ne serait prélevée.
    ActorContext.focus(mounted?.id ?? null);
    return globalThis.game;
}

/**
 * Déclare l'utilisateur du monde monté comme CONNECTÉ : `game.users` le contient,
 * et c'est donc à lui d'agir pour son personnage (cartes automatiques, cartes
 * préparées — cf. `ActorContext.actsLocally`). À appeler après `mountWorld`.
 *
 * Hors de cet appel, le monde n'a aucun utilisateur connecté : la pioche part
 * alors côté MJ, ce qui évite aux suites qui ne la visent pas d'avoir à
 * espionner `socket.executeAsUser`.
 *
 * @returns {void}
 */
export function connectHarnessUser() {
    globalThis.game.user.active = true;
    globalThis.game.users = [globalThis.game.user];
}

/**
 * Enrobe une carte JSON brute (telle que trouvée dans
 * `packs/_source/decks-pattern-fq8/*.json`) en objet « carte » espionnable,
 * consommable par le pipeline réel (`callBackplayCard`/`CardResolution.resolve`).
 *
 * @param {object} rawCard - L'entrée carte brute du deck JSON (`deck.cards[i]`).
 * @param {object} [options] - Options d'enrobage.
 * @param {number} [options.sourceSize=40] - Taille simulée du deck source (pioche).
 * @param {string[]} [options.drawnCards=[]] - Cartes déjà piochées côté source.
 * @param {boolean} [options.fromDeck=true] - False pour une carte générée en cours
 *        de partie : aucun deck d'origine, donc aucun exemplaire à détruire côté deck.
 * @param {object[]} [options.handCards] - Les autres cartes de la main (`parent.cards`),
 *        consommées par la duplication en main (`duplicateFromHand`). Par défaut,
 *        une main d'UNE carte duplicable : elle satisfait la garde de lançabilité
 *        de tout choix `duplicateFromHand` (en mode `*`, l'unique éligible est
 *        auto-choisie SANS voile de sélection), au même titre que la
 *        défausse abondante de resources-targeting pour `retrieveFromDiscard` ;
 *        les autres choix ignorent la main. Passer `[]` pour une main vide.
 *
 * @returns {object} La carte enrobée (espions `update`/`flip`/`parent.draw`).
 */
export function wrapCard(rawCard, {sourceSize = 40, drawnCards = [], fromDeck = true, handCards = [makeHandCard()]} = {}) {
    return {
        _id: rawCard._id,
        id: rawCard._id,
        name: rawCard.name,
        face: rawCard.face ?? 0,
        faces: rawCard.faces,
        back: rawCard.back ?? {img: ""},
        // Le deck d'origine garde l'exemplaire pioché, sous le MÊME id que la copie
        // de main (la pioche copie la carte à l'identique) : c'est lui que détruit
        // la destruction d'une carte éphémère.
        origin: fromDeck
            ? {
                id: "harness-deck",
                name: "Harnais",
                type: "deck",
                cards: new Map([[rawCard._id, {id: rawCard._id}]]),
                deleteEmbeddedDocuments: vi.fn().mockResolvedValue([])
            }
            : null,
        flags: rawCard.flags ?? {},
        system: rawCard.system,
        update: vi.fn().mockResolvedValue(null),
        flip: vi.fn().mockResolvedValue(null),
        parent: {
            cards: handCards,
            draw: vi.fn().mockResolvedValue([]),
            // Comme Foundry, la création renvoie les documents créés : c'est eux
            // que joue l'option « jouer aussitôt » des cartes générées.
            createEmbeddedDocuments: vi.fn(async (_embeddedName, data) =>
                (data ?? []).map((entry, i) => ({...entry, id: `generated-card-${i}`}))),
            updateEmbeddedDocuments: vi.fn().mockResolvedValue([]),
            // La main est aussi la pile de départ des cartes générées jouées
            // aussitôt : leur défausse et leur destruction passent par elle.
            pass: vi.fn().mockResolvedValue([]),
            deleteEmbeddedDocuments: vi.fn().mockResolvedValue([])
        },
        // Le deck source est consommé comme un vrai `Cards` : `availableCards` est
        // la liste des cartes non encore piochées (ce que lit la pioche), et `id`
        // circule par socket jusqu'à `TradingCards.drawCard`.
        source: {
            id: "harness-deck",
            cards: {size: sourceSize},
            drawnCards,
            availableCards: Array.from({length: Math.max(0, sourceSize - drawnCards.length)},
                (_, i) => ({id: `harness-deck-card-${i}`}))
        }
    };
}

/**
 * Construit une carte de main minimale et duplicable (elle porte le `toObject`
 * qu'exige la fabrique de copies générées de `duplicateFromHand`).
 *
 * @param {string} [id="harness-hand-card"] - L'id de la carte.
 * @param {string} [name="FQCARDTITLE.HarnessHandCard"] - Le nom (clé i18n) de la carte.
 * @param {object} [choice] - L'unique choix de la carte.
 *
 * @returns {object} La carte de main.
 */
export function makeHandCard(id = "harness-hand-card", name = "FQCARDTITLE.HarnessHandCard", choice = {damage: "1d4"}) {
    const data = {
        _id: id,
        name,
        face: 0,
        faces: [{img: `images/${id}.png`}],
        back: {img: `images/back-${id}.png`},
        drawn: true,
        system: {fq: {choices: [choice]}},
        flags: {}
    };
    return {
        id,
        name,
        face: 0,
        faces: data.faces,
        toObject: () => JSON.parse(JSON.stringify(data))
    };
}

/**
 * Applique une liste de dés pilotés avant l'exécution : un nombre pousse une
 * valeur générique (`pushDie`), un objet `{faces, value}` cible une taille de
 * face précise (`forceDie`).
 *
 * @param {Array<number|{faces: number, value: number}>} [dice] - Les dés à piloter.
 *
 * @returns {void}
 */
function applyDiceControl(dice) {
    if (!dice) {
        return;
    }
    for (const entry of dice) {
        if (typeof entry === "number") {
            pushDie(entry);
        } else if (entry && typeof entry === "object") {
            forceDie(entry.faces, entry.value);
        }
    }
}

/**
 * Joue un choix d'une carte brute de bout en bout via le VRAI
 * `FqCardEngineModule.playValidatedCard` : réinstalle le `Roll` déterministe,
 * monte le monde, enrobe la carte, reproduit le préambule de `playDialog`
 * (firstChoice/cardContents/hasVariables), construit un `fd` (défaut auto via
 * `defaultFdFor`, surchargeable), puis délègue au pipeline réel et renvoie un
 * résultat riche extrait des espions.
 *
 * @param {object} rawCard      - L'entrée carte brute du deck JSON.
 * @param {number} [choiceIndex=0] - L'indice du choix à jouer dans `card.system.fq.choices`.
 * @param {object} [opts] - Options.
 * @param {object} [opts.world] - Surcharges transmises à `mountWorld` (`character`, `targetActor`, `combat`…).
 * @param {object} [opts.fd]    - Surcharge des données de formulaire (par-dessus le défaut auto).
 * @param {Array<number|{faces: number, value: number}>} [opts.dice] - Dés pilotés (voir `applyDiceControl`).
 * @param {object} [opts.cardOptions] - Options transmises à `wrapCard`.
 *
 * @returns {Promise<object>} Le résultat riche : `{threw, error, hpCalls, logCalls,
 *          effectsCreated, effectsRemoved, activeEffectCalls, chatMessages, draws,
 *          generatedCards, handPassCalls, passCalls, retrieveCalls, deckRetrieveCalls,
 *          handDestroyCalls, deckDestroyCalls,
 *          discardPile, updates, card, cardContent}`.
 */
/**
 * Laisse se terminer le travail que le jeu d'une carte lance SANS l'attendre.
 *
 * L'encart 🃏 en est le cas : `CardEffect.playChoice` lance la proposition de
 * cartes sans l'attendre, pour que la carte montre son résultat et pose ses
 * dégâts pendant que le joueur choisit. La carte rend donc la main avant que les
 * cartes retenues soient créées et jouées, et le résultat ci-dessous est une
 * PHOTO : sans cette attente, un test de jeu immédiat photographierait un état
 * encore vide.
 *
 * Chaque tour vide la file des microtâches ET celle des tâches différées. Sous le
 * harnais, cette chaîne n'enchaîne que des promesses déjà résolues (pas de
 * présentateur de résultat enregistré, donc aucune animation) : quelques tours
 * suffisent à la dérouler entièrement, et l'attente ne coûte rien quand rien
 * n'est en cours.
 *
 * @returns {Promise<void>}
 */
async function settleDetachedWork() {
    for (let round = 0; round < 10; round++) {
        await new Promise(resolve => setTimeout(resolve, 0));
    }
}

export async function playChoice(rawCard, choiceIndex = 0, opts = {}) {
    await ensureEngineLoaded();
    resetHarness();
    applyDiceControl(opts.dice);
    mountWorld(opts.world);

    const card = wrapCard(rawCard, opts.cardOptions);
    const initCardContents = card.system.fq.choices;
    const cardContents = JSON.parse(JSON.stringify(initCardContents));
    const firstChoice = cardContents[0];
    const cardContent = cardContents[choiceIndex];

    const currentCards = {
        pass: vi.fn().mockResolvedValue(null),
        deleteEmbeddedDocuments: vi.fn().mockResolvedValue([])
    };
    const to = lastDiscardPile;

    const firstChoiceString = JSON.stringify(firstChoice);
    const hasXVariable = !firstChoice.xvalue && !!firstChoiceString.match(/XXX/);
    const hasYVariable = !firstChoice.yvalue && !!firstChoiceString.match(/YYY/);
    const hasVariables = hasXVariable || hasYVariable;

    const fd = {
        ...defaultFdFor(rawCard, cardContent),
        to: to.id,
        ...opts.fd
    };

    const socket = await getSocketSpy();

    // La pose interactive de zone (canvas) est hors périmètre du harnais : pour
    // une carte « Zone », la zone est considérée posée — le garde-fou de pose a
    // ses propres tests (play-validated-card-targeting / zone-targeting).
    if (cardContent?.targetType === "Zone") {
        vi.spyOn(ZoneTargeting, "hasPlacement").mockReturnValue(true);
    }

    // Le voile de sélection attend un clic : sans réponse par défaut, tout choix
    // à coût en défausse bloquerait le harnais. Il retient les `count` premières
    // cartes proposées — au test qui veut un autre verdict (ou l'annulation) de
    // poser SON espion avant l'appel, celui-ci est alors laissé en place.
    if (!vi.isMockFunction(CardSelection.openSelectionVeil)) {
        vi.spyOn(CardSelection, "openSelectionVeil")
            .mockImplementation(async (cards, count) => cards.slice(0, count));
    }

    let threw = false;
    let error = null;
    try {
        await window.FqCardEngineModule.playValidatedCard(to, fd, cardContent, {
            firstChoice, cardContents, hasVariables, initCardContents, currentCards, card
        });
    } catch (e) {
        threw = true;
        error = e;
    }

    await settleDetachedWork();

    const socketCalls = socket.executeAsGM.mock.calls;

    return {
        threw,
        error,
        hpCalls: socketCalls
            .filter(call => call[0] === "applyActorHpModification")
            .map(call => ({targetTokenId: call[1], value: call[2], type: call[3]})),
        logCalls: socketCalls
            .filter(call => call[0] === "logCardPlayed")
            .map(call => ({resultArray: call[1], cardContent: call[2], cardName: call[5] ?? null})),
        effectsCreated: socketCalls
            .filter(call => call[0] === "addEffectForTarget")
            .map(call => ({effect: call[1], targetId: call[2]})),
        effectsRemoved: socketCalls
            .filter(call => call[0] === "removeEffectForTarget")
            .map(call => ({targetId: call[1], effectId: call[2]})),
        selfEffectsRemoved: globalThis.game.user.character.deleteEmbeddedDocuments.mock.calls
            .filter(call => call[0] === "ActiveEffect")
            .flatMap(call => call[1] ?? []),
        activeEffectCalls: globalThis.ActiveEffect.implementation.create.mock.calls,
        chatMessages: globalThis.ChatMessage.create.mock.calls.map(call => call[0]),
        // La pioche d'une carte passe par le même routage que la pioche de tour
        // (`CombatTurn.drawCards` → socket `drawCard`) : on ramène les appels à la
        // forme historique `[deck, nombre]` attendue par les tests.
        draws: socketCalls
            .filter(call => call[0] === "drawCard")
            .map(call => [call[2], call[3]]),
        generatedCards: card.parent.createEmbeddedDocuments.mock.calls,
        // Défausse depuis la main : le jeu immédiat d'une carte générée y passe.
        handPassCalls: card.parent.pass.mock.calls,
        passCalls: currentCards.pass.mock.calls,
        retrieveCalls: to.pass.mock.calls,
        // Récupération dans le deck de combat : `Cards#pass` du deck vers la main.
        deckRetrieveCalls: lastPlayerDeck.pass.mock.calls,
        destroyCalls: to.deleteEmbeddedDocuments.mock.calls,
        // Destruction d'une carte éphémère : copie de la main, puis exemplaire du deck.
        handDestroyCalls: currentCards.deleteEmbeddedDocuments.mock.calls,
        deckDestroyCalls: card.origin?.deleteEmbeddedDocuments?.mock?.calls ?? [],
        handCardUpdates: card.parent.updateEmbeddedDocuments.mock.calls,
        discardPile: to,
        updates: globalThis.game.user.character.update.mock.calls,
        card,
        cardContent
    };
}
