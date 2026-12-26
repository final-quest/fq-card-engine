import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import fs from "fs";
import path from "path";
import {basicCard} from "./card-fixtures.js";
import {DECKS_DIR} from "./corpus-helpers.js";

// ─── Mocks requis par tests/decks/play-harness.js (vi.mock est hissé PAR FICHIER,
// voir le commentaire JSDoc en tête de play-harness.js pour la liste canonique) ──
vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));
vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({socket: {executeAsGM: vi.fn()}}));

globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};

const {mountWorld, ensureEngineLoaded, connectHarnessUser, wrapCard} = await import("./play-harness.js");
const {installDeterministicRoll} = await import("./deterministic-roll.js");
const {default: CardReach} = await import("../../src/domain/engine/shared/card-reach.js");
const {default: CardEffect} = await import("../../src/domain/engine/shared/card-effect.js");
const {default: LineOfSight} = await import("../../src/domain/engine/shared/line-of-sight.js");
const {default: TargetingPredicates} = await import("../../src/domain/engine/shared/targeting-predicates.js");

/**
 * PORTÉE D'UNE CARTE — ce que l'aperçu de portée de la main dessine. Elle est
 * chiffrée par les vraies pièces du moteur, sur le personnage du harnais (+2
 * en Dextérité, aucun bonus de portée, 10 points de mana), posé en (5,5) sur
 * une grille de 5 px : la case (1,1).
 */

/**
 * Monte le monde et y branche le joueur.
 *
 * @param {object}   [options]            - Les variations du monde.
 * @param {object}   [options.fq]         - Les réserves `system.fq` du personnage à surcharger.
 * @param {object[]} [options.tokens]     - Les jetons de la scène.
 * @param {string[]} [options.combatants] - Les ids des jetons combattants : un combat est alors en cours.
 *
 * @returns {void}
 */
function givenWorld({fq = {}, tokens, combatants} = {}) {
    mountWorld({
        character: {system: {fq}},
        ...(tokens ? {canvas: {scene: {tokens}}} : {}),
        ...(combatants ? {combat: {combatants: combatants.map(tokenId => ({tokenId}))}} : {})
    });
    installDeterministicRoll();
    connectHarnessUser();
}

/**
 * Une carte en main, au choix unique fabriqué — sans portée, sauf celle donnée.
 *
 * @param {object} choice - Les champs du choix à surcharger.
 *
 * @returns {object} La carte.
 */
function cardWith(choice) {
    return wrapCard(basicCard({minReach: "", maxReach: "", ...choice}));
}

/**
 * Un jeton de scène, posé par sa case sur la grille de 5 px.
 *
 * @param {string} id        - Son identifiant.
 * @param {number} column    - Sa colonne.
 * @param {number} row       - Sa ligne.
 * @param {object} [more]    - Ses autres champs (acteur, disposition, taille).
 *
 * @returns {object} Le document token factice.
 */
function tokenAt(id, column, row, more = {}) {
    return {id, actorId: `actor-${id}`, x: column * 5, y: row * 5, width: 1, height: 1, disposition: -1, ...more};
}

/** Le jeton du lanceur : le personnage du harnais, case (1,1), côté joueurs. */
const caster = () => tokenAt("caster", 1, 1, {actorId: "world-character", disposition: 1});

const ids = tokens => tokens.map(token => token.id);

describe("CardReach.of — jusqu'où porte une carte", () => {
    let consoleError;

    beforeEach(async () => {
        vi.clearAllMocks();
        await ensureEngineLoaded();
        consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        consoleError.mockRestore();
    });

    describe("portée écrite sur la carte", () => {
        test("deux bornes fixes : rendues telles quelles, avec le type de ciblage du choix", () => {
            givenWorld();

            expect(CardReach.of(cardWith({minReach: "1", maxReach: "8"})))
                .toEqual({min: 1, max: 8, targetType: "Default"});
        });

        test("une portée qui suit une caractéristique est chiffrée sur celle du personnage", () => {
            givenWorld();

            expect(CardReach.of(cardWith({minReach: "1", maxReach: "8+@dex"}))).toMatchObject({min: 1, max: 10});
        });

        test("le bonus de portée du personnage s'ajoute à la portée maximale, pas à la minimale", () => {
            givenWorld({fq: {bonus: {range: 2}}});

            expect(CardReach.of(cardWith({minReach: "3", maxReach: "8"}))).toMatchObject({min: 3, max: 10});
        });

        test.each(["infini", "9999", "999999999"])("portée sans limite (« %s ») : aucune borne haute, bonus ou pas", (unlimited) => {
            givenWorld({fq: {bonus: {range: 2}}});

            expect(CardReach.of(cardWith({minReach: "2", maxReach: unlimited}))).toMatchObject({min: 2, max: Infinity});
        });

        test("portée minimale seule : la carte ne porte pas au-delà de son bonus de portée, comme au jeu", () => {
            givenWorld({fq: {bonus: {range: 1}}});

            expect(CardReach.of(cardWith({minReach: "1", maxReach: ""}))).toMatchObject({min: 1, max: 1});
        });

        test("une carte sans portée vise son lanceur : rien à montrer", () => {
            givenWorld();

            expect(CardReach.of(cardWith({}))).toBeNull();
            expect(CardReach.of(cardWith({targetType: "Skeletons"}))).toBeNull();
            expect(CardReach.of(cardWith({targetType: "Zone"}))).toBeNull();
        });

        test("une zone à portée : c'est jusqu'où elle se pose", () => {
            givenWorld();

            expect(CardReach.of(cardWith({targetType: "Zone", minReach: "0", maxReach: "6"})))
                .toEqual({min: 0, max: 6, targetType: "Zone"});
        });
    });

    describe("ciblages automatiques : leur portée par défaut", () => {
        test("« Adjacent » sans portée : une case, plus le bonus de portée", () => {
            givenWorld();
            expect(CardReach.of(cardWith({targetType: "Adjacent"}))).toEqual({min: 0, max: 1, targetType: "Adjacent"});

            givenWorld({fq: {bonus: {range: 2}}});
            expect(CardReach.of(cardWith({targetType: "Adjacent"}))).toMatchObject({min: 0, max: 3});
        });

        test("« Adjacent » en couronne : ses deux bornes", () => {
            givenWorld();

            expect(CardReach.of(cardWith({targetType: "Adjacent", minReach: "2", maxReach: "5"})))
                .toMatchObject({min: 2, max: 5});
        });

        test.each(["CombatEnemies", "CombatAllies"])("« %s » sans portée : tout le combat", (targetType) => {
            givenWorld({fq: {bonus: {range: 2}}});

            expect(CardReach.of(cardWith({targetType}))).toEqual({min: 0, max: Infinity, targetType});
        });

        test("« Combat » à portée écrite : ses bornes", () => {
            givenWorld();

            expect(CardReach.of(cardWith({targetType: "CombatEnemies", minReach: "1", maxReach: "6"})))
                .toMatchObject({min: 1, max: 6});
        });
    });

    describe("portée qui ne se connaît qu'au jeu", () => {
        test.each([
            [{minReach: "1", maxReach: "1d6"}],
            [{minReach: "d4", maxReach: "8"}],
            [{minReach: "1", maxReach: "XXX", xvalue: "2d4"}],
            [{minReach: "YYY", maxReach: "8", yvalue: "1d4"}]
        ])("tirée aux dés (%j) : pas d'aperçu", (choice) => {
            givenWorld();

            expect(CardReach.of(cardWith(choice))).toBeNull();
            expect(consoleError).not.toHaveBeenCalled();
        });

        test("les dés d'un dégât ne sont pas ceux d'une portée", () => {
            givenWorld();

            expect(CardReach.of(cardWith({minReach: "1", maxReach: "8", damage: "3d8"}))).toMatchObject({min: 1, max: 8});
        });

        test("portée maximale en X que le joueur choisira : du plus près au plus loin qu'elle peut porter", () => {
            givenWorld();

            expect(CardReach.of(cardWith({minReach: "1", maxReach: "XXX", xmin: "2", xmax: "6"})))
                .toMatchObject({min: 1, max: 6});
        });

        test("portée minimale qui recule avec X — la couronne d'Attaque En Cercle : jusqu'à son plus près", () => {
            givenWorld();

            expect(CardReach.of(cardWith({targetType: "Adjacent", minReach: "4-XXX", maxReach: "5", xmax: "3"})))
                .toMatchObject({min: 1, max: 5});
        });

        test("une portée minimale ne descend pas sous zéro", () => {
            givenWorld();

            // Sans borne déclarée, X se choisit jusqu'à 20.
            expect(CardReach.of(cardWith({minReach: "4-XXX", maxReach: "5"}))).toMatchObject({min: 0, max: 5});
        });

        test("un X que la carte calcule elle-même n'est pas choisi : sa valeur du moment", () => {
            givenWorld({fq: {mana: {value: 4}}});

            expect(CardReach.of(cardWith({minReach: "1", maxReach: "XXX", xvalue: "fq.mana.value"})))
                .toMatchObject({min: 1, max: 4});
        });

        test("un X ailleurs sur la carte ne touche pas à sa portée", () => {
            givenWorld();

            expect(CardReach.of(cardWith({minReach: "1", maxReach: "8", damage: "XXXd6", xmax: "3"})))
                .toMatchObject({min: 1, max: 8});
        });
    });

    describe("un aperçu silencieux et sans trace", () => {
        test("la portée est celle du premier choix, celui que la main affiche", () => {
            givenWorld();
            const raw = basicCard({minReach: "1", maxReach: "4"});
            raw.system.fq.choices.push({...raw.system.fq.choices[0], minReach: "1", maxReach: "12"});

            expect(CardReach.of(wrapCard(raw))).toMatchObject({min: 1, max: 4});
        });

        test("la carte n'est pas modifiée, rien n'est publié", () => {
            givenWorld({fq: {bonus: {range: 2}}});
            const card = cardWith({minReach: "1", maxReach: "8+@dex"});
            const before = JSON.stringify(card.system.fq.choices);

            CardReach.of(card);

            expect(JSON.stringify(card.system.fq.choices)).toBe(before);
            expect(ChatMessage.create).not.toHaveBeenCalled();
        });

        test("carte absente ou sans choix : pas d'aperçu", () => {
            givenWorld();

            expect(CardReach.of(undefined)).toBeNull();
            expect(CardReach.of({system: {fq: {choices: []}}})).toBeNull();
            expect(CardReach.of({system: {}})).toBeNull();
        });

        test("une portée illisible ne lève rien : la carte n'a simplement pas d'aperçu", () => {
            givenWorld();
            const broken = vi.spyOn(CardEffect, "replaceCardContentAbilitiesBonus").mockImplementation(() => {
                throw new Error("portée illisible");
            });

            expect(CardReach.of(cardWith({minReach: "1", maxReach: "8"}))).toBeNull();
            expect(consoleError).toHaveBeenCalledTimes(1);
            broken.mockRestore();
        });
    });

    describe("cartes réelles du dépôt", () => {
        const cards = fs.readdirSync(DECKS_DIR)
            .filter(file => file.endsWith(".json"))
            .flatMap(file => JSON.parse(fs.readFileSync(path.join(DECKS_DIR, file), "utf-8")).cards ?? []);

        test("aucune ne fait lever l'aperçu, et chaque portée est bien formée", () => {
            givenWorld();
            let previewed = 0;

            for (const card of cards) {
                const reach = CardReach.of(wrapCard(card));
                if (!reach) {
                    continue;
                }
                previewed++;
                expect(Number.isInteger(reach.min) && reach.min >= 0, card.name).toBe(true);
                expect(reach.max === Infinity || Number.isInteger(reach.max), card.name).toBe(true);
                expect(reach.max, card.name).toBeGreaterThanOrEqual(reach.min);
                expect(typeof reach.targetType, card.name).toBe("string");
            }

            expect(previewed).toBeGreaterThan(0);
            expect(consoleError).not.toHaveBeenCalled();
        });

        test("toute carte à portée écrite a un aperçu, sauf portée tirée aux dés", () => {
            givenWorld();
            const written = cards.filter(card => {
                const choice = card.system.fq.choices[0];
                return choice && (choice.minReach || choice.maxReach)
                    && !/\d*d\d+/i.test(`${choice.minReach} ${choice.maxReach} ${choice.xvalue} ${choice.yvalue}`);
            });

            expect(written.length).toBeGreaterThan(0);
            written.forEach(card => expect(CardReach.of(wrapCard(card)), card.name).not.toBeNull());
        });
    });
});

describe("CardReach.targets — les jetons qu'une carte pourrait viser", () => {
    let blocked;

    beforeEach(async () => {
        vi.clearAllMocks();
        await ensureEngineLoaded();
        blocked = vi.spyOn(LineOfSight, "isBlocked").mockReturnValue(false);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const reach = (min, max, targetType = "Default") => ({min, max, targetType});

    describe("ciblage ordinaire", () => {
        test("tout jeton de l'anneau de portée, d'où qu'il soit — la distance se compte sans diagonale", () => {
            const me = caster();
            const tokens = [me, tokenAt("voisin", 0, 1), tokenAt("diagonale", 2, 2), tokenAt("loin", 4, 1), tokenAt("trop-loin", 5, 1)];
            givenWorld({tokens});

            expect(ids(CardReach.targets(me, reach(1, 3)))).toEqual(["voisin", "diagonale", "loin"]);
        });

        test("portée minimale : un jeton trop près n'est pas visé", () => {
            const me = caster();
            givenWorld({tokens: [me, tokenAt("voisin", 0, 1), tokenAt("loin", 4, 1)]});

            expect(ids(CardReach.targets(me, reach(2, 3)))).toEqual(["loin"]);
        });

        test("le lanceur est visé si la portée minimale le permet", () => {
            const me = caster();
            givenWorld({tokens: [me, tokenAt("voisin", 0, 1)]});

            expect(ids(CardReach.targets(me, reach(0, 1)))).toEqual(["caster", "voisin"]);
            expect(ids(CardReach.targets(me, reach(1, 1)))).toEqual(["voisin"]);
        });

        test("portée sans limite : tous les jetons de la scène", () => {
            const me = caster();
            givenWorld({tokens: [me, tokenAt("voisin", 0, 1), tokenAt("au-bout", 40, 30)]});

            expect(ids(CardReach.targets(me, reach(1, Infinity)))).toEqual(["voisin", "au-bout"]);
        });

        test("le décor — un jeton sans acteur — n'est pas une cible", () => {
            const me = caster();
            givenWorld({tokens: [me, tokenAt("tonneau", 0, 1, {actorId: null}), tokenAt("voisin", 2, 1)]});

            expect(ids(CardReach.targets(me, reach(1, 3)))).toEqual(["voisin"]);
        });

        test("un jeton qu'un mur dérobe au lanceur n'est pas visé", () => {
            const me = caster();
            const hidden = tokenAt("derrière-le-mur", 0, 1);
            givenWorld({tokens: [me, hidden, tokenAt("en-vue", 2, 1)]});
            blocked.mockImplementation((_caster, token) => token === hidden);

            expect(ids(CardReach.targets(me, reach(1, 3)))).toEqual(["en-vue"]);
        });

        test("jeton de plusieurs cases : c'est sa case la plus proche qui compte", () => {
            const me = caster();
            // Un jeton de 2×2 dont le coin est à 3 cases, mais le bord à 2.
            givenWorld({tokens: [me, tokenAt("géant", 3, 1, {width: 2, height: 2})]});

            expect(ids(CardReach.targets(me, reach(1, 2)))).toEqual(["géant"]);
            expect(ids(CardReach.targets(me, reach(3, 4)))).toEqual([]);
        });
    });

    describe("ciblages automatiques : exactement ce que le jeu acquerrait", () => {
        test("« Adjacent » : les voisins, sans le lanceur ni ses autres jetons", () => {
            const me = caster();
            const twin = tokenAt("jumeau", 1, 0, {actorId: "world-character"});
            givenWorld({tokens: [me, twin, tokenAt("voisin", 0, 1), tokenAt("loin", 4, 1)]});

            expect(ids(CardReach.targets(me, reach(0, 1, "Adjacent")))).toEqual(["voisin"]);
        });

        test("« CombatEnemies » : les combattants de l'autre camp, à portée", () => {
            const me = caster();
            const tokens = [me,
                tokenAt("ennemi", 0, 1), tokenAt("ennemi-loin", 9, 1), tokenAt("allié", 2, 1, {disposition: 1}),
                tokenAt("spectateur", 1, 0)];
            givenWorld({tokens, combatants: ["caster", "ennemi", "ennemi-loin", "allié"]});

            expect(ids(CardReach.targets(me, reach(0, 5, "CombatEnemies")))).toEqual(["ennemi"]);
            expect(ids(CardReach.targets(me, reach(0, Infinity, "CombatEnemies")))).toEqual(["ennemi", "ennemi-loin"]);
        });

        test("« CombatAllies » : les combattants de son camp, lui compris", () => {
            const me = caster();
            const tokens = [me, tokenAt("ennemi", 0, 1), tokenAt("allié", 2, 1, {disposition: 1})];
            givenWorld({tokens, combatants: ["caster", "ennemi", "allié"]});

            expect(ids(CardReach.targets(me, reach(0, Infinity, "CombatAllies")))).toEqual(["caster", "allié"]);
            expect(ids(CardReach.targets(me, reach(1, Infinity, "CombatAllies")))).toEqual(["allié"]);
        });

        test("« Combat » hors combat : personne", () => {
            const me = caster();
            givenWorld({tokens: [me, tokenAt("ennemi", 0, 1)]});

            expect(CardReach.targets(me, reach(0, Infinity, "CombatEnemies"))).toEqual([]);
        });
    });

    describe("les autres ciblages", () => {
        test("une zone se pose : aucun jeton n'est désigné", () => {
            const me = caster();
            givenWorld({tokens: [me, tokenAt("voisin", 0, 1)]});

            expect(CardReach.targets(me, reach(0, 6, "Zone"))).toEqual([]);
        });

        test("« Squelettes » : ceux, vivants, du personnage — à portée", () => {
            const me = caster();
            const near = tokenAt("squelette", 0, 1);
            const far = tokenAt("squelette-loin", 9, 1);
            givenWorld({tokens: [me, near, far, tokenAt("voisin", 2, 1)]});
            vi.spyOn(TargetingPredicates, "livingMinionFamilyTokens").mockReturnValue([near, far]);

            expect(ids(CardReach.targets(me, reach(1, 3, "Skeletons")))).toEqual(["squelette"]);
        });

        test("sans jeton du lanceur, ou sans portée : personne", () => {
            const me = caster();
            givenWorld({tokens: [me, tokenAt("voisin", 0, 1)]});

            expect(CardReach.targets(undefined, reach(0, 3))).toEqual([]);
            expect(CardReach.targets(me, null)).toEqual([]);
        });
    });
});
