/**
 * Conseils de montée de niveau : ce que le deck d'un personnage dit des
 * statistiques FQ et des caractéristiques qui lui servent.
 *
 * Le conseil n'est écrit nulle part : il se LIT sur les cartes que le joueur a
 * mises dans son deck. Deux personnages de la même classe n'ont pas le même deck
 * dès qu'ils ne jouent pas la même spécialisation, et n'obtiennent donc pas le
 * même conseil — sans table de spécialisations à tenir à jour, et sans rien à
 * déclarer. Un rééquilibrage des cartes déplace le conseil tout seul.
 *
 * Ce que ce module ne voit pas : les scripts (`executeEval`, `customEvals`,
 * `SCRIPT:` d'une formule). Une caractéristique lue seulement par un script
 * n'est pas comptée. Le conseil reste donc un FAIT affiché avec sa raison, jamais
 * un choix fait à la place du joueur.
 *
 * Module pur : aucune lecture de Foundry, tout arrive en paramètre. Les écrans
 * (`interface/advancement/`) font la collecte et l'affichage.
 */
import {ABILITIES} from "../../abilities.js";

/* -------------------------------------------- */
/*  Statistiques FQ                             */
/* -------------------------------------------- */

/**
 * Les statistiques FQ qu'un objet du compendium `classes-stats-fq8` peut monter,
 * dans l'ordre d'affichage des tuiles.
 *
 * - `effectKey` : la clé du changement d'ActiveEffect qui désigne la statistique ;
 *   c'est elle qui range un objet du pool sous sa tuile, jamais son nom.
 * - `valuePaths` : où lire la valeur courante sur l'acteur préparé, du chemin
 *   préféré au chemin de repli.
 * - `unit` : ce que vaut UN point affiché dans l'unité de la donnée. Le
 *   déplacement se stocke en pieds et se joue en cases de 5 pieds.
 * - `spotlightKey` (facultatif) : la statistique est MISE EN AVANT quand un de
 *   ses points est à prendre à ce niveau — tuile en tête de grille, sur toute la
 *   largeur, et annonce en clair au-dessus des tuiles (la clé). Réservé à ce
 *   qu'un joueur ne doit pas laisser passer sans le voir : la pioche, une carte
 *   de plus à chaque tour.
 *
 * Tables de clés écrites EN TOUTES LETTRES, comme `ABILITY_CHOICE`
 * (`abilities.js`) : une clé construite par concaténation serait introuvable à la
 * recherche dans le dépôt.
 * @type {Object<string, {effectKey: string, valuePaths: string[], unit: number, labelKey: string, helpKey: string, spotlightKey?: string}>}
 */
export const LEVEL_UP_STATS = Object.freeze({
    action: Object.freeze({
        effectKey: "system.fq.action.max",
        valuePaths: ["system.fq.action.max"],
        unit: 1,
        labelKey: "FQCARDENGINE.ActionPoints",
        helpKey: "FQCARDENGINE.LevelUpStatActionHelp"
    }),
    mana: Object.freeze({
        effectKey: "system.fq.mana.max",
        valuePaths: ["system.fq.mana.max"],
        unit: 1,
        labelKey: "FQCARDENGINE.ManaPoints",
        helpKey: "FQCARDENGINE.LevelUpStatManaHelp"
    }),
    zeal: Object.freeze({
        effectKey: "system.fq.zeal.init",
        valuePaths: ["system.fq.zeal.init"],
        unit: 1,
        labelKey: "FQCARDENGINE.ZealPointsInit",
        helpKey: "FQCARDENGINE.LevelUpStatZealHelp"
    }),
    critical: Object.freeze({
        effectKey: "system.fq.attributes.critical",
        valuePaths: ["system.fq.attributes.critical"],
        unit: 1,
        labelKey: "FQCARDENGINE.CriticalScore",
        helpKey: "FQCARDENGINE.LevelUpStatCriticalHelp"
    }),
    evasion: Object.freeze({
        effectKey: "system.fq.attributes.evasion",
        valuePaths: ["system.fq.attributes.evasion"],
        unit: 1,
        labelKey: "FQCARDENGINE.EvasionScore",
        helpKey: "FQCARDENGINE.LevelUpStatEvasionHelp"
    }),
    moving: Object.freeze({
        effectKey: "system.attributes.movement.speeds.walk",
        valuePaths: ["system.attributes.movement.speeds.walk", "system.attributes.movement.walk"],
        unit: 5,
        labelKey: "FQCARDENGINE.LevelUpStatMoving",
        helpKey: "FQCARDENGINE.LevelUpStatMovingHelp"
    }),
    hand: Object.freeze({
        effectKey: "system.fq.cards.hand",
        valuePaths: ["system.fq.cards.hand"],
        unit: 1,
        labelKey: "FQCARDENGINE.Hand",
        helpKey: "FQCARDENGINE.LevelUpStatHandHelp"
    }),
    pick: Object.freeze({
        effectKey: "system.fq.cards.pick",
        valuePaths: ["system.fq.cards.pick"],
        unit: 1,
        labelKey: "FQCARDENGINE.Pick",
        helpKey: "FQCARDENGINE.LevelUpStatPickHelp",
        spotlightKey: "FQCARDENGINE.LevelUpSpotlightPick"
    })
});

/**
 * La statistique que désigne chaque clé de changement, à l'envers de
 * `LEVEL_UP_STATS`.
 * @type {Object<string, string>}
 */
const STAT_BY_EFFECT_KEY = Object.freeze(Object.fromEntries(
    Object.entries(LEVEL_UP_STATS).map(([stat, definition]) => [definition.effectKey, stat])));

/**
 * En dessous de ce nombre d'objets dans le pool d'une classe, une statistique
 * porte la pastille « Rare » : chaque point compte, puisqu'il y en a peu à
 * prendre sur toute la campagne. C'est une lecture du pool, pas un jugement sur
 * la valeur de la statistique.
 * @type {number}
 */
export const RARE_POOL_SIZE = 3;

/**
 * À partir de cette part du deck, une contrainte devient un conseil : la moitié
 * des cartes qui coûtent du mana, ou la moitié qui ne portent qu'au contact.
 * @type {number}
 */
export const ADVISED_DECK_SHARE = 0.5;

/**
 * Le nombre de cartes de coût moyen qu'un tour doit pouvoir payer. En dessous,
 * les points d'action sont conseillés.
 * @type {number}
 */
export const ADVISED_CARDS_PER_TURN = 2;

/**
 * La statistique FQ qu'un objet du pool monte, et de combien.
 *
 * Un objet de statistique porte UN effet à UN changement positif sur une clé
 * connue. Tout le reste — les « Start stats » d'une classe et leur douzaine de
 * changements, un don ajouté au pool par le MJ — n'en est pas un, et garde
 * l'affichage d'origine.
 *
 * @param {object} item - L'objet (document ou données brutes), avec ses effets.
 *
 * @returns {?{stat: string, amount: number}} La statistique et le montant brut du
 * changement, ou null si l'objet n'est pas un objet de statistique.
 */
export function statOfItem(item) {
    const changes = Array.from(item?.effects ?? [])
        .flatMap(effect => Array.from(effect?.system?.changes ?? effect?.changes ?? []));
    if (changes.length !== 1) {
        return null;
    }
    const [change] = changes;
    const stat = STAT_BY_EFFECT_KEY[change?.key];
    const amount = Number(change?.value);
    if (!stat || !(amount > 0)) {
        return null;
    }
    return {stat, amount};
}

/* -------------------------------------------- */
/*  Lecture du deck                             */
/* -------------------------------------------- */

/**
 * Ce à quoi une caractéristique sert dans une carte, d'après le champ du choix
 * où son jeton `@<abi>` apparaît. L'ordre est celui du départage à égalité.
 * @type {ReadonlyArray<string>}
 */
export const ABILITY_USES = Object.freeze(
    ["damage", "heal", "effects", "reach", "cost", "minions", "replay", "hit", "other"]);

/**
 * Le champ d'un choix de carte vers l'usage qu'il représente. Les champs de
 * TEXTE (messages, noms d'effet, titres) n'y figurent pas : un `@str` dans un
 * message est une phrase, pas une formule.
 * @type {Object<string, string>}
 */
const USE_BY_FIELD = Object.freeze({
    "damage": "damage",
    "heal": "heal",
    "hp": "cost",
    "action": "cost",
    "mana": "cost",
    "zeal": "cost",
    "minReach": "reach",
    "maxReach": "reach",
    "zoneSize": "reach",
    "zoneAngle": "reach",
    "zoneWidth": "reach",
    "nbTargets": "reach",
    "replayable": "replay",
    "bonusCrit": "hit",
    "bonusEva": "hit",
    "hitBonus": "hit",
    "saveDc": "hit",
    "xmin": "other",
    "xmax": "other",
    "ymin": "other",
    "ymax": "other",
    "xvalue": "other",
    "yvalue": "other",
    "draw": "other",
    "drop": "other",
    "applyEffectsFormulas.formula": "effects",
    "applyEffectsFormulas.effects.data.changes.value": "effects",
    "applyEffectsFormulas.effects.data.duration.value": "effects",
    "minions.data.hp": "minions",
    "minions.data.damageBonus": "minions",
    "minions.data.movement": "minions"
});

/**
 * Le préfixe d'une formule confiée à un script : son texte est du JavaScript,
 * où `@str` ne serait qu'une coïncidence.
 * @type {string}
 */
const SCRIPT_PREFIX = "SCRIPT:";

/**
 * Le jeton de chaque caractéristique dans une formule, borné à droite : `@int`
 * ne doit pas se reconnaître dans un `@intensity` à venir.
 * @type {Object<string, RegExp>}
 */
const ABILITY_TOKENS = Object.freeze(Object.fromEntries(
    ABILITIES.map(ability => [ability, new RegExp(`@${ability}\\b`)])));

/**
 * Parcourt les chaînes d'une valeur imbriquée en donnant à chacune son chemin,
 * les indices de tableau omis : `applyEffectsFormulas.effects.data.changes.value`.
 *
 * @param {*}        value - La valeur à parcourir.
 * @param {string}   path  - Le chemin déjà parcouru.
 * @param {function(string, string): void} visit - Appelé pour chaque chaîne.
 *
 * @returns {void}
 */
function walkStrings(value, path, visit) {
    if (typeof value === "string") {
        visit(path, value);
    } else if (Array.isArray(value)) {
        value.forEach(entry => walkStrings(entry, path, visit));
    } else if (value && typeof value === "object") {
        for (const [key, entry] of Object.entries(value)) {
            walkStrings(entry, path ? `${path}.${key}` : key, visit);
        }
    }
}

/**
 * La valeur d'un champ numérique écrit en clair, ou null si c'est une formule
 * (`-8+@cha`), un script ou un champ vide.
 *
 * @param {*} value - Le champ du choix.
 *
 * @returns {?number} Le nombre, ou null.
 */
function literal(value) {
    const text = String(value ?? "").trim();
    return /^[+-]?\d+(\.\d+)?$/.test(text) ? Number(text) : null;
}

/**
 * Un champ de ressource est-il un COÛT ? Les coûts s'écrivent en négatif
 * (`-3`, `-8+@cha`), les gains en positif.
 *
 * @param {*} value - Le champ du choix (`action`, `mana`, `zeal`).
 *
 * @returns {boolean} True si le champ retire de la ressource.
 */
function isCost(value) {
    const text = String(value ?? "").replace(/\s/g, "");
    return text.startsWith("-") && literal(text) !== 0;
}

/**
 * Un champ de ressource est-il un GAIN ? Tout ce qui est renseigné, non nul et
 * non négatif, formule comprise.
 *
 * @param {*} value - Le champ du choix.
 *
 * @returns {boolean} True si le champ rend de la ressource.
 */
function isGain(value) {
    const text = String(value ?? "").replace(/\s/g, "");
    return text !== "" && !text.startsWith("-") && literal(text) !== 0;
}

/**
 * Les usages que les choix d'une carte font de chaque caractéristique.
 *
 * @param {object[]} choices - Les choix (modes) de la carte.
 *
 * @returns {Object<string, Set<string>>} Par caractéristique citée, ses usages.
 */
function abilityUsesOf(choices) {
    const uses = {};
    const add = (ability, use) => (uses[ability] ??= new Set()).add(use);

    for (const choice of choices) {
        walkStrings(choice, "", (path, text) => {
            const use = USE_BY_FIELD[path];
            if (!use || text.startsWith(SCRIPT_PREFIX)) {
                return;
            }
            for (const ability of ABILITIES) {
                if (ABILITY_TOKENS[ability].test(text)) {
                    add(ability, use);
                }
            }
        });
        // Le jet d'attaque d'une carte se fait sur une caractéristique du lanceur ;
        // `saveAbility`, elle, est celle de la CIBLE et ne dit rien de lui.
        const attacks = choice?.hitType && choice.hitType !== "none";
        if (attacks && choice.hitSource === "ability" && ABILITIES.includes(choice.hitAbility)) {
            add(choice.hitAbility, "hit");
        }
    }
    return uses;
}

/**
 * Une carte ne porte-t-elle qu'au contact ? Tous ses choix qui visent quelqu'un
 * d'autre ont une portée maximale d'une case, écrite en clair. Un choix sans
 * portée ou à portée nulle (sur soi, passif) ne compte ni pour ni contre, et une
 * portée en formule (`7+@dex`) n'est jamais du contact.
 *
 * @param {object[]} choices - Les choix de la carte.
 *
 * @returns {boolean} True si la carte exige d'être au contact.
 */
function isContactOnly(choices) {
    const reaches = choices
        .map(choice => String(choice?.maxReach ?? "").trim())
        .filter(reach => reach !== "" && literal(reach) !== 0);
    return reaches.length > 0 && reaches.every(reach => literal(reach) === 1);
}

/**
 * Lit un deck et en tire les faits qui fondent un conseil.
 *
 * Chaque compte existe en CARTES DISTINCTES (`cards`) et en EXEMPLAIRES
 * (`copies`). Ce qui se pèse et ce qui se dit au joueur se lit en exemplaires :
 * c'est ce que le deck de combat contient vraiment, et une carte en six
 * exemplaires sort six fois plus souvent qu'une carte unique. Les cartes
 * distinctes ne servent qu'à savoir s'il y a un deck à lire.
 *
 * @param {Array<{card: object, copies: number}>} entries - Les cartes du deck,
 * chacune avec son nombre d'exemplaires.
 *
 * @returns {{
 *   distinct: number, copies: number,
 *   mana: {cards: number, copies: number},
 *   contact: {cards: number, copies: number},
 *   strikes: {cards: number, copies: number},
 *   zeal: {spenders: {cards: number, copies: number}, earners: {cards: number, copies: number}},
 *   action: {average: ?number},
 *   abilities: Object<string, {cards: number, copies: number, uses: Object<string, number>, names: string[]}>
 * }} Les faits du deck.
 */
export function summarizeDeck(entries) {
    const summary = {
        distinct: 0,
        copies: 0,
        mana: {cards: 0, copies: 0},
        contact: {cards: 0, copies: 0},
        strikes: {cards: 0, copies: 0},
        zeal: {spenders: {cards: 0, copies: 0}, earners: {cards: 0, copies: 0}},
        action: {average: null},
        abilities: Object.fromEntries(ABILITIES.map(ability =>
            [ability, {cards: 0, copies: 0, uses: {}, names: []}]))
    };
    let costTotal = 0;
    let costCopies = 0;
    const examples = {};

    for (const {card, copies: rawCopies} of entries ?? []) {
        const choices = card?.system?.fq?.choices ?? [];
        const copies = Math.max(1, Number(rawCopies) || 1);
        const tally = bucket => {
            bucket.cards++;
            bucket.copies += copies;
        };
        summary.distinct++;
        summary.copies += copies;

        if (choices.some(choice => isCost(choice?.mana))) {
            tally(summary.mana);
        }
        if (isContactOnly(choices)) {
            tally(summary.contact);
        }
        if (choices.some(choice => String(choice?.damage ?? "").trim() || String(choice?.heal ?? "").trim())) {
            tally(summary.strikes);
        }
        if (choices.some(choice => isCost(choice?.zeal))) {
            tally(summary.zeal.spenders);
        }
        if (choices.some(choice => isGain(choice?.zeal))) {
            tally(summary.zeal.earners);
        }

        // Le coût d'une carte est celui de son premier choix, quand il se lit en
        // clair : une formule (`-8+@cha`) ou une carte gratuite (réactive,
        // passive) sortirait la moyenne de ce que le joueur paie vraiment.
        const cost = literal(choices[0]?.action);
        if (cost !== null && cost < 0) {
            costTotal += -cost * copies;
            costCopies += copies;
        }

        for (const [ability, uses] of Object.entries(abilityUsesOf(choices))) {
            const entry = summary.abilities[ability];
            tally(entry);
            examples[ability] ??= [];
            examples[ability].push({name: card.name, copies});
            for (const use of uses) {
                entry.uses[use] = (entry.uses[use] ?? 0) + copies;
            }
        }
    }

    // Les cartes citées en exemple sont d'abord celles dont le joueur a le plus
    // d'exemplaires ; à égalité, dans l'ordre du deck.
    for (const [ability, cited] of Object.entries(examples)) {
        summary.abilities[ability].names = cited
            .sort((a, b) => b.copies - a.copies)
            .map(({name}) => name);
    }

    summary.action.average = costCopies ? costTotal / costCopies : null;
    return summary;
}

/* -------------------------------------------- */
/*  Tuiles de statistiques                      */
/* -------------------------------------------- */

/**
 * La raison tirée du deck pour une statistique, et si elle vaut conseil.
 *
 * Seules trois statistiques se conseillent : le deck dit sans ambiguïté s'il
 * manque de mana, de points d'action ou de portée. Pour les autres il n'y a
 * qu'un fait à montrer (le zèle, le critique) ou rien du tout (l'esquive, la
 * main, la pioche), et la pastille « Rare » fait le reste.
 *
 * @param {string}  stat  - La statistique.
 * @param {?object} deck  - Les faits du deck (`summarizeDeck`), ou null.
 * @param {number}  value - La valeur de la statistique après les points du niveau.
 *
 * @returns {{reason: ?{key: string, data: object}, advised: boolean}} La raison à
 * afficher (clé de localisation et données) et le conseil.
 */
function statReason(stat, deck, value) {
    if (!deck?.distinct) {
        return {reason: null, advised: false};
    }
    switch (stat) {
    case "mana": {
        const {cards, copies} = deck.mana;
        return cards
            ? {
                reason: {key: "FQCARDENGINE.LevelUpReasonMana", data: {count: copies, total: deck.copies}},
                advised: copies / deck.copies >= ADVISED_DECK_SHARE
            }
            : {reason: {key: "FQCARDENGINE.LevelUpReasonManaNone", data: {}}, advised: false};
    }
    case "action": {
        const {average} = deck.action;
        return average === null
            ? {reason: null, advised: false}
            : {
                reason: {key: "FQCARDENGINE.LevelUpReasonAction", data: {average, value}},
                advised: average * ADVISED_CARDS_PER_TURN > value
            };
    }
    case "zeal": {
        const {spenders, earners} = deck.zeal;
        return spenders.cards || earners.cards
            ? {
                reason: {
                    key: "FQCARDENGINE.LevelUpReasonZeal",
                    data: {spenders: spenders.copies, earners: earners.copies}
                },
                advised: false
            }
            : {reason: null, advised: false};
    }
    case "critical":
        return deck.strikes.cards
            ? {
                reason: {
                    key: "FQCARDENGINE.LevelUpReasonCritical",
                    data: {count: deck.strikes.copies, total: deck.copies}
                },
                advised: false
            }
            : {reason: null, advised: false};
    case "moving": {
        const {cards, copies} = deck.contact;
        return cards
            ? {
                reason: {key: "FQCARDENGINE.LevelUpReasonMoving", data: {count: copies, total: deck.copies}},
                advised: copies / deck.copies >= ADVISED_DECK_SHARE
            }
            : {reason: null, advised: false};
    }
    default:
        return {reason: null, advised: false};
    }
}

/**
 * Construit les tuiles de statistiques d'une étape de choix.
 *
 * Une tuile regroupe tous les objets du pool qui montent la même statistique :
 * le joueur choisit « +1 mana », pas « +1 mana (7) ». Ajouter un point coche le
 * premier objet libre de la statistique, en retirer un décoche le dernier coché.
 *
 * Ce qui reste à prendre se déduit de ce que dnd5e affiche. Un objet du pool
 * absent de la liste est soit déjà possédé (son niveau minimum est atteint), soit
 * à venir (il ne l'est pas) : rien n'est perdu en attendant, un objet porte un
 * niveau MINIMUM.
 *
 * @param {object}  params
 * @param {Array<{uuid: string, stat: string, amount: number, level: number, img: string}>} params.pool
 *   Les objets de statistique du pool de la classe.
 * @param {Array<{uuid: string, checked: boolean, disabled: boolean}>} params.eligible
 *   Les objets proposés à ce niveau, dans l'ordre de la liste de dnd5e.
 * @param {number}  params.level  - Le niveau de classe de l'étape.
 * @param {{current: number, max: number}} params.slots - Les points pris et à prendre.
 * @param {Object<string, number>} params.values - La valeur brute courante de
 *   chaque statistique sur l'acteur, points du niveau COMPRIS.
 * @param {?object} [params.deck] - Les faits du deck (`summarizeDeck`).
 *
 * @returns {object[]} Les tuiles : celles mises en avant, puis les autres
 * statistiques ouvertes, puis les fermées, chaque groupe dans l'ordre de
 * `LEVEL_UP_STATS`.
 */
export function buildStatTiles({pool, eligible, level, slots, values, deck = null}) {
    const poolByUuid = new Map(pool.map(item => [item.uuid, item]));
    const rowsByStat = {};
    for (const row of eligible) {
        const item = poolByUuid.get(row.uuid);
        if (item) {
            (rowsByStat[item.stat] ??= []).push(row);
        }
    }
    const full = slots.current >= slots.max;

    const tiles = Object.entries(LEVEL_UP_STATS).map(([stat, definition]) => {
        const items = pool.filter(item => item.stat === stat);
        const rows = rowsByStat[stat] ?? [];
        const selectedRows = rows.filter(row => row.checked);
        const freeRows = rows.filter(row => !row.checked);
        const future = items.filter(item => item.level > level);
        const amount = items[0]?.amount ?? definition.unit;
        const selected = selectedRows.length;
        const after = (Number(values?.[stat]) || 0) / definition.unit;
        const before = after - selected * (amount / definition.unit);
        const addRow = full ? undefined : freeRows.find(row => !row.disabled);
        const {reason, advised} = statReason(stat, deck, after);
        const closed = items.length === 0;

        return {
            stat,
            labelKey: definition.labelKey,
            helpKey: definition.helpKey,
            img: items[0]?.img ?? null,
            before,
            after,
            selected,
            addUuid: addRow?.uuid ?? null,
            removeUuid: selectedRows.at(-1)?.uuid ?? null,
            total: items.length,
            free: freeRows.length,
            left: freeRows.length + future.length,
            nextLevel: freeRows.length === 0 && future.length
                ? Math.min(...future.map(item => item.level))
                : null,
            closed,
            rare: !closed && items.length <= RARE_POOL_SIZE,
            // Un conseil n'a de sens que s'il reste un point à prendre maintenant.
            advised: advised && freeRows.length > 0,
            // Mise en avant tant qu'un point est offert à ce niveau, même quand les
            // points du niveau sont déjà répartis : le joueur peut encore en
            // retirer un ailleurs pour le prendre.
            spotlight: Boolean(definition.spotlightKey) && freeRows.length > 0,
            spotlightKey: definition.spotlightKey ?? null,
            reason
        };
    });

    return [
        ...tiles.filter(tile => tile.spotlight),
        ...tiles.filter(tile => !tile.spotlight && !tile.closed),
        ...tiles.filter(tile => tile.closed)
    ];
}

/* -------------------------------------------- */
/*  Tuiles de caractéristiques                  */
/* -------------------------------------------- */

/**
 * Une caractéristique est conseillée quand son poids dans le deck atteint cette
 * part du poids de la plus utilisée : deux caractéristiques au coude à coude
 * sont conseillées toutes les deux.
 * @type {number}
 */
export const ADVISED_ABILITY_RATIO = 0.75;

/**
 * Le nombre maximum de caractéristiques conseillées à la fois. Au-delà, le
 * conseil ne trie plus rien.
 * @type {number}
 */
export const MAX_ADVISED_ABILITIES = 2;

/**
 * Le nombre d'usages et de cartes citées en exemple dans une tuile.
 * @type {number}
 */
export const MAX_TILE_EXAMPLES = 3;

/**
 * Le modificateur dnd5e d'une valeur de caractéristique.
 *
 * @param {number} score - La valeur de la caractéristique.
 *
 * @returns {number} Le modificateur.
 */
export function abilityModifier(score) {
    return Math.floor((Number(score) - 10) / 2);
}

/**
 * Construit les tuiles de caractéristiques d'une étape d'amélioration.
 *
 * Les formules de carte lisent le MODIFICATEUR, qui ne bouge qu'aux valeurs
 * paires : une tuile dit donc combien de points il manque pour le prochain
 * palier, ce qui tranche entre « +2 sur une caractéristique » et « +1 sur deux
 * caractéristiques impaires ».
 *
 * @param {object}  params
 * @param {Array<{key: string, score: number, assigned: number}>} params.abilities
 *   Les caractéristiques proposées : valeur EFFECTIVE (effets compris, points du
 *   niveau compris) et points posés à ce niveau.
 * @param {Iterable<string>} [params.primary] - Les caractéristiques principales
 *   de la classe.
 * @param {?object} [params.deck] - Les faits du deck (`summarizeDeck`).
 *
 * @returns {object[]} Les tuiles, dans l'ordre reçu.
 */
export function buildAbilityTiles({abilities, primary = [], deck = null}) {
    const primaries = new Set(primary);
    const weightOf = key => deck?.abilities?.[key]?.copies ?? 0;
    const top = Math.max(0, ...abilities.map(ability => weightOf(ability.key)));
    const advised = new Set(abilities
        .filter(ability => top > 0 && weightOf(ability.key) >= top * ADVISED_ABILITY_RATIO)
        .sort((a, b) => weightOf(b.key) - weightOf(a.key))
        .slice(0, MAX_ADVISED_ABILITIES)
        .map(ability => ability.key));

    return abilities.map(({key, score, assigned}) => {
        const facts = deck?.abilities?.[key];
        const uses = Object.entries(facts?.uses ?? {})
            .sort((a, b) => b[1] - a[1] || ABILITY_USES.indexOf(a[0]) - ABILITY_USES.indexOf(b[0]))
            .slice(0, MAX_TILE_EXAMPLES)
            .map(([use]) => use);
        const modifier = abilityModifier(score);

        return {
            key,
            score,
            before: score - assigned,
            assigned,
            modifier,
            modifierBefore: abilityModifier(score - assigned),
            nextModifier: modifier + 1,
            // Une valeur impaire est à un point du palier, une valeur paire à deux.
            pointsToNext: Math.abs(score % 2) === 1 ? 1 : 2,
            primary: primaries.has(key),
            advised: advised.has(key),
            hasDeck: Boolean(deck?.distinct),
            cards: facts?.cards ?? 0,
            copies: facts?.copies ?? 0,
            total: deck?.copies ?? 0,
            uses,
            names: (facts?.names ?? []).slice(0, MAX_TILE_EXAMPLES)
        };
    });
}
