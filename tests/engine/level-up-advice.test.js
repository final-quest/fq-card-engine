import {describe, expect, it} from "vitest";
import {
    abilityModifier,
    ADVISED_ABILITY_RATIO,
    ADVISED_CARDS_PER_TURN,
    buildAbilityTiles,
    buildStatTiles,
    LEVEL_UP_STATS,
    MAX_ADVISED_ABILITIES,
    MAX_TILE_EXAMPLES,
    RARE_POOL_SIZE,
    statOfItem,
    summarizeDeck
} from "../../src/domain/engine/shared/level-up-advice.js";

/**
 * Conseils de montée de niveau (`src/domain/engine/shared/level-up-advice.js`).
 *
 * Toutes les cartes et tous les pools de ces tests sont FABRIQUÉS : ce qui est
 * verrouillé ici est la lecture (quel champ dit quoi, quel objet va sous quelle
 * tuile), jamais le contenu ni l'équilibrage des vraies cartes. Les seuils de
 * conseil sont lus sur leurs constantes, pour pouvoir bouger sans casser la
 * suite.
 */

/** Un objet de statistique : un effet, un changement. */
function statItem(key, value = 1) {
    return {effects: [{system: {changes: [{key, value, type: "add"}]}}]};
}

/** Une carte et ses choix. */
function card(name, ...choices) {
    return {name, system: {fq: {choices}}};
}

/** Une entrée de deck. */
function entry(name, copies, ...choices) {
    return {card: card(name, ...choices), copies};
}

describe("statOfItem", () => {
    it("reconnaît chaque statistique à la clé de son changement", () => {
        for (const [stat, definition] of Object.entries(LEVEL_UP_STATS)) {
            expect(statOfItem(statItem(definition.effectKey))).toEqual({stat, amount: 1});
        }
    });

    it("rend le montant brut du changement : le déplacement se compte en pieds", () => {
        expect(statOfItem(statItem(LEVEL_UP_STATS.moving.effectKey, 5))).toEqual({stat: "moving", amount: 5});
    });

    it("lit aussi les changements posés à la racine de l'effet", () => {
        const item = {effects: [{changes: [{key: "system.fq.mana.max", value: "1"}]}]};
        expect(statOfItem(item)).toEqual({stat: "mana", amount: 1});
    });

    it("écarte un objet à plusieurs changements, comme les stats de départ d'une classe", () => {
        const item = {
            effects: [{
                system: {
                    changes: [
                        {key: "system.fq.action.max", value: 2},
                        {key: "system.fq.mana.max", value: 4}
                    ]
                }
            }]
        };
        expect(statOfItem(item)).toBeNull();
    });

    it("écarte une clé inconnue, un montant négatif et un objet sans effet", () => {
        expect(statOfItem(statItem("system.attributes.hp.max"))).toBeNull();
        expect(statOfItem(statItem("system.fq.mana.max", -1))).toBeNull();
        expect(statOfItem({effects: []})).toBeNull();
        expect(statOfItem(undefined)).toBeNull();
    });
});

describe("summarizeDeck", () => {
    it("compte les cartes distinctes et leurs exemplaires", () => {
        const summary = summarizeDeck([entry("A", 6, {}), entry("B", 1, {})]);
        expect(summary.distinct).toBe(2);
        expect(summary.copies).toBe(7);
    });

    it("tient un deck vide ou absent pour un deck sans carte", () => {
        expect(summarizeDeck([]).distinct).toBe(0);
        expect(summarizeDeck(undefined).copies).toBe(0);
        expect(summarizeDeck([]).action.average).toBeNull();
    });

    it("lit un coût en mana au signe, formule comprise, et ignore gains et zéros", () => {
        const summary = summarizeDeck([
            entry("Coût", 2, {mana: "-1"}),
            entry("Formule", 1, {mana: "-2+@int"}),
            entry("Gain", 1, {mana: "1"}),
            entry("Zéro", 1, {mana: "0"}),
            entry("Vide", 1, {mana: ""})
        ]);
        expect(summary.mana).toEqual({cards: 2, copies: 3});
    });

    it("compte une carte dès qu'un seul de ses choix coûte du mana", () => {
        const summary = summarizeDeck([entry("Deux modes", 1, {mana: ""}, {mana: "-1"})]);
        expect(summary.mana.cards).toBe(1);
    });

    it("sépare les cartes qui dépensent du zèle de celles qui en rapportent, en cartes et en exemplaires", () => {
        const summary = summarizeDeck([
            entry("Générateur", 3, {zeal: "1"}),
            entry("Consommateur", 1, {zeal: "-2"}),
            entry("Les deux", 2, {zeal: "1"}, {zeal: "-X"}),
            entry("Neutre", 1, {zeal: ""})
        ]);
        expect(summary.zeal).toEqual({spenders: {cards: 2, copies: 3}, earners: {cards: 2, copies: 5}});
    });

    it("moyenne le coût en points d'action sur les exemplaires, hors formules et cartes gratuites", () => {
        const summary = summarizeDeck([
            entry("Petite", 3, {action: "-2"}),
            entry("Grosse", 1, {action: "-10"}),
            entry("Formule", 4, {action: "-8+@cha"}),
            entry("Gratuite", 4, {action: ""})
        ]);
        expect(summary.action.average).toBe(4);
    });

    it("ne retient comme carte de contact que celle dont toutes les portées valent une case", () => {
        const summary = summarizeDeck([
            entry("Contact", 2, {maxReach: "1"}),
            entry("Contact ou soi", 1, {maxReach: "1"}, {maxReach: "0"}),
            entry("Distance", 1, {maxReach: "6"}),
            entry("Mixte", 1, {maxReach: "1"}, {maxReach: "6"}),
            entry("Formule", 1, {maxReach: "7+@dex"}),
            entry("Sur soi", 1, {maxReach: ""})
        ]);
        expect(summary.contact).toEqual({cards: 2, copies: 3});
    });

    it("compte les cartes de dégâts ou de soin, en cartes et en exemplaires", () => {
        const summary = summarizeDeck([
            entry("Frappe", 4, {damage: "2[fire]"}),
            entry("Soin", 1, {heal: "@wis"}),
            entry("Utilitaire", 2, {damage: "", heal: ""})
        ]);
        expect(summary.strikes).toEqual({cards: 2, copies: 5});
    });

    describe("caractéristiques", () => {
        it("range chaque citation sous l'usage du champ qui la porte", () => {
            const summary = summarizeDeck([
                entry("Frappe", 6, {damage: "(2 + ceil(@str/3))[bludgeoning]"}),
                entry("Tir", 1, {damage: "@dex", maxReach: "7+@dex"}),
                entry("Aura", 1, {
                    applyEffectsFormulas: [{
                        effects: [{data: [{changes: [{value: "+@wis"}], duration: {value: "@wis"}}]}]
                    }]
                }),
                entry("Invocation", 1, {minions: [{data: {hp: "10+@cha", damageBonus: "@cha"}}]}),
                entry("Rejouable", 1, {replayable: "@wis"})
            ]);

            expect(summary.abilities.str).toMatchObject({cards: 1, copies: 6, uses: {damage: 6}});
            expect(summary.abilities.dex).toMatchObject({cards: 1, uses: {damage: 1, reach: 1}});
            expect(summary.abilities.wis).toMatchObject({cards: 2, uses: {effects: 1, replay: 1}});
            expect(summary.abilities.cha).toMatchObject({cards: 1, uses: {minions: 1}});
            expect(summary.abilities.int).toMatchObject({cards: 0, copies: 0, uses: {}});
        });

        it("garde le nom des cartes qui citent une caractéristique, dans l'ordre du deck à égalité", () => {
            const summary = summarizeDeck([entry("FQCARDTITLE.A", 1, {damage: "@str"}), entry("B", 1, {heal: "@str"})]);
            expect(summary.abilities.str.names).toEqual(["FQCARDTITLE.A", "B"]);
        });

        it("cite d'abord les cartes dont le deck a le plus d'exemplaires", () => {
            const summary = summarizeDeck([
                entry("Unique", 1, {damage: "@str"}),
                entry("Triple", 3, {damage: "@str"}),
                entry("Double", 2, {heal: "@str"})
            ]);
            expect(summary.abilities.str.names).toEqual(["Triple", "Double", "Unique"]);
        });

        it("pèse les usages au nombre d'exemplaires", () => {
            const summary = summarizeDeck([
                entry("Soins", 1, {heal: "@wis"}),
                entry("Soins bis", 1, {heal: "2*@wis"}),
                entry("Effet", 4, {applyEffectsFormulas: [{formula: "@wis"}]})
            ]);
            expect(summary.abilities.wis.uses).toEqual({heal: 2, effects: 4});
        });

        it("ne compte qu'une fois une carte qui cite la caractéristique dans plusieurs choix", () => {
            const summary = summarizeDeck([entry("Deux modes", 2, {damage: "@str"}, {damage: "2*@str"})]);
            expect(summary.abilities.str).toMatchObject({cards: 1, copies: 2, uses: {damage: 2}});
        });

        it("compte le jet d'attaque sur une caractéristique du lanceur", () => {
            const summary = summarizeDeck([
                entry("Attaque", 1, {hitType: "attack", hitSource: "ability", hitAbility: "str"})
            ]);
            expect(summary.abilities.str.uses).toEqual({hit: 1});
        });

        it("ignore la caractéristique de sauvegarde, qui est celle de la cible", () => {
            const summary = summarizeDeck([
                entry("Sauvegarde", 1, {hitType: "save", hitSource: "ability", hitAbility: "", saveAbility: "con"})
            ]);
            expect(summary.abilities.con.cards).toBe(0);
        });

        it("ignore une caractéristique d'attaque sans jet, ou lue sur l'arme", () => {
            const summary = summarizeDeck([
                entry("Sans jet", 1, {hitType: "none", hitSource: "ability", hitAbility: "str"}),
                entry("Arme", 1, {hitType: "attack", hitSource: "@wpnM", hitAbility: "str"})
            ]);
            expect(summary.abilities.str.cards).toBe(0);
        });

        it("ne lit ni les scripts ni les textes", () => {
            const summary = summarizeDeck([
                entry("Script", 1, {xvalue: "SCRIPT:actor.system.abilities.str.mod + '@str'"}),
                entry("Message", 1, {messages: [{key: "X", arg: "@str"}], name: "@str"}),
                entry("Script libre", 1, {executeEval: "return '@str';"})
            ]);
            expect(summary.abilities.str.cards).toBe(0);
        });

        it("borne le jeton : @int ne se reconnaît pas dans un jeton plus long", () => {
            const summary = summarizeDeck([entry("Autre jeton", 1, {damage: "@intensity + @strength"})]);
            expect(summary.abilities.int.cards).toBe(0);
            expect(summary.abilities.str.cards).toBe(0);
        });
    });
});

describe("buildStatTiles", () => {
    /** Un objet du pool. */
    const poolItem = (uuid, stat, level, amount = 1) => ({uuid, stat, level, amount, img: `${stat}.webp`});

    /** Une ligne proposée par dnd5e. */
    const row = (uuid, {checked = false, disabled = false} = {}) => ({uuid, checked, disabled});

    const pool = [
        poolItem("action-1", "action", 1),
        poolItem("action-2", "action", 1),
        poolItem("action-3", "action", 2),
        poolItem("action-4", "action", 5),
        poolItem("mana-1", "mana", 1),
        poolItem("mana-2", "mana", 4),
        poolItem("pick-1", "pick", 3),
        poolItem("moving-1", "moving", 1, 5)
    ];

    /** Les tuiles, indexées par statistique. */
    function tilesFor(params) {
        const tiles = buildStatTiles({
            pool, level: 2, slots: {current: 0, max: 2}, values: {}, eligible: [], ...params
        });
        return Object.fromEntries(tiles.map(tile => [tile.stat, tile]));
    }

    it("rend une tuile par statistique, celles que la classe ne monte pas en dernier", () => {
        const tiles = buildStatTiles({pool, level: 2, slots: {current: 0, max: 2}, values: {}, eligible: []});
        expect(tiles.map(tile => tile.stat).sort()).toEqual(Object.keys(LEVEL_UP_STATS).sort());

        const closedFrom = tiles.findIndex(tile => tile.closed);
        expect(tiles.slice(closedFrom).every(tile => tile.closed)).toBe(true);
        expect(tiles.filter(tile => tile.closed).map(tile => tile.stat).sort())
            .toEqual(["critical", "evasion", "hand", "zeal"]);
    });

    it("propose le premier objet libre à l'ajout et le dernier coché au retrait", () => {
        const {action} = tilesFor({
            eligible: [row("action-1", {checked: true}), row("action-2", {checked: true}), row("action-3")],
            slots: {current: 2, max: 3}
        });
        expect(action.selected).toBe(2);
        expect(action.addUuid).toBe("action-3");
        expect(action.removeUuid).toBe("action-2");
    });

    it("ne propose plus d'ajout quand tous les points du niveau sont pris", () => {
        const {action, mana} = tilesFor({
            eligible: [row("action-1", {checked: true}), row("action-2", {checked: true}), row("mana-1")],
            slots: {current: 2, max: 2}
        });
        expect(mana.addUuid).toBeNull();
        expect(action.addUuid).toBeNull();
        expect(action.removeUuid).toBe("action-2");
    });

    it("ne propose pas un objet que dnd5e a désactivé", () => {
        const {mana} = tilesFor({eligible: [row("mana-1", {disabled: true})]});
        expect(mana.addUuid).toBeNull();
    });

    it("affiche la valeur avant et après les points du niveau", () => {
        const {action} = tilesFor({
            eligible: [row("action-1", {checked: true}), row("action-2", {checked: true}), row("action-3")],
            values: {action: 14}
        });
        expect(action.before).toBe(12);
        expect(action.after).toBe(14);
    });

    it("convertit le déplacement en cases", () => {
        const {moving} = tilesFor({eligible: [row("moving-1", {checked: true})], values: {moving: 35}});
        expect(moving.before).toBe(6);
        expect(moving.after).toBe(7);
    });

    it("compte ce qui reste à prendre : les objets libres et ceux des niveaux à venir", () => {
        const {action} = tilesFor({eligible: [row("action-1"), row("action-2", {checked: true}), row("action-3")]});
        expect(action.total).toBe(4);
        expect(action.free).toBe(2);
        expect(action.left).toBe(3);
        expect(action.nextLevel).toBeNull();
    });

    it("annonce le niveau du prochain objet quand aucun n'est libre", () => {
        const {pick, mana} = tilesFor({eligible: [row("mana-1", {checked: true})]});
        expect(pick).toMatchObject({free: 0, left: 1, nextLevel: 3});
        expect(mana).toMatchObject({free: 0, left: 1, nextLevel: 4});
    });

    it("n'annonce rien quand la statistique est épuisée", () => {
        const {mana} = tilesFor({level: 6, eligible: []});
        expect(mana).toMatchObject({free: 0, left: 0, nextLevel: null, closed: false});
    });

    it("marque rare une statistique dont le pool est court", () => {
        const many = Array.from({length: RARE_POOL_SIZE + 1}, (_, index) => poolItem(`zeal-${index}`, "zeal", 1));
        const tiles = Object.fromEntries(buildStatTiles({
            pool: [...pool, ...many], level: 2, slots: {current: 0, max: 2}, values: {}, eligible: []
        }).map(tile => [tile.stat, tile]));

        expect(tiles.pick.rare).toBe(true);
        expect(tiles.zeal.rare).toBe(false);
        expect(tiles.critical.rare).toBe(false);
    });

    describe("mise en avant", () => {
        it("met la pioche en tête quand un de ses points est offert à ce niveau", () => {
            const tiles = buildStatTiles({
                pool, level: 3, slots: {current: 0, max: 3}, values: {},
                eligible: [row("action-1"), row("mana-1"), row("pick-1")]
            });

            expect(tiles[0]).toMatchObject({
                stat: "pick", spotlight: true, spotlightKey: LEVEL_UP_STATS.pick.spotlightKey
            });
            expect(tiles.filter(tile => tile.spotlight).map(tile => tile.stat)).toEqual(["pick"]);
        });

        it("la garde en avant quand les points du niveau sont déjà répartis ailleurs", () => {
            const {pick} = tilesFor({
                level: 3, slots: {current: 3, max: 3},
                eligible: [row("action-1", {checked: true}), row("action-2", {checked: true}),
                    row("mana-1", {checked: true}), row("pick-1")]
            });
            expect(pick).toMatchObject({spotlight: true, addUuid: null});
        });

        it("ne la met plus en avant une fois prise, ni avant son niveau", () => {
            const taken = tilesFor({level: 3, slots: {current: 1, max: 3}, eligible: [row("pick-1", {checked: true})]});
            const early = tilesFor({level: 2, eligible: [row("action-1")]});

            expect(taken.pick.spotlight).toBe(false);
            expect(early.pick.spotlight).toBe(false);
        });

        it("ne met jamais en avant une statistique sans clé de mise en avant", () => {
            const tiles = tilesFor({eligible: [row("action-1"), row("mana-1"), row("moving-1")]});
            const plain = Object.entries(LEVEL_UP_STATS)
                .filter(([, definition]) => !definition.spotlightKey)
                .map(([stat]) => stat);
            expect(plain.some(stat => tiles[stat].spotlight)).toBe(false);
        });
    });

    describe("conseil tiré du deck", () => {
        const manaDeck = summarizeDeck([entry("A", 3, {mana: "-1"}), entry("B", 1, {mana: ""})]);

        it("conseille le mana quand la moitié du deck en coûte, et dit pourquoi", () => {
            const {mana} = tilesFor({eligible: [row("mana-1")], deck: manaDeck});
            expect(mana.advised).toBe(true);
            // Trois exemplaires sur quatre : le deck en contient ce que le joueur pioche.
            expect(mana.reason).toEqual({key: "FQCARDENGINE.LevelUpReasonMana", data: {count: 3, total: 4}});
        });

        it("garde la raison mais retire le conseil quand il n'y a plus de point à prendre", () => {
            const {mana} = tilesFor({eligible: [row("mana-1", {checked: true})], deck: manaDeck});
            expect(mana.advised).toBe(false);
            expect(mana.reason?.key).toBe("FQCARDENGINE.LevelUpReasonMana");
        });

        it("ne conseille pas le mana à un deck qui en coûte peu", () => {
            const deck = summarizeDeck([entry("A", 1, {mana: "-1"}), entry("B", 5, {mana: ""})]);
            expect(tilesFor({eligible: [row("mana-1")], deck}).mana.advised).toBe(false);
        });

        it("dit qu'aucune carte ne coûte de mana", () => {
            const deck = summarizeDeck([entry("A", 1, {mana: ""})]);
            expect(tilesFor({eligible: [row("mana-1")], deck}).mana.reason?.key)
                .toBe("FQCARDENGINE.LevelUpReasonManaNone");
        });

        it("conseille les points d'action quand un tour ne paie pas assez de cartes moyennes", () => {
            const deck = summarizeDeck([entry("A", 1, {action: "-6"})]);
            const short = 6 * ADVISED_CARDS_PER_TURN - 1;
            const enough = 6 * ADVISED_CARDS_PER_TURN;

            expect(tilesFor({eligible: [row("action-1")], deck, values: {action: short}}).action.advised).toBe(true);
            expect(tilesFor({eligible: [row("action-1")], deck, values: {action: enough}}).action.advised).toBe(false);
        });

        it("conseille le déplacement à un deck de contact", () => {
            const deck = summarizeDeck([entry("A", 2, {maxReach: "1"}), entry("B", 1, {maxReach: "6"})]);
            const {moving} = tilesFor({eligible: [row("moving-1")], deck});
            expect(moving.advised).toBe(true);
            expect(moving.reason).toEqual({key: "FQCARDENGINE.LevelUpReasonMoving", data: {count: 2, total: 3}});
        });

        it("montre le fait sans conseiller pour le zèle et le critique", () => {
            const deck = summarizeDeck([entry("A", 2, {zeal: "-1", damage: "3"}), entry("B", 1, {zeal: "1"})]);
            const zealPool = [...pool, poolItem("zeal-1", "zeal", 1), poolItem("critical-1", "critical", 1)];
            const tiles = Object.fromEntries(buildStatTiles({
                pool: zealPool, level: 2, slots: {current: 0, max: 2}, values: {},
                eligible: [row("zeal-1"), row("critical-1")], deck
            }).map(tile => [tile.stat, tile]));

            expect(tiles.zeal).toMatchObject({advised: false, reason: {data: {spenders: 2, earners: 1}}});
            expect(tiles.critical).toMatchObject({advised: false, reason: {data: {count: 2, total: 3}}});
        });

        it("ne donne ni raison ni conseil sans deck", () => {
            const tiles = tilesFor({eligible: [row("mana-1"), row("action-1")], deck: null});
            expect(Object.values(tiles).every(tile => tile.reason === null && !tile.advised)).toBe(true);
        });
    });
});

describe("abilityModifier", () => {
    it("suit le barème dnd5e, valeurs basses comprises", () => {
        expect([8, 9, 10, 11, 15, 16, 20].map(abilityModifier)).toEqual([-1, -1, 0, 0, 2, 3, 5]);
    });
});

describe("buildAbilityTiles", () => {
    const abilities = [
        {key: "str", score: 15, assigned: 0},
        {key: "dex", score: 16, assigned: 1},
        {key: "con", score: 12, assigned: 0},
        {key: "wis", score: 8, assigned: 0}
    ];

    /** Les tuiles, indexées par caractéristique. */
    function tilesFor(params = {}) {
        return Object.fromEntries(buildAbilityTiles({abilities, ...params}).map(tile => [tile.key, tile]));
    }

    it("garde l'ordre des caractéristiques reçues", () => {
        expect(buildAbilityTiles({abilities}).map(tile => tile.key)).toEqual(["str", "dex", "con", "wis"]);
    });

    it("dit combien de points manquent avant que le modificateur monte", () => {
        const tiles = tilesFor();
        expect(tiles.str).toMatchObject({modifier: 2, nextModifier: 3, pointsToNext: 1});
        expect(tiles.con).toMatchObject({modifier: 1, nextModifier: 2, pointsToNext: 2});
        expect(tiles.wis).toMatchObject({modifier: -1, nextModifier: 0, pointsToNext: 2});
    });

    it("retrouve la valeur et le modificateur d'avant les points du niveau", () => {
        expect(tilesFor().dex).toMatchObject({score: 16, before: 15, assigned: 1, modifier: 3, modifierBefore: 2});
    });

    it("marque les caractéristiques principales de la classe", () => {
        const tiles = tilesFor({primary: new Set(["str", "dex"])});
        expect([tiles.str.primary, tiles.dex.primary, tiles.con.primary]).toEqual([true, true, false]);
    });

    it("conseille la caractéristique la plus utilisée du deck, et celles au coude à coude", () => {
        const deck = summarizeDeck([
            entry("A", 8, {damage: "@str"}),
            entry("B", Math.ceil(8 * ADVISED_ABILITY_RATIO), {damage: "@dex"}),
            entry("C", 1, {heal: "@con"})
        ]);
        const tiles = tilesFor({deck});
        expect([tiles.str.advised, tiles.dex.advised, tiles.con.advised, tiles.wis.advised])
            .toEqual([true, true, false, false]);
    });

    it("ne conseille jamais plus de caractéristiques que le plafond", () => {
        const deck = summarizeDeck(abilities.map(({key}) => entry(key, 4, {damage: `@${key}`})));
        const advised = buildAbilityTiles({abilities, deck}).filter(tile => tile.advised);
        expect(advised).toHaveLength(MAX_ADVISED_ABILITIES);
    });

    it("ne conseille rien sans deck, ni quand aucune carte ne cite de caractéristique", () => {
        expect(Object.values(tilesFor()).some(tile => tile.advised)).toBe(false);
        expect(Object.values(tilesFor()).every(tile => !tile.hasDeck)).toBe(true);

        const deck = summarizeDeck([entry("A", 3, {damage: "4"})]);
        const tiles = tilesFor({deck});
        expect(Object.values(tiles).some(tile => tile.advised)).toBe(false);
        expect(tiles.str).toMatchObject({hasDeck: true, cards: 0, copies: 0, total: 3});
    });

    it("donne les usages du plus fréquent au plus rare, et quelques cartes en exemple", () => {
        const cards = Array.from({length: MAX_TILE_EXAMPLES + 2}, (_, index) =>
            entry(`Frappe ${index}`, 1, {damage: "@str"}));
        const deck = summarizeDeck([...cards, entry("Portée", 1, {maxReach: "1+@str", heal: "@str"})]);
        const {str} = tilesFor({deck});

        expect(str.cards).toBe(MAX_TILE_EXAMPLES + 3);
        expect(str.copies).toBe(MAX_TILE_EXAMPLES + 3);
        expect(str.total).toBe(MAX_TILE_EXAMPLES + 3);
        expect(str.uses[0]).toBe("damage");
        expect(str.uses).toEqual(["damage", "heal", "reach"]);
        expect(str.names).toHaveLength(MAX_TILE_EXAMPLES);
    });
});
