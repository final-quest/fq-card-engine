import {beforeEach, describe, expect, test, vi} from "vitest";

// Mocks requis par le harnais (vi.mock hissé par fichier). Bloc canonique des
// suites du harnais : le module n'importe pas les feuilles, mais ses imports
// transitifs (card-fq-system, etc.) en dépendent.
vi.mock("../../src/domain/interface/sheet/actor/fq-character-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/actor/fq-npc-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/items/fq-item-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-cards-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/sheet/cards/fq-card-sheet.js", () => ({default: class {}}));
vi.mock("../../src/domain/interface/window/hand-board.js", () => ({default: class {}}));
vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({socket: {executeAsGM: vi.fn()}}));

globalThis.socketlib = {registerModule: vi.fn(() => ({register: vi.fn()}))};

const {mountWorld} = await import("../decks/play-harness.js");
const TargetDistanceTooltip = (await import("../../src/domain/interface/targeting/target-distance-tooltip.js")).default;

/** Hooks enregistrés par le module, indexés par identifiant rendu par `Hooks.on`. */
let registered;

/**
 * Déclenche tous les handlers enregistrés pour un hook donné.
 *
 * @param {string}   name    - Le nom du hook.
 * @param {...any}   args    - Les arguments transmis aux handlers.
 *
 * @returns {void}
 */
function fire(name, ...args) {
    for (const entry of registered.values()) {
        if (entry.name === name) {
            entry.fn(...args);
        }
    }
}

/**
 * Token synthétique placé sur la grille du monde de test (case de 5 px).
 *
 * @param {number} x - L'abscisse (px) du token.
 *
 * @returns {object} Un token survolable.
 */
function tokenAt(x) {
    return {name: "Survolé", document: {x, y: 5, width: 1, height: 1}};
}

/**
 * Rend l'élément d'infobulle présent dans le document, s'il existe.
 *
 * @returns {?HTMLElement} L'infobulle, ou null.
 */
function tooltip() {
    return document.querySelector(".fq-play-distance-tooltip");
}

/**
 * Indique si l'infobulle est affichée.
 *
 * @returns {boolean} True si elle existe et qu'elle est visible.
 */
function isShown() {
    return tooltip()?.classList.contains("fq-play-distance-tooltip--visible") ?? false;
}

/**
 * Document de token posé sur la scène affichée, à la hauteur des tokens
 * survolés : celui dont ce sera le tour.
 *
 * @param {number} x           - L'abscisse (px) du token.
 * @param {object} [overrides] - Champs supplémentaires ou remplacés.
 *
 * @returns {object} Un document de token.
 */
function turnTokenAt(x, overrides = {}) {
    return {x, y: 5, width: 1, height: 1, parent: game.canvas.scene, ...overrides};
}

/**
 * Démarre un combat dont c'est le tour du token donné.
 *
 * @param {object} turnToken - Le document du token dont c'est le tour.
 *
 * @returns {void}
 */
function startCombat(turnToken) {
    game.combat = {started: true, combatant: {token: turnToken}};
}

beforeEach(() => {
    TargetDistanceTooltip.deactivate();
    TargetDistanceTooltip.unwatchCombat();
    mountWorld();
    document.body.innerHTML = "";
    registered = new Map();
    let nextId = 1;
    globalThis.Hooks = {
        on: vi.fn((name, fn) => {
            const id = nextId++;
            registered.set(id, {name, fn});
            return id;
        }),
        off: vi.fn((name, id) => registered.delete(id)),
        once: vi.fn(), call: vi.fn(), callAll: vi.fn(),
    };
});

describe("TargetDistanceTooltip — cycle de vie", () => {
    test("hors activation, aucun hook et aucune infobulle", () => {
        expect(registered.size).toBe(0);
        expect(tooltip()).toBeNull();
    });

    test("activate écoute le survol des tokens", () => {
        TargetDistanceTooltip.activate();
        expect([...registered.values()].map(e => e.name)).toContain("hoverToken");
    });

    test("activate est idempotent (aucun hook de plus à la seconde entrée en ciblage)", () => {
        TargetDistanceTooltip.activate();
        const once = registered.size;
        TargetDistanceTooltip.activate();
        expect(registered.size).toBe(once);
    });

    test("deactivate retire le hook et l'infobulle du document", () => {
        TargetDistanceTooltip.activate();
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip()).not.toBeNull();

        TargetDistanceTooltip.deactivate();
        expect(registered.size).toBe(0);
        expect(tooltip()).toBeNull();
    });
});

describe("TargetDistanceTooltip — distance affichée", () => {
    beforeEach(() => TargetDistanceTooltip.activate());

    test("survol d'un token à une case → unité au singulier", () => {
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip().textContent).toBe("1 FQCARDENGINE.TargetingPanelSquare");
    });

    test("survol d'un token à deux cases → unité au pluriel", () => {
        fire("hoverToken", tokenAt(15), true);
        expect(tooltip().textContent).toBe("2 FQCARDENGINE.TargetingPanelSquares");
    });

    test("fin du survol → infobulle masquée mais conservée", () => {
        fire("hoverToken", tokenAt(0), true);
        fire("hoverToken", tokenAt(0), false);
        expect(tooltip().classList.contains("fq-play-distance-tooltip--visible")).toBe(false);
    });

    test("lanceur absent de la scène → aucune distance affichée", () => {
        mountWorld({user: {character: null}});
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip()).toBeNull();
    });

    test("l'infobulle suit le curseur", () => {
        document.dispatchEvent(new MouseEvent("mousemove", {clientX: 100, clientY: 200}));
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip().style.left).toBe(`${100 + TargetDistanceTooltip.CURSOR_OFFSET.x}px`);
        expect(tooltip().style.top).toBe(`${200 + TargetDistanceTooltip.CURSOR_OFFSET.y}px`);
    });
});

describe("TargetDistanceTooltip — combat", () => {
    beforeEach(() => TargetDistanceTooltip.watchCombat());

    test("le module arme le suivi du combat dès son chargement", async () => {
        TargetDistanceTooltip.unwatchCombat();
        expect(registered.size).toBe(0);

        await import("../../src/hook/hover-token.hook.js");
        expect([...registered.values()].map(e => e.name)).toContain("hoverToken");
    });

    test("hors combat → aucune distance affichée", () => {
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip()).toBeNull();
    });

    test("combat créé mais pas démarré → aucune distance affichée", () => {
        game.combat = {started: false, combatant: {token: turnTokenAt(20)}};
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip()).toBeNull();
    });

    test("combat démarré → distance mesurée depuis le token dont c'est le tour", () => {
        startCombat(turnTokenAt(20));
        fire("hoverToken", tokenAt(0), true);
        expect(isShown()).toBe(true);
        expect(tooltip().textContent).toBe("4 FQCARDENGINE.TargetingPanelSquares");
    });

    test("survol du token dont c'est le tour → aucune distance affichée", () => {
        const turnToken = turnTokenAt(20);
        startCombat(turnToken);
        fire("hoverToken", {document: turnToken}, true);
        expect(tooltip()).toBeNull();
    });

    test("token du tour sur une autre scène → aucune distance affichée", () => {
        startCombat(turnTokenAt(20, {parent: {id: "autre-scene"}}));
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip()).toBeNull();
    });

    test("token du tour invisible pour l'utilisateur → aucune distance affichée", () => {
        startCombat(turnTokenAt(20, {object: {visible: false}}));
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip()).toBeNull();
    });

    test("changement de tour sous un curseur immobile → distance recalculée", () => {
        startCombat(turnTokenAt(20));
        fire("hoverToken", tokenAt(0), true);

        game.combat.combatant = {token: turnTokenAt(10)};
        fire("updateCombat");
        expect(tooltip().textContent).toBe("2 FQCARDENGINE.TargetingPanelSquares");
    });

    test("déplacement du token du tour sous un curseur immobile → distance recalculée", () => {
        const turnToken = turnTokenAt(20);
        startCombat(turnToken);
        fire("hoverToken", tokenAt(0), true);

        turnToken.x = 5;
        fire("updateToken");
        expect(tooltip().textContent).toBe("1 FQCARDENGINE.TargetingPanelSquare");
    });

    test("fin du combat sous un curseur immobile → infobulle masquée", () => {
        startCombat(turnTokenAt(20));
        fire("hoverToken", tokenAt(0), true);

        game.combat = null;
        fire("deleteCombat");
        expect(isShown()).toBe(false);
    });

    test("suppression du token survolé → infobulle masquée", () => {
        const hovered = tokenAt(0);
        startCombat(turnTokenAt(20));
        fire("hoverToken", hovered, true);

        fire("deleteToken", hovered.document);
        expect(isShown()).toBe(false);
    });

    test("suppression d'un autre token → infobulle conservée", () => {
        startCombat(turnTokenAt(20));
        fire("hoverToken", tokenAt(0), true);

        fire("deleteToken", {id: "autre"});
        expect(isShown()).toBe(true);
    });

    test("changement de scène → infobulle masquée, même si le combat suit", () => {
        startCombat(turnTokenAt(20));
        fire("hoverToken", tokenAt(0), true);

        fire("canvasTearDown");
        fire("updateCombat");
        expect(isShown()).toBe(false);
    });
});

describe("TargetDistanceTooltip — ciblage pendant un combat", () => {
    beforeEach(() => {
        TargetDistanceTooltip.watchCombat();
        startCombat(turnTokenAt(20));
    });

    test("le ciblage mesure depuis le lanceur, pas depuis le token du tour", () => {
        TargetDistanceTooltip.activate();
        fire("hoverToken", tokenAt(0), true);
        expect(tooltip().textContent).toBe("1 FQCARDENGINE.TargetingPanelSquare");
    });

    test("sortie du ciblage → l'infobulle revient au combat sans perdre ses hooks", () => {
        TargetDistanceTooltip.activate();
        fire("hoverToken", tokenAt(0), true);
        const armed = registered.size;

        TargetDistanceTooltip.deactivate();
        expect(registered.size).toBe(armed);
        expect(tooltip().textContent).toBe("4 FQCARDENGINE.TargetingPanelSquares");
    });

    test("fin du suivi du combat en plein ciblage → le ciblage garde l'infobulle", () => {
        TargetDistanceTooltip.activate();
        fire("hoverToken", tokenAt(0), true);

        TargetDistanceTooltip.unwatchCombat();
        expect(tooltip().textContent).toBe("1 FQCARDENGINE.TargetingPanelSquare");
    });
});
