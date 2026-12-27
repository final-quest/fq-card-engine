import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import fs from "fs";
import path from "path";
import HandStow from "../../src/domain/interface/window/hand-stow.js";

/**
 * Couvre le rangement de la main : quand un combat s'achève, les cartes qui
 * quittent une main sont sorties de la zone avant qu'elle soit vidée, posées
 * dans un calque à part là où elles étaient, et y jouent leur sortie l'une
 * après l'autre, de droite à gauche.
 *
 * La page de test ne calcule aucune mise en page : la pose de chaque carte est
 * donnée ici, comme `HandGlide.snapshot` la relèverait.
 */

/** L'instant de la fin du combat, et un instant juste après. */
const END = 50000;
const SOON = END + 400;

const FAN = "rotate(-4.00deg) translateY(-3.8px)";

let panel;
let zone;
let previousMatchMedia;

/**
 * Une carte de la main, capable de jouer une animation.
 *
 * @param {string} id        - L'identifiant de la carte.
 * @param {string} [stackId] - L'identifiant de la main qui la porte.
 *
 * @returns {HTMLElement} L'élément, posé dans la zone.
 */
function givenCard(id, stackId = "main") {
    const element = document.createElement("div");
    element.className = "fq-card";
    element.dataset.cardId = id;
    element.dataset.cardsId = stackId;
    element.dataset.cardUuid = "Cards." + stackId + ".Card." + id;
    element.setAttribute("draggable", "true");
    element.title = "Carte " + id;
    // La sortie d'une carte s'achève quand le test le décide.
    element.animate = vi.fn(() => {
        let settle;
        let fail;
        const finished = new Promise((resolve, reject) => {
            settle = resolve;
            fail = reject;
        });
        return {finished, settle, fail};
    });
    zone.append(element);
    return element;
}

/**
 * La pose d'une carte dans sa main, telle que relevée avant le redessin.
 *
 * @param {number} left   - Son bord gauche dans la zone.
 * @param {string} [pose] - Sa transformation d'éventail.
 *
 * @returns {object} La pose.
 */
const poseAt = (left, pose = FAN) => ({left, top: 4, width: 94, height: 130, pose});

/**
 * Les poses de plusieurs cartes, espacées comme dans une main.
 *
 * @param {string[]} ids - Les identifiants des cartes, de gauche à droite.
 *
 * @returns {Map<string, object>} La pose de chaque carte.
 */
const posesOf = ids => new Map(ids.map((id, rank) => [id, poseAt(rank * 70)]));

/**
 * Range la main : aucune carte n'y reste, sauf celles que l'on nomme.
 *
 * @param {string[]} ids      - Les cartes dont la pose a été relevée.
 * @param {string[]} [kept]   - Celles qui restent en main.
 * @param {number}   [now]    - L'instant du redessin.
 *
 * @returns {number} Le nombre de cartes rangées.
 */
const stow = (ids, kept = [], now = SOON) => HandStow.play(zone, posesOf(ids), {stackId: "main", kept: new Set(kept)}, now);

/** Le calque des cartes qui partent, s'il existe. */
const layerOf = () => panel.querySelector(".fq-hand-stow");

/** Laisse passer les suites des promesses de fin d'animation. */
const settled = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
    previousMatchMedia = window.matchMedia;
    panel = document.createElement("div");
    panel.className = "fq-hand-panel";
    zone = document.createElement("div");
    zone.className = "fq-card-zone";
    panel.append(zone);
    document.body.append(panel);
    HandStow.open(END);
});

afterEach(() => {
    window.matchMedia = previousMatchMedia;
    HandStow.close();
    panel.remove();
});

describe("open / close / isOpen — les cartes ne sont rangées que dans les instants qui suivent un combat", () => {
    it("fermée tant qu'aucun combat ne s'est achevé", () => {
        HandStow.close();

        expect(HandStow.isOpen(END)).toBe(false);
    });

    it("ouverte dès la fin du combat, pour dix secondes", () => {
        expect(HandStow.isOpen(END)).toBe(true);
        expect(HandStow.isOpen(END + HandStow.WINDOW_MS - 1)).toBe(true);
        expect(HandStow.isOpen(END + HandStow.WINDOW_MS)).toBe(false);
        expect(HandStow.WINDOW_MS).toBe(10000);
    });

    it("un combat qui commence la referme aussitôt", () => {
        HandStow.close();

        expect(HandStow.isOpen(END + 1)).toBe(false);
    });

    it("sans instant donné, l'horloge fait foi", () => {
        HandStow.close();
        HandStow.open();

        expect(HandStow.isOpen()).toBe(true);
        expect(HandStow.isOpen(Date.now() + HandStow.WINDOW_MS + 1000)).toBe(false);
    });
});

describe("play — les cartes qui partent sont sorties de la main et posées à part", () => {
    it("toutes les cartes quittent la zone pour le calque, dans l'ordre de la main", () => {
        const cards = ["c1", "c2", "c3"].map(id => givenCard(id));

        expect(stow(["c1", "c2", "c3"])).toBe(3);

        expect(zone.children).toHaveLength(0);
        expect([...layerOf().children]).toEqual(cards);
    });

    it("le calque est posé juste avant la zone, caché des lecteurs d'écran", () => {
        givenCard("c1");

        stow(["c1"]);

        expect(layerOf().nextElementSibling).toBe(zone);
        expect(layerOf().getAttribute("aria-hidden")).toBe("true");
        expect(layerOf().className).toBe(HandStow.LAYER_CLASS);
    });

    it("chaque carte garde dans le calque la place, la taille et l'inclinaison qu'elle avait", () => {
        const card = givenCard("c2");

        stow(["c1", "c2"], ["c1"]);

        expect(card.style.left).toBe("70px");
        expect(card.style.top).toBe("4px");
        expect(card.style.width).toBe("94px");
        expect(card.style.height).toBe("130px");
        expect(card.style.transform).toBe(FAN);
    });

    it("une carte sans inclinaison est posée à plat", () => {
        const card = givenCard("c1");
        card.style.transform = "rotate(9deg)";

        HandStow.play(zone, new Map([["c1", poseAt(0, "")]]), {stackId: "main", kept: new Set()}, SOON);

        expect(card.style.transform).toBe("none");
    });

    it("le calque suit la zone là où elle est, défilement de côté compris", () => {
        givenCard("c1");
        Object.defineProperty(zone, "offsetLeft", {configurable: true, get: () => 128});
        Object.defineProperty(zone, "offsetTop", {configurable: true, get: () => 12});
        zone.style.transform = "translateX(-37px)";

        stow(["c1"]);

        expect(layerOf().style.left).toBe("128px");
        expect(layerOf().style.top).toBe("12px");
        expect(layerOf().style.transform).toBe("translateX(-37px)");
    });

    it("une carte qui part n'est plus une carte de la main : ni identifiant, ni glisser, ni infobulle", () => {
        const card = givenCard("c1");

        stow(["c1"]);

        expect(card.dataset.cardId).toBeUndefined();
        expect(card.dataset.cardsId).toBeUndefined();
        expect(card.dataset.cardUuid).toBeUndefined();
        expect(card.hasAttribute("draggable")).toBe(false);
        expect(card.hasAttribute("title")).toBe(false);
        expect(panel.querySelectorAll(HandStow.CARD_SELECTOR)).toHaveLength(0);
    });

    it("elle garde son apparence — grisée, armée — mais plus sa transition de jouabilité", () => {
        const card = givenCard("c1");
        card.classList.add("fq-card--unplayable", "fq-card--prepared", "fq-card--dim", "fq-card--wake", "fq-card--shine");

        stow(["c1"]);

        expect([...card.classList]).toEqual(["fq-card", "fq-card--unplayable", "fq-card--prepared"]);
    });

    it("les cartes qui restent en main ne sont pas touchées", () => {
        const stays = givenCard("c1");
        const leaves = givenCard("c2");

        expect(stow(["c1", "c2"], ["c1"])).toBe(1);

        expect([...zone.children]).toEqual([stays]);
        expect(stays.dataset.cardId).toBe("c1");
        expect(stays.animate).not.toHaveBeenCalled();
        expect([...layerOf().children]).toEqual([leaves]);
    });
});

describe("play — la sortie : chaque carte s'enfonce et s'efface, de droite à gauche", () => {
    it("la dernière carte de la main part la première, 38 ms entre deux voisines", () => {
        const cards = ["c1", "c2", "c3", "c4"].map(id => givenCard(id));

        stow(["c1", "c2", "c3", "c4"]);

        expect(cards.map(card => card.animate.mock.calls[0][1].delay)).toEqual([114, 76, 38, 0]);
        expect(HandStow.STEP_MS).toBe(38);
    });

    it("le rang se compte parmi les cartes qui partent, pas parmi toute la main", () => {
        const cards = ["c1", "c2", "c3", "c4"].map(id => givenCard(id));

        stow(["c1", "c2", "c3", "c4"], ["c1", "c3"]);

        expect(cards[1].animate.mock.calls[0][1].delay).toBe(38);
        expect(cards[3].animate.mock.calls[0][1].delay).toBe(0);
    });

    it("300 ms, d'abord hésitante puis vive, et la carte reste effacée", () => {
        const card = givenCard("c1");

        stow(["c1"]);

        expect(card.animate).toHaveBeenCalledExactlyOnceWith(expect.any(Array),
            {duration: 300, delay: 0, easing: "cubic-bezier(0.5, 0, 0.8, 0.4)", fill: "forwards"});
    });

    it("elle descend d'un tiers de sa hauteur, rétrécit un peu et s'efface, sans perdre son inclinaison", () => {
        const card = givenCard("c1");

        stow(["c1"]);

        expect(card.animate.mock.calls[0][0]).toEqual([
            {opacity: 1, transform: `translateY(0px) ${FAN} scale(1)`},
            {opacity: 0, transform: `translateY(44.2px) ${FAN} scale(0.9)`}
        ]);
    });

    it("la descente est à la mesure de la carte : une miniature descend moins", () => {
        const card = givenCard("c1");

        HandStow.play(zone, new Map([["c1", {left: 0, top: 0, width: 35, height: 49, pose: FAN}]]), {stackId: "main", kept: new Set()}, SOON);

        expect(card.animate.mock.calls[0][0][1].transform).toBe(`translateY(16.7px) ${FAN} scale(0.9)`);
    });
});

describe("play — une fois partie, la carte disparaît, et le calque avec la dernière", () => {
    it("la carte est retirée à la fin de sa sortie ; le calque reste tant qu'il en porte", async () => {
        const [first, second] = ["c1", "c2"].map(id => givenCard(id));

        stow(["c1", "c2"]);
        second.animate.mock.results[0].value.settle();
        await settled();

        expect(second.isConnected).toBe(false);
        expect(first.isConnected).toBe(true);
        expect(layerOf()).not.toBeNull();
    });

    it("la dernière carte partie, le calque est retiré", async () => {
        const cards = ["c1", "c2"].map(id => givenCard(id));

        stow(["c1", "c2"]);
        cards.forEach(card => card.animate.mock.results[0].value.settle());
        await settled();

        expect(layerOf()).toBeNull();
        expect(panel.querySelectorAll(".fq-card")).toHaveLength(0);
    });

    it("une sortie interrompue retire la carte tout autant", async () => {
        const card = givenCard("c1");

        stow(["c1"]);
        card.animate.mock.results[0].value.fail(new Error("annulée"));
        await settled();

        expect(card.isConnected).toBe(false);
        expect(layerOf()).toBeNull();
    });

    it("un navigateur qui ne rend aucune animation : la carte est retirée aussitôt", async () => {
        const card = givenCard("c1");
        card.animate = vi.fn();

        stow(["c1"]);
        await settled();

        expect(card.isConnected).toBe(false);
        expect(layerOf()).toBeNull();
    });

    it("la main redessinée pendant ce temps ne touche pas aux cartes qui partent", () => {
        const cards = ["c1", "c2"].map(id => givenCard(id));
        stow(["c1", "c2"]);

        // Une carte innée revient : la zone est vidée puis regarnie.
        zone.replaceChildren();
        givenCard("innee");
        const again = stow(["innee"], ["innee"]);

        expect(again).toBe(0);
        expect([...layerOf().children]).toEqual(cards);
        expect(zone.children).toHaveLength(1);
    });

    it("un second rangement pendant le premier reprend le même calque", () => {
        givenCard("c1");
        stow(["c1"]);
        const layer = layerOf();
        givenCard("c2");

        stow(["c2"]);

        expect(panel.querySelectorAll(".fq-hand-stow")).toHaveLength(1);
        expect(layerOf()).toBe(layer);
        expect(layer.children).toHaveLength(2);
    });
});

describe("play — ce qui n'est pas rangé", () => {
    /**
     * Vérifie que rien n'a bougé : la carte est restée dans la zone, intacte.
     *
     * @param {HTMLElement} card - La carte.
     *
     * @returns {void}
     */
    function expectUntouched(card) {
        expect(card.parentElement).toBe(zone);
        expect(card.dataset.cardId).toBe("c1");
        expect(card.animate).not.toHaveBeenCalled();
        expect(layerOf()).toBeNull();
    }

    it("en plein combat — la fenêtre est fermée : la carte disparaîtra d'un coup", () => {
        const card = givenCard("c1");
        HandStow.close();

        expect(stow(["c1"])).toBe(0);
        expectUntouched(card);
    });

    it("trop longtemps après la fin du combat", () => {
        const card = givenCard("c1");

        expect(stow(["c1"], [], END + HandStow.WINDOW_MS)).toBe(0);
        expectUntouched(card);
    });

    it("animations réduites", () => {
        const card = givenCard("c1");
        window.matchMedia = vi.fn(() => ({matches: true}));

        expect(stow(["c1"])).toBe(0);
        expectUntouched(card);
    });

    it("main qui n'était pas affichée : aucune pose relevée", () => {
        const card = givenCard("c1");

        expect(HandStow.play(zone, new Map(), {stackId: "main", kept: new Set()}, SOON)).toBe(0);
        expect(HandStow.play(zone, null, {stackId: "main", kept: new Set()}, SOON)).toBe(0);
        expectUntouched(card);
    });

    it("carte dont la pose n'a pas été relevée", () => {
        const card = givenCard("c1");

        expect(stow(["autre"])).toBe(0);
        expectUntouched(card);
    });

    it("barre qui change de personnage : les cartes de l'ancienne main ne se rangent pas", () => {
        const card = givenCard("c1", "ancienne");

        expect(stow(["c1"])).toBe(0);
        expectUntouched(card);
    });

    it("carte déjà effacée par son envol", () => {
        const card = givenCard("c1");
        card.style.opacity = "0";

        expect(stow(["c1"])).toBe(0);
        expectUntouched(card);
    });

    it("carte encore cachée", () => {
        const card = givenCard("c1");
        card.style.visibility = "hidden";

        expect(stow(["c1"])).toBe(0);
        expectUntouched(card);
    });

    it("navigateur sans animations pilotées par le code", () => {
        const card = givenCard("c1");
        const animate = card.animate;
        card.animate = undefined;

        expect(stow(["c1"])).toBe(0);
        expect(card.parentElement).toBe(zone);
        expect(animate).not.toHaveBeenCalled();
        expect(layerOf()).toBeNull();
    });

    it("zone qui n'est plus dans la page, ou absente", () => {
        const card = givenCard("c1");
        zone.remove();

        expect(stow(["c1"])).toBe(0);
        expect(HandStow.play(null, posesOf(["c1"]), {stackId: "main", kept: new Set()}, SOON)).toBe(0);
        expect(card.parentElement).toBe(zone);
        expect(card.animate).not.toHaveBeenCalled();
    });
});

describe("Feuille de style de la main — le calque des cartes qui partent", () => {
    const css = fs.readFileSync(path.join(process.cwd(), "styles/card-engine/hand.css"), "utf-8").replace(/\/\*[\s\S]*?\*\//g, "");

    /**
     * Les déclarations de la règle qui porte exactement ce sélecteur, seul ou
     * dans une liste.
     *
     * @param {string} selector - Le sélecteur recherché.
     *
     * @returns {Object<string, string>} Ses propriétés et leurs valeurs.
     */
    function ruleOf(selector) {
        for (const [, prelude, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
            if (prelude.split(",").map(part => part.trim()).includes(selector)) {
                return Object.fromEntries(body.split(";").map(line => line.trim()).filter(Boolean)
                    .map(line => [line.slice(0, line.indexOf(":")).trim(), line.slice(line.indexOf(":") + 1).trim()]));
            }
        }
        return {};
    }

    it("le calque porte la classe que le code lui donne", () => {
        expect(ruleOf("." + HandStow.LAYER_CLASS)).not.toEqual({});
    });

    it("il est posé sur la zone sans y prendre de place, derrière les cartes qui restent, et ne prend aucun clic", () => {
        expect(ruleOf(".fq-hand-stow")).toEqual({"position": "absolute", "z-index": "0", "width": "0", "height": "0", "pointer-events": "none"});
    });

    it.each([".fq-hand-stow .fq-card", ".fq-hand-stow .fq-card-engine-card"])("%s : placée par le code, sans marge de chevauchement, sans transition ni clic", (selector) => {
        expect(ruleOf(selector)).toEqual({"position": "absolute", "margin": "0 !important", "transition": "none", "pointer-events": "none"});
    });
});
