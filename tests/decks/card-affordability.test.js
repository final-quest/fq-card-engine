import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import fs from "fs";
import path from "path";
import {basicCard} from "./card-fixtures.js";
import {DECKS_DIR, worldFixture} from "./corpus-helpers.js";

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

const {mountWorld, ensureEngineLoaded, connectHarnessUser, wrapCard, makeHandCard, playChoice}
    = await import("./play-harness.js");
const {installDeterministicRoll} = await import("./deterministic-roll.js");
const {default: CardAffordability} = await import("../../src/domain/engine/shared/card-affordability.js");
const {default: CardEffect} = await import("../../src/domain/engine/shared/card-effect.js");

/**
 * VERDICT DE COÛT D'UNE CARTE — ce que la main grise. Le verdict est rendu en
 * silence par les vraies pièces du moteur (résolution des choix, réserves,
 * coût en défausse), sur le personnage du harnais : 10 points d'action, 10 de
 * mana, 0 de zèle, 20 points de vie, +3 en Force.
 */

/**
 * Un combat en cours, au tour du personnage du harnais : le coût en défausse
 * ne s'exige qu'en combat.
 *
 * @returns {object} La surcharge `combat` du monde.
 */
function ongoingCombat() {
    return {
        round: 2,
        combatant: {actor: {id: worldFixture.character.id}},
        combatants: [{actorId: worldFixture.character.id}],
        flags: {fq: {logs: []}}
    };
}

/**
 * Monte le monde et y branche le joueur.
 *
 * @param {object}  [options]            - Les variations du monde.
 * @param {object}  [options.fq]         - Les réserves `system.fq` du personnage à surcharger.
 * @param {number}  [options.hp]         - Ses points de vie.
 * @param {boolean} [options.inCombat]   - True pour un combat en cours.
 *
 * @returns {void}
 */
function givenWorld({fq = {}, hp, inCombat = false} = {}) {
    const system = {fq};
    if (hp !== undefined) {
        system.attributes = {hp: {value: hp}};
    }
    mountWorld({character: {system}, ...(inCombat ? {combat: ongoingCombat()} : {})});
    installDeterministicRoll();
    connectHarnessUser();
}

/**
 * Une carte en main, au choix unique fabriqué.
 *
 * @param {object}   choice      - Les champs du choix à surcharger.
 * @param {object[]} [handCards] - Les AUTRES cartes de sa main.
 *
 * @returns {object} La carte.
 */
function cardWith(choice, handCards) {
    return wrapCard(basicCard(choice), handCards ? {handCards} : {});
}

/**
 * Une carte en main à plusieurs choix.
 *
 * @param {object[]} choices - Les surcharges de chaque choix.
 *
 * @returns {object} La carte.
 */
function cardWithChoices(choices) {
    const raw = basicCard(choices[0]);
    const template = JSON.parse(JSON.stringify(raw.system.fq.choices[0]));
    raw.system.fq.choices = choices.map((choice, index) => ({...template, ...choice, name: `choix-${index}`}));
    return wrapCard(raw);
}

describe("CardAffordability — ce qui manque pour payer une carte", () => {
    let consoleError;

    beforeEach(async () => {
        vi.clearAllMocks();
        await ensureEngineLoaded();
        consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        consoleError.mockRestore();
    });

    describe("réserves", () => {
        test("une carte que le personnage peut payer ne manque de rien", () => {
            givenWorld();

            expect(CardAffordability.missingCost(cardWith({action: "-1", mana: "-2"}))).toBeNull();
        });

        test.each([
            ["points d'action", {action: "-3"}, {fq: {action: {value: 2}}}, "action"],
            ["mana", {mana: "-4"}, {fq: {mana: {value: 3}}}, "mana"],
            ["zèle", {zeal: "-1"}, {}, "zeal"],
            ["points de vie", {hp: "-25"}, {}, "hp"]
        ])("pas assez de %s : c'est ce coût qui est nommé", (_label, choice, world, expected) => {
            givenWorld(world);

            expect(CardAffordability.missingCost(cardWith({action: "", ...choice}))).toBe(expected);
        });

        test("tout juste de quoi payer : la carte est payable", () => {
            givenWorld({fq: {action: {value: 3}, mana: {value: 4}}});

            expect(CardAffordability.missingCost(cardWith({action: "-3", mana: "-4"}))).toBeNull();
        });

        test("une réserve qui remonte rend la carte payable, sans rien d'autre à faire", () => {
            givenWorld({fq: {mana: {value: 1}}});
            const card = cardWith({action: "", mana: "-2"});
            expect(CardAffordability.missingCost(card)).toBe("mana");

            game.user.character.system.fq.mana.value = 2;

            expect(CardAffordability.missingCost(card)).toBeNull();
        });

        test("plusieurs coûts impayables : le premier contrôlé est nommé, comme au refus du jeu", () => {
            givenWorld({fq: {action: {value: 0}, mana: {value: 0}}});

            expect(CardAffordability.missingCost(cardWith({action: "-1", mana: "-1"}))).toBe("action");
        });

        test("un gain de ressource n'est pas un coût", () => {
            givenWorld({fq: {action: {value: 0}, mana: {value: 0}}});

            expect(CardAffordability.missingCost(cardWith({action: "", mana: "2"}))).toBeNull();
        });

        test("un coût qui suit une caractéristique est jugé sur celle du personnage", () => {
            // +3 en Force : la carte coûte 3 points de mana.
            givenWorld({fq: {mana: {value: 2}}});
            expect(CardAffordability.missingCost(cardWith({action: "", mana: "-@str"}))).toBe("mana");

            givenWorld({fq: {mana: {value: 3}}});
            expect(CardAffordability.missingCost(cardWith({action: "", mana: "-@str"}))).toBeNull();
        });
    });

    describe("variables X et Y", () => {
        test("une carte à X est jugée à sa valeur minimale", () => {
            const choice = {action: "", mana: "-XXX", damage: "XXXd6", xmin: "2", xmax: "5"};

            givenWorld({fq: {mana: {value: 1}}});
            expect(CardAffordability.missingCost(cardWith(choice))).toBe("mana");

            givenWorld({fq: {mana: {value: 2}}});
            expect(CardAffordability.missingCost(cardWith(choice))).toBeNull();
        });

        test("sans minimum déclaré, X vaut 0 : la carte reste payable réserve vide", () => {
            givenWorld({fq: {mana: {value: 0}}});

            expect(CardAffordability.missingCost(cardWith({action: "", mana: "-XXX", damage: "XXXd6"}))).toBeNull();
        });
    });

    describe("coût aléatoire", () => {
        test("un coût tiré aux dés n'est pas jugé d'avance", () => {
            givenWorld({fq: {mana: {value: 0}}});

            expect(CardAffordability.missingCost(cardWith({action: "", mana: "-1d4"}))).toBeNull();
        });

        test("les autres coûts du même choix restent jugés", () => {
            givenWorld({fq: {mana: {value: 0}, action: {value: 0}}});

            expect(CardAffordability.missingCost(cardWith({action: "-1", mana: "-1d4"}))).toBe("action");
        });

        test("un GAIN tiré aux dés n'empêche pas de juger ce que la carte coûte", () => {
            // 6 points d'action pour 1d2 de zèle : sans les 6 points, les dés n'y changent rien.
            givenWorld({fq: {action: {value: 5}}});
            expect(CardAffordability.missingCost(cardWith({action: "-6", zeal: "1d2"}))).toBe("action");

            givenWorld({fq: {action: {value: 6}}});
            expect(CardAffordability.missingCost(cardWith({action: "-6", zeal: "1d2"}))).toBeNull();
        });

        test("une défausse tirée aux dés n'est pas jugée non plus", () => {
            givenWorld({inCombat: true});

            expect(CardAffordability.missingCost(cardWith({action: "", drop: "-1d3"}, []))).toBeNull();
        });

        test("un coût en X dont la valeur calculée est tirée aux dés n'est pas jugé", () => {
            givenWorld({fq: {mana: {value: 0}}});

            expect(CardAffordability.missingCost(cardWith({action: "", mana: "-XXX", xvalue: "1d4"}))).toBeNull();
        });

        test.each([
            [{mana: "-2"}, []],
            [{action: "-1", mana: "", zeal: "", hp: "", drop: ""}, []],
            [{hp: "-2d6"}, ["hp"]],
            [{drop: "-d4", mana: "-1"}, ["drop"]],
            [{action: "-6", zeal: "1d2"}, ["zeal"]],
            [{mana: "-XXX", xvalue: "1d4"}, ["mana"]],
            [{mana: "-YYY", zeal: "-XXX", yvalue: "2d6", xvalue: "3"}, ["mana"]],
            // Les dés d'un dégât ne sont pas ceux d'un coût.
            [{damage: "3d8", mana: "-1"}, []],
            [undefined, []]
        ])("randomCosts(%j) -> %j", (choice, expected) => {
            expect(CardAffordability.randomCosts(choice)).toEqual(expected);
        });
    });

    describe("carte à plusieurs choix", () => {
        test("un seul choix payable suffit : la carte n'est pas grisée", () => {
            givenWorld({fq: {mana: {value: 1}}});

            expect(CardAffordability.missingCost(cardWithChoices([
                {action: "", mana: "-5"},
                {action: "", mana: "-1"}
            ]))).toBeNull();
        });

        test("aucun choix payable : ce qui manque est ce qui manque au premier, celui que la main affiche", () => {
            givenWorld({fq: {mana: {value: 0}, action: {value: 0}}});

            expect(CardAffordability.missingCost(cardWithChoices([
                {action: "", mana: "-5"},
                {action: "-1", mana: ""}
            ]))).toBe("mana");
        });
    });

    describe("coût en défausse", () => {
        const twoOthers = () => [makeHandCard("other-1"), makeHandCard("other-2")];

        test("en combat, une main trop courte ne paie pas la défausse", () => {
            givenWorld({inCombat: true});

            expect(CardAffordability.missingCost(cardWith({action: "", drop: "-2"}, [makeHandCard("other-1")])))
                .toBe("drop");
        });

        test("en combat, assez d'autres cartes en main : la carte est payable", () => {
            givenWorld({inCombat: true});

            expect(CardAffordability.missingCost(cardWith({action: "", drop: "-2"}, twoOthers()))).toBeNull();
        });

        test("hors combat, la défausse ne s'exige pas", () => {
            givenWorld();

            expect(CardAffordability.missingCost(cardWith({action: "", drop: "-2"}, []))).toBeNull();
        });

        test("une réserve qui manque est nommée avant la défausse", () => {
            givenWorld({inCombat: true, fq: {mana: {value: 0}}});

            expect(CardAffordability.missingCost(cardWith({action: "", mana: "-1", drop: "-2"}, []))).toBe("mana");
        });
    });

    describe("un verdict silencieux et sans trace", () => {
        test("ne publie ni message ni notification, même pour une carte impayable", () => {
            givenWorld({fq: {mana: {value: 0}}});
            const created = vi.spyOn(ChatMessage, "create");

            expect(CardAffordability.missingCost(cardWith({action: "", mana: "-3"}))).toBe("mana");

            expect(created).not.toHaveBeenCalled();
            expect(ui.notifications.warn).not.toHaveBeenCalled();
            expect(ui.notifications.error).not.toHaveBeenCalled();
            created.mockRestore();
        });

        test("ne touche pas au contenu de la carte", () => {
            givenWorld({fq: {mana: {value: 0}}});
            const card = cardWith({action: "", mana: "-@str", damage: "XXXd6", xmin: "1"});
            const before = JSON.stringify(card.system.fq.choices);

            CardAffordability.missingCost(card);

            expect(JSON.stringify(card.system.fq.choices)).toBe(before);
        });

        test("ne prélève rien sur le personnage", () => {
            givenWorld();

            CardAffordability.missingCost(cardWith({action: "-1", mana: "-2"}));

            expect(game.user.character.update).not.toHaveBeenCalled();
        });
    });

    describe("cartes qui ne se jugent pas", () => {
        test.each([
            ["carte absente", undefined],
            ["carte sans contenu", {system: {}}],
            ["carte sans choix", {system: {fq: {choices: []}}}]
        ])("%s : rien ne manque", (_label, card) => {
            givenWorld({fq: {mana: {value: 0}, action: {value: 0}}});

            expect(CardAffordability.missingCost(card)).toBeNull();
        });

        test("un coût illisible laisse la carte non jugée, sans rien lever", () => {
            givenWorld({fq: {mana: {value: 0}}});
            const resolve = vi.spyOn(CardEffect, "resolveForSilentCheck").mockImplementation(() => {
                throw new Error("formule cassée");
            });

            expect(CardAffordability.missingCost(cardWith({action: "", mana: "-3"}))).toBeNull();
            expect(consoleError).toHaveBeenCalledTimes(1);
            resolve.mockRestore();
        });
    });

    describe("cartes réelles du dépôt", () => {
        const decks = fs.readdirSync(DECKS_DIR).filter(file => file.endsWith(".json"))
            .map(file => JSON.parse(fs.readFileSync(path.join(DECKS_DIR, file), "utf-8")));
        const cards = decks.flatMap(deck => deck.cards ?? []);

        /**
         * @param {object} choice - Un choix de carte.
         *
         * @returns {boolean} True si le choix a un coût fixe en points d'action ou en mana.
         */
        const hasPlainCost = choice => ["action", "mana"].some(field => /^-\d+$/.test(String(choice?.[field] ?? "").trim()));

        test("le dépôt livre bien des cartes à juger", () => {
            expect(cards.length).toBeGreaterThan(0);
        });

        test("réserves pleines : chaque carte se laisse juger, sans erreur", () => {
            givenWorld({fq: {action: {value: 99}, mana: {value: 99}, zeal: {value: 99}}, hp: 999});

            const verdicts = cards.map(card => CardAffordability.missingCost(wrapCard(card)));

            expect(consoleError).not.toHaveBeenCalled();
            verdicts.forEach(verdict => expect([null, ...CardAffordability.COST_FIELDS]).toContain(verdict));
        });

        test("réserves vides : toute carte dont chaque choix coûte des points d'action ou du mana est impayable", () => {
            givenWorld({fq: {action: {value: 0}, mana: {value: 0}, zeal: {value: 0}}});
            const costly = cards.filter(card => card.system.fq.choices.length > 0
                && card.system.fq.choices.every(hasPlainCost));

            expect(costly.length).toBeGreaterThan(0);
            costly.forEach(card => {
                expect(CardAffordability.missingCost(wrapCard(card)), card.name).not.toBeNull();
            });
            expect(consoleError).not.toHaveBeenCalled();
        });
    });
});

describe("CardAffordability.costPreview — ce que le jeu d'une carte déplacerait dans les réserves", () => {
    let consoleError;

    beforeEach(() => {
        consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        consoleError.mockRestore();
    });

    /** Un mouvement d'un montant connu d'avance. */
    const fixed = (field, amount) => ({field, kind: CardAffordability.FIXED, amount, sign: Math.sign(amount)});

    describe("montants connus d'avance", () => {
        test("une dépense : la réserve et son montant, en négatif", () => {
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "-2"})))
                .toEqual({moves: [fixed("action", -2)], missing: null});
        });

        test("plusieurs réserves : dans leur ordre d'affichage — action, mana, zèle", () => {
            givenWorld({fq: {zeal: {value: 5}}});

            expect(CardAffordability.costPreview(cardWith({zeal: "-1", mana: "-3", action: "-2"})).moves)
                .toEqual([fixed("action", -2), fixed("mana", -3), fixed("zeal", -1)]);
        });

        test("un gain se lit en positif", () => {
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "-1", zeal: "2"})).moves)
                .toEqual([fixed("action", -1), fixed("zeal", 2)]);
        });

        test("un coût qui suit une caractéristique est chiffré sur celle du personnage", () => {
            // +3 en Force.
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "", mana: "-@str"})).moves)
                .toEqual([fixed("mana", -3)]);
        });

        test("une carte qui ne touche à aucune réserve n'a pas d'aperçu", () => {
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "", mana: "", zeal: ""}))).toBeNull();
            expect(CardAffordability.costPreview(cardWith({action: "0"}))).toBeNull();
        });

        test("les points de vie et la défausse ne sont pas des réserves de la plaque", () => {
            givenWorld({inCombat: true});

            expect(CardAffordability.costPreview(cardWith({action: "", hp: "-3", drop: "-1"}, []))).toBeNull();
        });
    });

    describe("ce qui manque", () => {
        test("une réserve qui ne peut pas payer est nommée", () => {
            givenWorld({fq: {mana: {value: 1}}});

            expect(CardAffordability.costPreview(cardWith({action: "-1", mana: "-2"})))
                .toEqual({moves: [fixed("action", -1), fixed("mana", -2)], missing: "mana"});
        });

        test("tout juste de quoi payer : rien ne manque", () => {
            givenWorld({fq: {action: {value: 3}}});

            expect(CardAffordability.costPreview(cardWith({action: "-3"})).missing).toBeNull();
        });

        test("ce qui manque peut n'être aucune des réserves montrées", () => {
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "-1", hp: "-25"})))
                .toEqual({moves: [fixed("action", -1)], missing: "hp"});
        });

        test("l'aperçu suit les réserves du personnage : il est recalculé à chaque appel", () => {
            givenWorld({fq: {mana: {value: 1}}});
            const card = cardWith({action: "", mana: "-2"});
            expect(CardAffordability.costPreview(card).missing).toBe("mana");

            game.user.character.system.fq.mana.value = 2;

            expect(CardAffordability.costPreview(card).missing).toBeNull();
        });
    });

    describe("montants qui ne se connaissent qu'au jeu", () => {
        test("un coût en X que le joueur saisira : la variable est nommée, avec le signe qu'écrit la carte", () => {
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "-1", mana: "-XXX", damage: "XXXd6"})).moves)
                .toEqual([fixed("action", -1), {field: "mana", kind: "X", amount: 0, sign: -1}]);
        });

        test("un gain en Y", () => {
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "", zeal: "YYY"})).moves)
                .toEqual([{field: "zeal", kind: "Y", amount: 0, sign: 1}]);
        });

        test("un X que la carte calcule elle-même n'est pas saisi : son montant se lit sur le personnage", () => {
            // « Dépense tout ton mana » : X vaut la réserve du moment.
            givenWorld({fq: {mana: {value: 4}}});

            expect(CardAffordability.costPreview(cardWith({action: "", mana: "-XXX", xvalue: "fq.mana.value"})))
                .toEqual({moves: [fixed("mana", -4)], missing: null});
        });

        test("un coût à X impayable à sa valeur minimale est nommé comme manquant", () => {
            givenWorld({fq: {mana: {value: 1}}});

            expect(CardAffordability.costPreview(cardWith({action: "", mana: "-XXX", xmin: "2", xmax: "5"})))
                .toEqual({moves: [{field: "mana", kind: "X", amount: 0, sign: -1}], missing: "mana"});
        });

        test("un montant tiré aux dés n'est pas chiffré", () => {
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "-6", zeal: "1d2"})).moves)
                .toEqual([fixed("action", -6), {field: "zeal", kind: CardAffordability.ROLLED, amount: 0, sign: 1}]);
            expect(CardAffordability.costPreview(cardWith({action: "", mana: "-1d4"})).moves)
                .toEqual([{field: "mana", kind: CardAffordability.ROLLED, amount: 0, sign: -1}]);
        });

        test("un coût en X dont la valeur calculée est tirée aux dés est tiré aux dés, pas saisi", () => {
            givenWorld();

            expect(CardAffordability.costPreview(cardWith({action: "", mana: "-XXX", xvalue: "1d4"})).moves)
                .toEqual([{field: "mana", kind: CardAffordability.ROLLED, amount: 0, sign: -1}]);
        });
    });

    describe("carte à plusieurs choix", () => {
        test("l'aperçu est celui du premier choix, celui que la main affiche", () => {
            givenWorld({fq: {mana: {value: 0}}});

            expect(CardAffordability.costPreview(cardWithChoices([{action: "", mana: "-2"}, {action: "-1", mana: ""}])))
                .toEqual({moves: [fixed("mana", -2)], missing: "mana"});
        });
    });

    describe("un aperçu silencieux et sans trace", () => {
        test("il ne publie rien, ne prélève rien, ne modifie pas la carte", () => {
            givenWorld({fq: {mana: {value: 1}}});
            const card = cardWith({action: "-1", mana: "-@str"});
            const before = JSON.stringify(card.system.fq.choices);

            CardAffordability.costPreview(card);

            expect(ChatMessage.create).not.toHaveBeenCalled();
            expect(game.user.character.update).not.toHaveBeenCalled();
            expect(JSON.stringify(card.system.fq.choices)).toBe(before);
        });

        test("carte absente ou sans choix : pas d'aperçu", () => {
            givenWorld();

            expect(CardAffordability.costPreview(undefined)).toBeNull();
            expect(CardAffordability.costPreview({system: {fq: {choices: []}}})).toBeNull();
            expect(CardAffordability.costPreview({system: {}})).toBeNull();
        });

        test("un coût illisible ne lève rien : la carte n'a simplement pas d'aperçu", () => {
            givenWorld();
            vi.spyOn(CardEffect, "resolveForSilentCheck").mockImplementation(() => {
                throw new Error("coût illisible");
            });

            expect(CardAffordability.costPreview(cardWith({action: "-1"}))).toBeNull();
            expect(consoleError).toHaveBeenCalledTimes(1);
            vi.restoreAllMocks();
        });
    });

    describe("cartes réelles du dépôt", () => {
        const cards = fs.readdirSync(DECKS_DIR)
            .filter(file => file.endsWith(".json"))
            .flatMap(file => JSON.parse(fs.readFileSync(path.join(DECKS_DIR, file), "utf-8")).cards ?? []);

        test("aucune ne fait lever l'aperçu, et chaque mouvement est bien formé", () => {
            givenWorld();
            const kinds = [CardAffordability.FIXED, CardAffordability.ROLLED, "X", "Y"];
            let previewed = 0;

            for (const card of cards) {
                const preview = CardAffordability.costPreview(wrapCard(card));
                for (const move of preview?.moves ?? []) {
                    previewed++;
                    expect(CardAffordability.RESERVE_FIELDS, card.name).toContain(move.field);
                    expect(kinds, card.name).toContain(move.kind);
                    expect([-1, 1], card.name).toContain(move.sign);
                    if (move.kind === CardAffordability.FIXED) {
                        expect(move.amount, card.name).not.toBe(0);
                        expect(Number.isFinite(move.amount), card.name).toBe(true);
                    }
                }
            }

            expect(previewed).toBeGreaterThan(0);
            expect(consoleError).not.toHaveBeenCalled();
        });
    });
});

describe("CardAffordability — porteur à terre (0 point de vie)", () => {
    let consoleError;

    beforeEach(async () => {
        vi.clearAllMocks();
        await ensureEngineLoaded();
        consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    });

    afterEach(() => {
        consoleError.mockRestore();
    });

    describe("blockedByDown — ce que la main grise", () => {
        test("porteur debout : aucune carte n'est hors jeu pour cette raison", () => {
            givenWorld({hp: 1});

            expect(CardAffordability.blockedByDown(cardWith({damage: "1d6"}))).toBe(false);
            expect(CardAffordability.blockedByDown(cardWith({reactive: true, hp: "3"}))).toBe(false);
        });

        test.each([
            ["une attaque", {damage: "1d6", action: "-1"}],
            ["une carte gratuite", {action: ""}],
            ["un soin", {heal: "2d4", action: "-1"}],
            ["une réactive ordinaire", {reactive: true, damage: "1d6"}],
            ["une réactive qui COÛTE des points de vie", {reactive: true, hp: "-2"}],
            ["une carte non réactive qui rend des points de vie", {hp: "5"}]
        ])("à terre, %s est hors jeu", (_label, choice) => {
            givenWorld({hp: 0});

            expect(CardAffordability.blockedByDown(cardWith(choice))).toBe(true);
        });

        test.each([
            ["en nombre fixe", "4"],
            ["par une caractéristique", "2*@str"],
            ["aux dés", "1d4"]
        ])("à terre, la réactive qui rend des points de vie %s reste en jeu : elle relève son porteur", (_label, hp) => {
            givenWorld({hp: 0});

            expect(CardAffordability.blockedByDown(cardWith({reactive: true, hp}))).toBe(false);
        });

        test("à terre, la même réactive ne relève personne si sa caractéristique ne rend rien", () => {
            mountWorld({character: {system: {abilities: {str: {mod: 0}}, attributes: {hp: {value: 0}}}}});
            installDeterministicRoll();
            connectHarnessUser();

            expect(CardAffordability.blockedByDown(cardWith({reactive: true, hp: "2*@str"}))).toBe(true);
        });

        test("points de vie négatifs : à terre aussi", () => {
            givenWorld({hp: -3});

            expect(CardAffordability.blockedByDown(cardWith({damage: "1d6"}))).toBe(true);
        });

        test("carte à plusieurs choix : en jeu dès qu'UN choix relève son porteur", () => {
            givenWorld({hp: 0});

            expect(CardAffordability.blockedByDown(cardWithChoices([{damage: "1d6"}, {reactive: true, hp: "3"}]))).toBe(false);
            expect(CardAffordability.blockedByDown(cardWithChoices([{damage: "1d6"}, {heal: "1d6"}]))).toBe(true);
        });

        test("le verdict ne publie rien, ne modifie ni la carte ni le personnage", () => {
            givenWorld({hp: 0});
            const card = cardWith({reactive: true, hp: "2*@str"});
            const before = JSON.stringify(card.system.fq.choices);

            CardAffordability.blockedByDown(card);

            expect(JSON.stringify(card.system.fq.choices)).toBe(before);
            expect(globalThis.ChatMessage.create).not.toHaveBeenCalled();
            expect(globalThis.game.user.character.update).not.toHaveBeenCalled();
        });

        test("à terre, un choix illisible laisse la carte hors jeu, sans rien lever", () => {
            givenWorld({hp: 0});
            const resolve = vi.spyOn(CardEffect, "resolveForSilentCheck").mockImplementation(() => {
                throw new Error("formule cassée");
            });

            expect(CardAffordability.blockedByDown(cardWith({reactive: true, hp: "3"}))).toBe(true);
            expect(consoleError).toHaveBeenCalledTimes(1);
            resolve.mockRestore();
        });

        test("debout, un choix illisible n'est même pas lu", () => {
            givenWorld({hp: 5});
            const resolve = vi.spyOn(CardEffect, "resolveForSilentCheck");

            expect(CardAffordability.blockedByDown(cardWith({reactive: true, hp: "3"}))).toBe(false);
            expect(resolve).not.toHaveBeenCalled();
            resolve.mockRestore();
        });

        test.each([
            ["carte absente", undefined],
            ["carte sans choix", {system: {fq: {choices: []}}}]
        ])("à terre, %s : hors jeu comme le reste de la main", (_label, card) => {
            givenWorld({hp: 0});

            expect(CardAffordability.blockedByDown(card)).toBe(true);
        });
    });

    describe("cartes réelles du dépôt", () => {
        const cards = fs.readdirSync(DECKS_DIR).filter(file => file.endsWith(".json"))
            .flatMap(file => JSON.parse(fs.readFileSync(path.join(DECKS_DIR, file), "utf-8")).cards ?? []);

        /**
         * Monte un porteur à terre, d'une Dextérité donnée.
         *
         * @param {number} dexMod - Son modificateur de Dextérité.
         *
         * @returns {void}
         */
        const givenDownedCarrier = dexMod => {
            mountWorld({character: {system: {abilities: {dex: {mod: dexMod}}, attributes: {hp: {value: 0}}}}});
            installDeterministicRoll();
            connectHarnessUser();
        };

        const stillInPlay = () => cards.filter(card => !CardAffordability.blockedByDown(wrapCard(card)))
            .map(card => card.name);

        test("à terre, chaque carte se laisse juger sans erreur", () => {
            givenDownedCarrier(3);

            cards.forEach(card => CardAffordability.blockedByDown(wrapCard(card)));

            expect(consoleError).not.toHaveBeenCalled();
        });

        test("à terre, « Vive-Esquive » reste en jeu : elle rend des points de vie quand son porteur vient d'en perdre", () => {
            givenDownedCarrier(3);

            expect(stillInPlay()).toContain("FQCARDTITLE.QuickDodge");
        });

        test("à terre, toute carte encore en jeu est une réactive qui rend des points de vie", () => {
            givenDownedCarrier(3);
            const names = new Set(stillInPlay());

            cards.filter(card => names.has(card.name)).forEach(card => {
                expect(card.system.fq.choices.some(choice => choice.reactive
                    && String(choice.hp ?? "").trim() !== "" && !String(choice.hp).trim().startsWith("-")), card.name)
                    .toBe(true);
            });
            expect(names.size).toBeLessThan(cards.length);
        });

        test("debout, aucune carte du dépôt n'est hors jeu pour cette raison", () => {
            givenWorld({hp: 1});

            expect(cards.filter(card => CardAffordability.blockedByDown(wrapCard(card)))).toEqual([]);
        });
    });

    describe("au jeu : le moteur refuse ce que la main grise", () => {
        const downed = {character: {system: {attributes: {hp: {value: 0, max: 20}}}}};
        const standing = {character: {system: {attributes: {hp: {value: 1, max: 20}}}}};

        const warnedDown = result => result.chatMessages
            .some(message => String(message?.content ?? "").includes("FQCARDENGINE.WarningMsgCarrierDown"));

        test("à terre, une carte ordinaire est refusée : rien n'est payé, rien n'est défaussé", async () => {
            const result = await playChoice(basicCard({damage: "1d6", action: "-2", mana: "-1"}), 0, {world: downed});

            expect(warnedDown(result)).toBe(true);
            expect(result.updates).toEqual([]);
            expect(result.hpCalls).toEqual([]);
            expect(result.logCalls).toEqual([]);
            expect(result.passCalls).toEqual([]);
        });

        test("à 1 point de vie, la même carte se joue", async () => {
            const result = await playChoice(basicCard({damage: "1d6", action: "-2", mana: "-1"}), 0, {world: standing});

            expect(warnedDown(result)).toBe(false);
            expect(result.logCalls).toHaveLength(1);
            expect(result.passCalls).toHaveLength(1);
        });

        test("à terre, la réactive qui rend des points de vie se joue, et relève son porteur", async () => {
            const result = await playChoice(basicCard({reactive: true, hp: "4", action: ""}), 0, {world: downed});

            expect(warnedDown(result)).toBe(false);
            expect(result.logCalls).toHaveLength(1);
            expect(result.updates.map(([change]) => change)).toContainEqual({"system.attributes.hp.value": 4});
        });

        test("à terre, une réactive sans point de vie rendu est refusée", async () => {
            const result = await playChoice(basicCard({reactive: true, damage: "1d6", action: ""}), 0, {world: downed});

            expect(warnedDown(result)).toBe(true);
            expect(result.logCalls).toEqual([]);
        });

        test("à terre, une carte qui fait piocher ne pioche pas", async () => {
            const result = await playChoice(basicCard({draw: "2", action: ""}), 0, {world: downed});

            expect(warnedDown(result)).toBe(true);
            expect(result.draws).toEqual([]);
        });
    });
});
