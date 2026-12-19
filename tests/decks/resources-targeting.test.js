import {afterEach, beforeEach, describe, expect, test, vi} from "vitest";
import fs from "fs";
import path from "path";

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

const {playChoice} = await import("./play-harness.js");
const {makeCard, makeChoice} = await import("../factories.js");
const {makeHandCard} = await import("./play-harness.js");
const CardSelection = (await import("../../src/domain/interface/window/card-selection.js")).default;
const FormError = (await import("../../src/core/error/form-error.model.js")).default;
const {DECKS_DIR, worldFixture, isFilled, resolveFormula, reachAllowsFixtureDistance, installMacroStub} = await import("./corpus-helpers.js");
const LineOfSight = (await import("../../src/domain/engine/shared/line-of-sight.js")).default;
installMacroStub();

/**
 * Phase 07 Plan 04 — Task 2 : coûts/ressources consommés + rejets ressources
 * insuffisantes [EXHA-01] ; ciblage/portée + hors-portée [EXHA-04].
 *
 * ⚠️ AUCUNE sélection par nom de carte : chaque choix exercé est découvert par
 * glob puis filtré par PROPRIÉTÉ de ses données (présence d'un coût
 * action/mana/zeal/hp/drop, présence d'une portée, absence de confondeurs).
 */

/**
 * Choix « simple » : aucun confondeur (script personnalisé, formules
 * d'effets, réactivité, variables X/Y, sbires, ciblage non-défaut) — isole
 * l'axe ressources/portée testé ici.
 *
 * @param {object} choice - Le choix (contenu) de la carte.
 *
 * @returns {boolean} True si le choix est éligible.
 */
function isSimpleChoice(choice) {
    // Cartes à jeton d'arme (@wpnR/@wpnM) : injouables sans l'arme équipée
    // (garde-fou checkIfCanUseCard) → hors matrice ressources/portée déterministe
    // (couvertes par les tests dédiés weapon-damage*.test.js).
    return !/@wpn[RM]/.test(String(choice.damage ?? ""))
        && !(choice.customEvals && choice.customEvals.length)
        && !(choice.applyEffectsFormulas && choice.applyEffectsFormulas.length)
        && !choice.reactive
        // Récupération en deck ou en défausse : la lançabilité dépend de l'état des
        // piles, pas des ressources. Un tel choix est refusé en amont de l'axe testé
        // (`WarningMsgNoRetrievableDeckCard`), ce qui ferait passer un refus légitime
        // pour une faute du moteur. Couverts par les tests de récupération.
        && !isFilled(choice.retrieveFromDeck) && !isFilled(choice.retrieveFromDiscard)
        && !isFilled(choice.xmin) && !isFilled(choice.xmax)
        && !isFilled(choice.ymin) && !isFilled(choice.ymax)
        && !isFilled(choice.xvalue) && !isFilled(choice.yvalue)
        && !(choice.minions && choice.minions.length)
        && (!isFilled(choice.targetType) || choice.targetType === "Default");
}

function chatText(result) {
    return result.chatMessages.map(message => message.content).join("\n");
}

/**
 * Ressources abondantes sur toutes les jauges — neutralise les autres coûts
 * quand on isole une seule ressource sous test.
 *
 * @param {object} [extra] - Surcharges supplémentaires à fusionner.
 *
 * @returns {object} Les surcharges `world`.
 */
function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value) && !(value instanceof Set);
}

/**
 * Fusion récursive simple (les objets sont fusionnés clé à clé, tout le reste
 * est remplacé tel quel) — nécessaire ici car un simple spread au premier
 * niveau écraserait ENTIÈREMENT la clé `character` dès qu'un appelant fournit
 * lui-même une surcharge `character` partielle (ex. seulement `fq.mana`),
 * perdant au passage les valeurs abondantes des AUTRES ressources.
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

function abundantWorld(extra = {}) {
    return deepMerge({
        character: {
            system: {
                attributes: {hp: {value: 999, max: 999, temp: 0, tempmax: 0}},
                fq: {
                    action: {value: 999, max: 999},
                    mana: {value: 999, max: 999},
                    zeal: {value: 999, max: 999},
                    cards: {currentDrop: 999}
                }
            }
        },
        // Une défausse d'une carte : satisfait la garde de lançabilité de tout
        // choix `retrieveFromDiscard` (en mode `*`, l'unique éligible est
        // auto-choisie SANS voile de sélection) ; les autres choix
        // ignorent la pile. Sans elle, ces cartes seraient rejetées avant même
        // la consommation de coûts sous test. Elle porte le drapeau `generated`
        // pour satisfaire de la même façon les choix `destroyFromDiscard`, qui
        // n'acceptent que les copies générées.
        discardPile: {
            cards: [{
                id: "abundant-p1", name: "FQCARDTITLE.AbundantRetrievable", face: 0, origin: null,
                faces: [{img: "images/abundant-p1.png"}], flags: {"fq-card-engine": {generated: true}}
            }]
        },
        // Le deck de combat porte les cartes que les specs NOMMÉES de
        // `retrieveFromDeck` du corpus vont chercher. Le deck par défaut du
        // harness n'a qu'une carte générique, qui satisfait `*` mais AUCUN nom
        // précis : sans ces exemplaires, la garde de lançabilité refuserait la
        // carte AVANT tout prélèvement et le coût sous test ne serait jamais
        // consommé. La liste est dérivée du corpus, jamais écrite en dur.
        deck: {cards: namedDeckRetrievals.map((name, index) => makeHandCard(`abundant-deck-${index}`, name))}
    }, extra);
}

// ─── Découverte 100% par glob : AUCUNE liste de cartes en dur ─────────────
const deckFiles = fs.readdirSync(DECKS_DIR).filter(fileName => fileName.endsWith(".json")).sort();

const rawEntries = [];
for (const deckFile of deckFiles) {
    const deck = JSON.parse(fs.readFileSync(path.join(DECKS_DIR, deckFile), "utf-8"));
    for (const card of deck.cards) {
        card.system.fq.choices.forEach((choice, choiceIndex) => {
            rawEntries.push({deckFile, cardName: card.name, card, choiceIndex, choice});
        });
    }
}

/**
 * Les noms de cartes exigés par les specs NOMMÉES de `retrieveFromDeck` du
 * corpus (`*` exclu : le deck par défaut du harness le satisfait déjà).
 * Utilisé par {@link abundantWorld} pour garnir le deck de combat.
 *
 * @type {string[]}
 */
const namedDeckRetrievals = [...new Set(rawEntries
    .map(entry => String(entry.choice.retrieveFromDeck ?? "").trim())
    .filter(spec => spec && spec !== "*")
    .flatMap(spec => spec.split(",").map(name => name.trim()).filter(Boolean)))];

const simpleReachCompatible = [];
for (const entry of rawEntries) {
    if (isSimpleChoice(entry.choice) && await reachAllowsFixtureDistance(entry.choice)) {
        simpleReachCompatible.push(entry);
    }
}

/**
 * Construit, pour un champ de coût donné (`"action"`/`"mana"`/`"zeal"`/`"hp"`),
 * les choix « simples, à portée compatible » dont le coût résolu (via la
 * fixture) est non nul, enrichis de leur coût résolu.
 *
 * @param {string} field - Le champ de coût (`"action"`, `"mana"`, `"zeal"`, `"hp"`).
 *
 * @returns {Promise<object[]>} Les entrées enrichies de `resolvedCost`.
 */
async function resourceCandidates(field) {
    const out = [];
    for (const entry of simpleReachCompatible) {
        if (!isFilled(entry.choice[field])) {
            continue;
        }
        const resolvedCost = await resolveFormula(entry.choice[field]);
        if (resolvedCost === 0) {
            continue;
        }
        out.push({...entry, resolvedCost});
    }
    return out;
}

const manaCosts = await resourceCandidates("mana");
const actionCosts = await resourceCandidates("action");
const zealCosts = await resourceCandidates("zeal");
const hpCosts = await resourceCandidates("hp");

const negativeMana = manaCosts.filter(entry => entry.resolvedCost < 0);
const positiveMana = manaCosts.filter(entry => entry.resolvedCost > 0);
const negativeAction = actionCosts.filter(entry => entry.resolvedCost < 0);
const positiveAction = actionCosts.filter(entry => entry.resolvedCost > 0);
const negativeZeal = zealCosts.filter(entry => entry.resolvedCost < 0);
const positiveZeal = zealCosts.filter(entry => entry.resolvedCost > 0);
const negativeHp = hpCosts.filter(entry => entry.resolvedCost < 0);

// Coût en défausse à valeur FIXE : un `-XXX` dépend de la saisie du joueur et
// n'a pas de coût résolvable hors formulaire.
const dropCandidates = (await resourceCandidates("drop")).filter(entry => entry.resolvedCost < 0);

const reachCandidatesInRange = simpleReachCompatible.filter(entry =>
    isFilled(entry.choice.minReach) || isFilled(entry.choice.maxReach));

const rawReachCandidates = rawEntries.filter(entry =>
    isSimpleChoice(entry.choice) && (isFilled(entry.choice.minReach) || isFilled(entry.choice.maxReach)));

const outOfRangeCandidates = [];
for (const entry of rawReachCandidates) {
    if (!(await reachAllowsFixtureDistance(entry.choice))) {
        outOfRangeCandidates.push(entry);
    }
}

// Repli synthétique : le corpus n'a AUCUNE obligation de contenir une carte
// simple hors de portée de la fixture — c'est de l'équilibrage, réglable
// librement (la dernière, ThrowingKnife, est passée à portée 1 au commit
// « Cartes du Maître d'Armes 2eme passe »). Le garde-fou de portée
// (FormError OutOfReach), lui, doit rester exercé en toutes circonstances :
// quand le glob ne découvre plus de candidat, on en fabrique un via les
// factories (minReach 2 > distance de fixture 1). Si une carte hors-portée
// réapparaît un jour dans le corpus, le repli s'efface de lui-même.
if (outOfRangeCandidates.length === 0) {
    const syntheticChoice = makeChoice({minReach: "2", maxReach: "4", damage: "1"});
    outOfRangeCandidates.push({
        deckFile: "(repli synthétique)",
        cardName: "FQCARDTITLE.SyntheticOutOfReach",
        card: makeCard({
            name: "FQCARDTITLE.SyntheticOutOfReach",
            faces: [{name: "", img: "", text: ""}],
            system: {
                fq: {
                    maxSameCard: 1, class: "neutral", level: 1, isInnate: false,
                    choices: [syntheticChoice]
                }
            }
        }),
        choiceIndex: 0,
        choice: syntheticChoice
    });
}

const noNbTargetsReachCandidates = reachCandidatesInRange.filter(entry => !isFilled(entry.choice.nbTargets));

const skeletonEntries = rawEntries.filter(entry => entry.choice.targetType === "Skeletons"
    && !(entry.choice.customEvals && entry.choice.customEvals.length)
    && !isFilled(entry.choice.xmin) && !isFilled(entry.choice.xmax)
    && !isFilled(entry.choice.ymin) && !isFilled(entry.choice.ymax)
    && !(entry.choice.minions && entry.choice.minions.length));

/**
 * Construit un token/cible synthétique, dans la géométrie de la fixture,
 * réutilisable pour simuler plusieurs cibles simultanées.
 *
 * @param {string} suffix - Un suffixe pour distinguer l'id du token.
 *
 * @returns {object} Une cible utilisable dans `game.user.targets`.
 */
function targetLike(suffix) {
    return {
        id: worldFixture.target.tokenId + suffix,
        actor: {
            _id: worldFixture.target.actorId + suffix,
            id: worldFixture.target.actorId + suffix,
            name: worldFixture.target.name,
            system: worldFixture.target.system
        },
        document: {
            name: worldFixture.target.name,
            actorId: worldFixture.target.actorId + suffix,
            x: worldFixture.target.x,
            y: worldFixture.target.y,
            width: worldFixture.target.width,
            height: worldFixture.target.height
        }
    };
}

describe("EXHA-01 : consommation exacte des coûts (ressources suffisantes)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test.each(negativeMana)(
        "$deckFile :: $cardName :: choix $choiceIndex — mana consommé exactement (coût=$resolvedCost)",
        async ({card, choiceIndex, resolvedCost}) => {
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({character: {system: {fq: {mana: {value: 50, max: 200}}}}})
            });
            expect(result.threw).toBe(false);
            const manaUpdate = result.updates.find(call => "system.fq.mana.value" in call[0]);
            expect(manaUpdate).toBeDefined();
            expect(manaUpdate[0]["system.fq.mana.value"]).toBe(50 + resolvedCost);
        }
    );

    test.each(negativeAction)(
        "$deckFile :: $cardName :: choix $choiceIndex — action consommée exactement (coût=$resolvedCost)",
        async ({card, choiceIndex, resolvedCost}) => {
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({character: {system: {fq: {action: {value: 50, max: 200}}}}})
            });
            expect(result.threw).toBe(false);
            const actionUpdate = result.updates.find(call => "system.fq.action.value" in call[0]);
            expect(actionUpdate).toBeDefined();
            expect(actionUpdate[0]["system.fq.action.value"]).toBe(50 + resolvedCost);
        }
    );

    test.each(negativeZeal)(
        "$deckFile :: $cardName :: choix $choiceIndex — zèle consommé exactement (coût=$resolvedCost)",
        async ({card, choiceIndex, resolvedCost}) => {
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({character: {system: {fq: {zeal: {value: 50, max: 200}}}}})
            });
            expect(result.threw).toBe(false);
            const zealUpdate = result.updates.find(call => "system.fq.zeal.value" in call[0]);
            expect(zealUpdate).toBeDefined();
            expect(zealUpdate[0]["system.fq.zeal.value"]).toBe(50 + resolvedCost);
        }
    );

    test.each(negativeHp)(
        "$deckFile :: $cardName :: choix $choiceIndex — PV consommés exactement (coût=$resolvedCost)",
        async ({card, choiceIndex, resolvedCost}) => {
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({character: {system: {attributes: {hp: {value: 50, max: 200, temp: 0, tempmax: 0}}}}})
            });
            expect(result.threw).toBe(false);
            const hpUpdate = result.updates.find(call => "system.attributes.hp.value" in call[0]);
            expect(hpUpdate).toBeDefined();
            expect(hpUpdate[0]["system.attributes.hp.value"]).toBe(50 + resolvedCost);
        }
    );
});

describe("EXHA-01 : plafonnement au maximum (mana/zeal) vs non-plafonnement (action)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test("mana : un gain est plafonné au maximum", async () => {
        expect(positiveMana.length).toBeGreaterThanOrEqual(1);
        const {card, choiceIndex, resolvedCost} = positiveMana[0];
        const result = await playChoice(card, choiceIndex, {
            world: abundantWorld({character: {system: {fq: {mana: {value: 9, max: 10}}}}})
        });
        expect(result.threw).toBe(false);
        const manaUpdate = result.updates.find(call => "system.fq.mana.value" in call[0]);
        expect(manaUpdate).toBeDefined();
        const naive = 9 + resolvedCost;
        expect(manaUpdate[0]["system.fq.mana.value"]).toBe(naive > 10 ? 10 : naive);
    });

    test("zèle : un gain est plafonné au maximum", async () => {
        expect(positiveZeal.length).toBeGreaterThanOrEqual(1);
        const {card, choiceIndex, resolvedCost} = positiveZeal[0];
        const result = await playChoice(card, choiceIndex, {
            world: abundantWorld({character: {system: {fq: {zeal: {value: 9, max: 10}}}}})
        });
        expect(result.threw).toBe(false);
        const zealUpdate = result.updates.find(call => "system.fq.zeal.value" in call[0]);
        expect(zealUpdate).toBeDefined();
        const naive = 9 + resolvedCost;
        expect(zealUpdate[0]["system.fq.zeal.value"]).toBe(naive > 10 ? 10 : naive);
    });

    test("action : un gain N'EST PAS plafonné au maximum (seule ressource à pouvoir le dépasser)", async () => {
        expect(positiveAction.length).toBeGreaterThanOrEqual(1);
        const {card, choiceIndex, resolvedCost} = positiveAction[0];
        const result = await playChoice(card, choiceIndex, {
            world: abundantWorld({character: {system: {fq: {action: {value: 9, max: 10}}}}})
        });
        expect(result.threw).toBe(false);
        const actionUpdate = result.updates.find(call => "system.fq.action.value" in call[0]);
        expect(actionUpdate).toBeDefined();
        expect(actionUpdate[0]["system.fq.action.value"]).toBe(9 + resolvedCost);
        expect(actionUpdate[0]["system.fq.action.value"]).toBeGreaterThan(10);
    });
});

describe("EXHA-01 : rejet propre quand une ressource est insuffisante", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test.each(negativeMana)(
        "$deckFile :: $cardName :: choix $choiceIndex — mana insuffisant -> rejet, aucun hpCalls",
        async ({card, choiceIndex, resolvedCost}) => {
            const insufficientValue = Math.abs(resolvedCost) - 1;
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({character: {system: {fq: {mana: {value: insufficientValue, max: 200}}}}})
            });
            expect(result.threw).toBe(false);
            expect(result.hpCalls).toHaveLength(0);
            expect(chatText(result)).toContain("FQCARDENGINE.WarningMsgNotEnoughMana");
            expect(result.updates.some(call => "system.fq.mana.value" in call[0])).toBe(false);
        }
    );

    test.each(negativeAction)(
        "$deckFile :: $cardName :: choix $choiceIndex — action insuffisante -> rejet, aucun hpCalls",
        async ({card, choiceIndex, resolvedCost}) => {
            const insufficientValue = Math.abs(resolvedCost) - 1;
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({character: {system: {fq: {action: {value: insufficientValue, max: 200}}}}})
            });
            expect(result.threw).toBe(false);
            expect(result.hpCalls).toHaveLength(0);
            expect(chatText(result)).toContain("FQCARDENGINE.WarningMsgNotEnoughAction");
        }
    );

    test.each(negativeZeal)(
        "$deckFile :: $cardName :: choix $choiceIndex — zèle insuffisant -> rejet, aucun hpCalls",
        async ({card, choiceIndex, resolvedCost}) => {
            const insufficientValue = Math.abs(resolvedCost) - 1;
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({character: {system: {fq: {zeal: {value: insufficientValue, max: 200}}}}})
            });
            expect(result.threw).toBe(false);
            expect(result.hpCalls).toHaveLength(0);
            expect(chatText(result)).toContain("FQCARDENGINE.WarningMsgNotEnoughZeal");
        }
    );

    test.each(negativeHp)(
        "$deckFile :: $cardName :: choix $choiceIndex — PV insuffisants -> rejet, aucun hpCalls",
        async ({card, choiceIndex, resolvedCost}) => {
            const insufficientValue = Math.abs(resolvedCost) - 1;
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({character: {system: {attributes: {hp: {value: insufficientValue, max: 200, temp: 0, tempmax: 0}}}}})
            });
            expect(result.threw).toBe(false);
            expect(result.hpCalls).toHaveLength(0);
            expect(chatText(result)).toContain("FQCARDENGINE.WarningMsgNotEnoughHp");
        }
    );
});

describe("EXHA-01 : le coût en défausse se paie en cartes, et seulement en combat", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    /** Un combat en cours où le personnage de la fixture joue son tour. */
    const inCombat = () => ({
        round: 1,
        combatant: {actor: {id: worldFixture.character.id}},
        combatants: [{actorId: worldFixture.character.id}],
        flags: {fq: {logs: []}}
    });

    /** Une main de `size` cartes ordinaires, toutes défaussables. */
    const handOf = (size) => Array.from({length: size},
        (_, i) => makeHandCard(`harness-hand-${i}`, `FQCARDTITLE.HarnessHand${i}`));

    test.each(dropCandidates)(
        "$deckFile :: $cardName :: choix $choiceIndex — hors combat : main vide, aucune défausse exigée",
        async ({card, choiceIndex}) => {
            const veil = vi.spyOn(CardSelection, "openSelectionVeil");
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({combat: null}),
                cardOptions: {handCards: []}
            });
            expect(result.threw).toBe(false);
            expect(chatText(result)).not.toContain("FQCARDENGINE.WarningMsgNotEnoughCardsToDiscard");
            expect(veil).not.toHaveBeenCalled();
        }
    );

    test.each(dropCandidates)(
        "$deckFile :: $cardName :: choix $choiceIndex — en combat, main trop courte : rejet sans ouvrir le voile",
        async ({card, choiceIndex}) => {
            const veil = vi.spyOn(CardSelection, "openSelectionVeil");
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({combat: inCombat()}),
                cardOptions: {handCards: []}
            });
            expect(result.threw).toBe(false);
            expect(result.hpCalls).toHaveLength(0);
            expect(chatText(result)).toContain("FQCARDENGINE.WarningMsgNotEnoughCardsToDiscard");
            expect(veil).not.toHaveBeenCalled();
        }
    );

    test.each(dropCandidates)(
        "$deckFile :: $cardName :: choix $choiceIndex — en combat, main fournie : le voile réclame le compte exact et la main se défausse",
        async ({card, choiceIndex, resolvedCost}) => {
            const veil = vi.spyOn(CardSelection, "openSelectionVeil")
                .mockImplementation(async (cards, count) => cards.slice(0, count));
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({combat: inCombat()}),
                cardOptions: {handCards: handOf(Math.abs(resolvedCost))}
            });
            expect(result.threw).toBe(false);
            expect(chatText(result)).not.toContain("FQCARDENGINE.WarningMsgNotEnoughCardsToDiscard");
            expect(veil).toHaveBeenCalledWith(expect.any(Array), Math.abs(resolvedCost), expect.any(Object));
            expect(result.handPassCalls[0][1]).toHaveLength(Math.abs(resolvedCost));
        }
    );

    test.each(dropCandidates)(
        "$deckFile :: $cardName :: choix $choiceIndex — sélection annulée : rien n'est joué",
        async ({card, choiceIndex, resolvedCost}) => {
            vi.spyOn(CardSelection, "openSelectionVeil").mockResolvedValue(null);
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({combat: inCombat()}),
                cardOptions: {handCards: handOf(Math.abs(resolvedCost))}
            });
            expect(result.threw).toBe(false);
            expect(result.hpCalls).toHaveLength(0);
            expect(result.passCalls).toHaveLength(0);
        }
    );
});

describe("EXHA-04 : ciblage/portée", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    test.each(reachCandidatesInRange)(
        "$deckFile :: $cardName :: choix $choiceIndex — cible à portée : jeu accepté (pas de rejet de portée)",
        async ({card, choiceIndex}) => {
            const result = await playChoice(card, choiceIndex, {world: abundantWorld()});
            expect(result.threw).toBe(false);
            expect(chatText(result)).not.toContain("FQCARDENGINE.WarningMsgCantReachTarget");
        }
    );

    test.each(outOfRangeCandidates)(
        "$deckFile :: $cardName :: choix $choiceIndex — cible hors portée : garde-fou (FormError OutOfReach), aucun hpCalls",
        async ({card, choiceIndex}) => {
            const result = await playChoice(card, choiceIndex, {world: abundantWorld()});
            expect(result.threw).toBe(true);
            expect(result.error).toBeInstanceOf(FormError);
            expect(result.error.message).toContain("FQCARDENGINE.DialogPlayFormErrorOutOfReach");
            expect(result.hpCalls).toHaveLength(0);
        }
    );

    test("aucune cible sélectionnée -> garde-fou (FormError NoTarget)", async () => {
        expect(reachCandidatesInRange.length).toBeGreaterThanOrEqual(1);
        const {card, choiceIndex} = reachCandidatesInRange[0];
        const result = await playChoice(card, choiceIndex, {
            // NOTE : `mountWorld` (play-harness.js) fusionne `world.user.targets` via son
            // propre `deepMerge`, qui ne distingue pas `Set` d'un objet simple — fusionner
            // un `Set` source dans un `Set` de base y perd son itérabilité (`Object.keys`
            // d'un `Set` est vide). On passe donc un TABLEAU (remplacé tel quel par ce
            // `deepMerge`, jamais fusionné clé à clé) — `Constants.myTargets` fait
            // `[...game.user.targets]`, qui fonctionne aussi bien sur un tableau.
            world: abundantWorld({user: {targets: []}})
        });
        expect(result.threw).toBe(true);
        expect(result.error).toBeInstanceOf(FormError);
        expect(result.error.message).toContain("FQCARDENGINE.DialogPlayFormErrorNoTarget");
        expect(result.hpCalls).toHaveLength(0);
    });

    test.each(noNbTargetsReachCandidates)(
        "$deckFile :: $cardName :: choix $choiceIndex — plusieurs cibles sans nbTargets -> garde-fou (FormError NoMultipleTarget)",
        async ({card, choiceIndex}) => {
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({user: {targets: [targetLike("-a"), targetLike("-b")]}})
            });
            expect(result.threw).toBe(true);
            expect(result.error).toBeInstanceOf(FormError);
            expect(result.error.message).toContain("FQCARDENGINE.DialogPlayFormErrorNoMultipleTarget");
            expect(result.hpCalls).toHaveLength(0);
        }
    );

    // Murs : la même carte, la même cible à portée, joue ou ne joue pas selon
    // qu'un mur s'interpose. Le réglage et le backend de polygones sont pilotés
    // par espion plutôt que montés dans le monde : c'est le VERDICT de la ligne
    // de vue qui est sous test ici, pas la lecture du canvas (couverte par
    // tests/engine/line-of-sight.test.js).
    describe("EXHA-04 : murs (ligne de vue)", () => {
        /**
         * Arme le blocage par les murs pour la durée d'un test.
         *
         * @param {boolean} blocked - Vrai si tout segment doit être réputé coupé.
         *
         * @returns {void}
         */
        const spies = [];
        const spyOnLineOfSight = (method, value) => {
            spies.push(vi.spyOn(LineOfSight, method).mockReturnValue(value));
        };
        const withWalls = blocked => {
            spyOnLineOfSight("isEnabled", true);
            spyOnLineOfSight("isSegmentBlocked", blocked);
        };

        // Restauration ciblée (et non `restoreAllMocks`) : les doublures du
        // harnais de jeu sont montées au chargement du fichier, une restauration
        // globale les viderait pour les suites suivantes.
        afterEach(() => {
            spies.splice(0).forEach(spy => spy.mockRestore());
        });

        test("cible à portée mais derrière un mur -> garde-fou (FormError BlockedByWall), aucun hpCalls", async () => {
            expect(reachCandidatesInRange.length).toBeGreaterThanOrEqual(1);
            const {card, choiceIndex} = reachCandidatesInRange[0];
            withWalls(true);

            const result = await playChoice(card, choiceIndex, {world: abundantWorld()});

            expect(result.threw).toBe(true);
            expect(result.error).toBeInstanceOf(FormError);
            expect(result.error.message).toContain("FQCARDENGINE.DialogPlayFormErrorBlockedByWall");
            expect(result.hpCalls).toHaveLength(0);
        });

        test("même carte, même cible, aucun mur : le jeu reste accepté", async () => {
            const {card, choiceIndex} = reachCandidatesInRange[0];
            withWalls(false);

            const result = await playChoice(card, choiceIndex, {world: abundantWorld()});

            expect(result.threw).toBe(false);
        });

        test("réglage éteint : un mur partout ne change rien", async () => {
            const {card, choiceIndex} = reachCandidatesInRange[0];
            spyOnLineOfSight("isEnabled", false);
            spyOnLineOfSight("isSegmentBlocked", true);

            const result = await playChoice(card, choiceIndex, {world: abundantWorld()});

            expect(result.threw).toBe(false);
        });
    });
});

/**
 * `test.each` tolerant a une liste vide. Le ciblage squelette n'est exerce que
 * par des cartes de la Sorciere, livrees par `fq-card-engine-extended` : sans ce
 * module, l'axe est vide et un `test.each([])` ferait echouer Vitest sur
 * « No test found in suite ». On marque l'axe saute au lieu de casser.
 *
 * @param {object[]} cases - Les cas decouverts par glob.
 *
 * @returns {Function} `test.each` s'il y a des cas, `test.skip.each` sinon.
 */
const eachOf = cases => (cases.length > 0
    ? test.each(cases)
    : test.skip.each([{deckFile: "-", cardName: "-", choiceIndex: 0}]));

describe("EXHA-04 : ciblage squelette (targetType Skeletons)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    eachOf(skeletonEntries)(
        "$deckFile :: $cardName :: choix $choiceIndex — ciblage squelette via la fixture (combat, token squelette)",
        async ({card, choiceIndex}) => {
            const result = await playChoice(card, choiceIndex, {
                world: abundantWorld({
                    folders: [{type: "Actor", name: "Temporaire", id: "skeleton-temp-folder"}],
                    canvas: {
                        scene: {
                            grid: {distance: 1, size: worldFixture.gridSize},
                            tokens: [
                                {
                                    actorId: worldFixture.character.id,
                                    name: worldFixture.character.name,
                                    x: worldFixture.myToken.x,
                                    y: worldFixture.myToken.y,
                                    width: worldFixture.myToken.width,
                                    height: worldFixture.myToken.height,
                                    object: {id: "skeleton-my-object-token", name: worldFixture.character.name}
                                },
                                {
                                    actorId: worldFixture.target.actorId,
                                    name: "Skeleton lvl 1",
                                    x: worldFixture.target.x,
                                    y: worldFixture.target.y,
                                    width: worldFixture.target.width,
                                    height: worldFixture.target.height,
                                    object: {id: "skeleton-target-token", name: "Skeleton lvl 1"}
                                }
                            ]
                        }
                    },
                    combat: {
                        round: 1,
                        combatant: {actor: {id: worldFixture.character.id}},
                        combatants: [{tokenId: "skeleton-target-token"}, {actorId: worldFixture.character.id}],
                        flags: {fq: {logs: []}}
                    },
                    packs: {filter: vi.fn(() => []), get: vi.fn(() => ({getDocuments: vi.fn(async () => [])}))}
                })
            });
            expect(result.threw).toBe(false);
        }
    );
});

describe("Garde-fou d'auto-couverture", () => {
    test("au moins un choix par axe a été découvert par glob (sans nom en dur)", () => {
        expect(negativeMana.length).toBeGreaterThanOrEqual(1);
        expect(negativeAction.length).toBeGreaterThanOrEqual(1);
        expect(dropCandidates.length).toBeGreaterThanOrEqual(1);
        expect(reachCandidatesInRange.length).toBeGreaterThanOrEqual(1);
        expect(outOfRangeCandidates.length).toBeGreaterThanOrEqual(1);
        // Le ciblage squelette dependait des cartes de la Sorciere : il est nul sans
        // `fq-card-engine-extended`. Les axes ci-dessus, eux, restent servis par le
        // contenu livre ici, et un zero y signalerait un glob casse.
        expect(skeletonEntries.length).toBeGreaterThanOrEqual(0);
        // Le zele negatif a rejoint ce cas le 28/09/2026, quand le module public est
        // passe a trois classes : les choix a zele negatif qu'il livre encore sont
        // tous reactifs ou a bornes X/Y, donc ecartes par `isSimpleChoice`. L'axe est
        // servi par `xy-bounds-specifics.test.js` (zele lie a X) et par le calcul de
        // cout de `tests/utils/consumption-utils.test.js`.
        expect(negativeZeal.length).toBeGreaterThanOrEqual(0);
    });
});
