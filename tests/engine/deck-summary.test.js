import {describe, expect, it} from "vitest";
import {
    ACTION_BUCKETS, DECK_ROLES, readAmount, rolesOf, summarizeDeck, VARIABLE_COST
} from "../../src/domain/engine/shared/deck-summary.js";

/**
 * Le résumé d'un deck (`src/domain/engine/shared/deck-summary.js`) : la courbe
 * des coûts en points d'action, le mana, le zèle et les rôles, comptés sur les
 * exemplaires. Les cartes sont des littéraux fabriqués ici — aucune donnée
 * d'équilibrage réelle n'est assertée.
 */

/** Une carte de deck, réduite à son nom et à son premier choix. */
function card(name, choice = {}, ...others) {
    return {name, system: {fq: {choices: [choice, ...others]}}};
}

/** Le compte de chaque tranche de la courbe, par clé. */
function curveOf(summary) {
    return Object.fromEntries(summary.action.buckets.map(bucket => [bucket.key, bucket.count]));
}

/** Le compte de chaque rôle, par clé. */
function rolesCount(summary) {
    return Object.fromEntries(summary.roles.map(role => [role.key, role.count]));
}

describe("readAmount — lecture d'un montant de carte", () => {
    it.each([
        ["", {known: true, value: 0, negative: false}],
        [null, {known: true, value: 0, negative: false}],
        [undefined, {known: true, value: 0, negative: false}],
        ["   ", {known: true, value: 0, negative: false}],
        ["0", {known: true, value: 0, negative: false}],
        ["-6", {known: true, value: -6, negative: true}],
        [" -6 ", {known: true, value: -6, negative: true}],
        [-6, {known: true, value: -6, negative: true}],
        ["3", {known: true, value: 3, negative: false}],
        ["+2", {known: true, value: 2, negative: false}]
    ])("un montant écrit en nombre est connu : %j", (raw, expected) => {
        expect(readAmount(raw)).toEqual(expected);
    });

    it.each([
        ["-XXX", true],
        ["-(2*XXX)", true],
        ["-6+@con", true],
        ["  -(YYY)", true],
        ["XXX", false],
        ["+XXX", false],
        ["2*XXX", false],
        ["1d2", false],
        ["min(3,@wis)", false]
    ])("un montant qui n'est pas un nombre n'a pas de valeur, seul son signe de tête dit s'il coûte : %j", (raw, negative) => {
        expect(readAmount(raw)).toEqual({known: false, value: 0, negative});
    });
});

describe("rolesOf — ce que fait un choix de carte", () => {
    it("une carte qui inflige des dégâts tient le rôle « dégâts »", () => {
        expect(rolesOf({damage: "1d6[fire]"})).toEqual(["damage"]);
    });

    it("une carte qui soigne, qui pioche ou qui invoque tient ce rôle", () => {
        expect(rolesOf({heal: "1d4"})).toEqual(["heal"]);
        expect(rolesOf({draw: "1"})).toEqual(["draw"]);
        expect(rolesOf({minions: [{name: "Loup"}]})).toEqual(["summon"]);
    });

    it("une carte qui fait plusieurs choses tient plusieurs rôles, dans l'ordre de lecture", () => {
        expect(rolesOf({draw: "1", damage: "1d6", heal: "2"})).toEqual(["damage", "heal", "draw"]);
    });

    it("une carte qui n'inflige, ne soigne, ne pioche ni n'invoque rien est un « effet »", () => {
        expect(rolesOf({})).toEqual(["effect"]);
        expect(rolesOf({damage: "", heal: "", draw: "", minions: []})).toEqual(["effect"]);
    });

    it("un champ à zéro ne dit rien", () => {
        expect(rolesOf({damage: "0", draw: " 0 "})).toEqual(["effect"]);
    });

    it("« réactive » s'ajoute aux autres rôles, sans les remplacer", () => {
        expect(rolesOf({damage: "1d6", reactive: true})).toEqual(["damage", "reactive"]);
        expect(rolesOf({reactive: true})).toEqual(["effect", "reactive"]);
    });

    it("ne rend que des rôles connus", () => {
        const all = rolesOf({damage: "1", heal: "1", draw: "1", minions: [{}], reactive: true});
        expect(all.every(role => DECK_ROLES.includes(role))).toBe(true);
    });
});

describe("summarizeDeck — la courbe des coûts en points d'action", () => {
    it("porte toutes les tranches, dans l'ordre, même sur un deck vide", () => {
        const summary = summarizeDeck([]);

        expect(summary.total).toBe(0);
        expect(summary.action.buckets.map(bucket => bucket.key)).toEqual(["0", "1-3", "4-6", "7-9", "10-12", "13+", "X"]);
        expect(summary.action.buckets.map(bucket => bucket.label)).toEqual(ACTION_BUCKETS.map(bucket => bucket.label));
        expect(summary.action.buckets.every(bucket => bucket.count === 0 && bucket.cards.length === 0)).toBe(true);
    });

    it.each([
        ["-1", "1-3"], ["-3", "1-3"], ["-4", "4-6"], ["-6", "4-6"], ["-7", "7-9"], ["-9", "7-9"],
        ["-10", "10-12"], ["-12", "10-12"], ["-13", "13+"], ["-16", "13+"], ["-40", "13+"]
    ])("un coût de %s tombe dans la tranche %s", (action, key) => {
        const curve = curveOf(summarizeDeck([card("A", {action})]));

        expect(curve[key]).toBe(1);
        expect(Object.values(curve).reduce((sum, count) => sum + count, 0)).toBe(1);
    });

    it.each([["-0.5", "1-3"], ["-3.5", "4-6"], ["-12.5", "13+"]])(
        "un coût à virgule de %s tombe dans la tranche du dessus, %s, au lieu de n'en trouver aucune", (action, key) => {
            const curve = curveOf(summarizeDeck([card("A", {action})]));

            expect(curve[key]).toBe(1);
            expect(Object.values(curve).reduce((sum, count) => sum + count, 0)).toBe(1);
        });

    it("une carte sans coût, à coût nul, ou qui REND des points d'action est à 0", () => {
        const summary = summarizeDeck([card("A", {action: ""}), card("B", {action: "0"}), card("C", {action: "6"}), card("D", {})]);

        expect(curveOf(summary)["0"]).toBe(4);
        expect(summary.action.average).toBe(0);
    });

    it("un coût variable a sa propre tranche", () => {
        const summary = summarizeDeck([card("A", {action: "-XXX"}), card("B", {action: "-(4+3*XXX)"}), card("C", {action: "-6+@con"})]);

        expect(curveOf(summary)[VARIABLE_COST]).toBe(3);
    });

    it("un GAIN variable de points d'action ne coûte rien : il est à 0, pas parmi les coûts variables", () => {
        const curve = curveOf(summarizeDeck([card("A", {action: "XXX"}), card("B", {action: "2*XXX"})]));

        expect(curve["0"]).toBe(2);
        expect(curve[VARIABLE_COST]).toBe(0);
    });

    it("chaque exemplaire compte : une carte présente trois fois compte trois fois", () => {
        const copy = card("Trait de feu", {action: "-6"});

        const summary = summarizeDeck([copy, copy, copy, card("Autre", {action: "-2"})]);

        expect(summary.total).toBe(4);
        expect(curveOf(summary)["4-6"]).toBe(3);
        expect(summary.action.buckets.find(bucket => bucket.key === "4-6").cards).toEqual([{name: "Trait de feu", count: 3}]);
    });

    it("la moyenne porte sur les coûts connus, cartes gratuites comprises, et laisse les coûts variables de côté", () => {
        const summary = summarizeDeck([
            card("A", {action: "-6"}), card("B", {action: "-3"}), card("C", {action: ""}), card("D", {action: "-XXX"})
        ]);

        expect(summary.action.average).toBe(3);
    });

    it("sans aucun coût connu, il n'y a pas de moyenne", () => {
        expect(summarizeDeck([]).action.average).toBeNull();
        expect(summarizeDeck([card("A", {action: "-XXX"})]).action.average).toBeNull();
    });

    it("les cartes d'une tranche sont listées des plus présentes aux moins présentes, puis par nom", () => {
        const summary = summarizeDeck([
            card("Zéphyr", {action: "-2"}), card("Braise", {action: "-2"}),
            card("Onde", {action: "-3"}), card("Onde", {action: "-3"})
        ]);

        expect(summary.action.buckets.find(bucket => bucket.key === "1-3").cards).toEqual([
            {name: "Onde", count: 2}, {name: "Braise", count: 1}, {name: "Zéphyr", count: 1}
        ]);
    });
});

describe("summarizeDeck — le mana et le zèle", () => {
    it("compte les cartes qui coûtent du mana, et ce qu'il faudrait pour les jouer toutes une fois", () => {
        const summary = summarizeDeck([
            card("A", {mana: "-2"}), card("A", {mana: "-2"}), card("B", {mana: "-1"}), card("C", {mana: ""}), card("D", {mana: "0"})
        ]);

        expect(summary.mana).toEqual({cards: 3, total: 5, variable: 0});
    });

    it("une carte qui REND du mana n'en coûte pas", () => {
        expect(summarizeDeck([card("A", {mana: "2"}), card("B", {mana: "+1"}), card("C", {mana: "XXX"})]).mana)
            .toEqual({cards: 0, total: 0, variable: 0});
    });

    it("un coût de mana variable compte sa carte, sans rien ajouter au total", () => {
        expect(summarizeDeck([card("A", {mana: "-XXX"}), card("B", {mana: "-3"})]).mana)
            .toEqual({cards: 2, total: 3, variable: 1});
    });

    it("sépare les cartes qui donnent du zèle de celles qui en coûtent", () => {
        const summary = summarizeDeck([
            card("A", {zeal: "1"}), card("B", {zeal: "+2"}), card("C", {zeal: "-1"}), card("D", {zeal: ""}), card("E", {zeal: "0"})
        ]);

        expect(summary.zeal).toEqual({gives: 2, costs: 1});
    });

    it("un zèle variable se range par son signe de tête", () => {
        const summary = summarizeDeck([
            card("A", {zeal: "-(XXX)"}), card("B", {zeal: "-XXX"}), card("C", {zeal: "+XXX"}), card("D", {zeal: "1d2"})
        ]);

        expect(summary.zeal).toEqual({gives: 2, costs: 2});
    });
});

describe("summarizeDeck — les rôles", () => {
    it("porte tous les rôles, dans l'ordre, un rôle absent restant à 0", () => {
        const summary = summarizeDeck([card("A", {damage: "1d6"})]);

        expect(summary.roles.map(role => role.key)).toEqual([...DECK_ROLES]);
        expect(rolesCount(summary)).toEqual({damage: 1, heal: 0, effect: 0, draw: 0, summon: 0, reactive: 0});
    });

    it("une carte à deux rôles compte dans les deux", () => {
        const summary = summarizeDeck([card("Main brûlante", {damage: "1d6", draw: "1"}), card("Mur", {reactive: true})]);

        expect(rolesCount(summary)).toEqual({damage: 1, heal: 0, effect: 1, draw: 1, summon: 0, reactive: 1});
        expect(summary.roles.find(role => role.key === "draw").cards).toEqual([{name: "Main brûlante", count: 1}]);
    });
});

describe("summarizeDeck — ce qu'il lit d'une carte", () => {
    it("lit le PREMIER choix d'une carte à plusieurs choix, celui que sa face affiche", () => {
        const summary = summarizeDeck([card("Double", {action: "-2", damage: "1d6"}, {action: "-12", heal: "1d6"})]);

        expect(curveOf(summary)["1-3"]).toBe(1);
        expect(curveOf(summary)["10-12"]).toBe(0);
        expect(rolesCount(summary).heal).toBe(0);
    });

    it("nomme les cartes par leur nom localisé", () => {
        const localize = game.i18n.localize;
        game.i18n.localize = key => (key === "FQCARDTITLE.FireBolt" ? "Trait de feu" : key);
        try {
            const summary = summarizeDeck([card("FQCARDTITLE.FireBolt", {action: "-6"})]);

            expect(summary.action.buckets.find(bucket => bucket.key === "4-6").cards).toEqual([{name: "Trait de feu", count: 1}]);
        } finally {
            game.i18n.localize = localize;
        }
    });

    it("une carte sans choix, ou sans données de carte, compte comme une carte gratuite à effet", () => {
        const summary = summarizeDeck([{name: "Nue"}, {name: "Vide", system: {fq: {choices: []}}}]);

        expect(summary.total).toBe(2);
        expect(curveOf(summary)["0"]).toBe(2);
        expect(rolesCount(summary).effect).toBe(2);
        expect(summary.mana.cards).toBe(0);
        expect(summary.zeal).toEqual({gives: 0, costs: 0});
    });

    it("sans cartes, rend un résumé vide plutôt que d'échouer", () => {
        expect(summarizeDeck(undefined).total).toBe(0);
        expect(summarizeDeck(null).total).toBe(0);
    });

    it("accepte tout itérable de cartes", () => {
        const cards = new Set([card("A", {action: "-2"}), card("B", {action: "-2"})]);

        expect(summarizeDeck(cards).total).toBe(2);
    });

    it("la courbe compte autant de cartes que le deck en porte", () => {
        const summary = summarizeDeck([
            card("A", {action: "-2"}), card("B", {action: "-XXX"}), card("C", {}), card("D", {action: "-14"}), {name: "E"}
        ]);

        expect(summary.action.buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(summary.total);
    });
});

describe("ACTION_BUCKETS et DECK_ROLES — les rubriques du résumé", () => {
    it("les tranches se suivent sans trou ni recouvrement, de 0 à l'infini", () => {
        const scale = ACTION_BUCKETS.filter(bucket => bucket.key !== VARIABLE_COST);

        expect(scale[0].min).toBe(0);
        for (let i = 1; i < scale.length; i++) {
            expect(scale[i].min).toBe(scale[i - 1].max + 1);
        }
        expect(scale.at(-1).max).toBe(Infinity);
    });

    it("la tranche des coûts variables est la dernière", () => {
        expect(ACTION_BUCKETS.at(-1).key).toBe(VARIABLE_COST);
    });

    it("les rubriques sont figées", () => {
        expect(Object.isFrozen(ACTION_BUCKETS)).toBe(true);
        expect(ACTION_BUCKETS.every(bucket => Object.isFrozen(bucket))).toBe(true);
        expect(Object.isFrozen(DECK_ROLES)).toBe(true);
    });
});
