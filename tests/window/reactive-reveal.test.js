import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import ReactiveReveal from "../../src/domain/interface/window/reactive-reveal.js";
import DisplayCard from "../../src/domain/interface/card-svg/display-card.js";
import Constants from "../../src/domain/constants.js";

/**
 * Révélation d'une carte réactive : ce qu'elle montre (une carte à deux côtés
 * qui tourne comme une toupie — la face pour son porteur et son dos, ou le dos
 * seul d'une carte cachée), où elle se pose (au-dessus du jeton, entière dans la
 * fenêtre, en le suivant), ce qu'elle refuse de montrer, et le ménage une fois
 * passée.
 */

const TOKEN_UUID = "Scene.fight.Token.tAmseht";
const CARD_UUID = "Cards.handAmseht.Card.riposte";

// La fenêtre de test, et la durée au bout de laquelle la carte est retirée.
const VIEWPORT = {width: 1000, height: 800};
const GONE_AFTER_MS = 1750 + 80;

// La place qu'il faut à la carte d'un côté de son jeton : sa hauteur (164 px de
// large, au rapport de `card-svg.hbs`), l'écart avec le jeton, la marge de la fenêtre.
const ROOM = 164 * (693 / 508) + 10 + 8;
// Un second jeton, au même endroit que le premier.
const OTHER_UUID = "Scene.fight.Token.tTwin";

let documents;
let token;
let card;
let bearer;
// Le décalage de la vue : un point de la scène est à l'écran là où il est, plus ce décalage.
let pan;

/** L'annonce d'une carte, telle qu'elle arrive du réseau. */
const announcement = (overrides = {}) => ({
    token: TOKEN_UUID, card: CARD_UUID, choice: "contre", xValue: null, yValue: null, hidden: false, ...overrides
});

const reveals = () => [...document.querySelectorAll(".fq-reactive-reveal")];

/** La valeur en pixels d'une propriété personnalisée de la révélation. */
const px = (element, name) => parseFloat(element.style.getPropertyValue(name));

/** Laisse passer le rendu du gabarit, sans faire avancer l'horloge. */
const rendered = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
    document.body.innerHTML = "";
    vi.useFakeTimers();
    vi.stubGlobal("innerWidth", VIEWPORT.width);
    vi.stubGlobal("innerHeight", VIEWPORT.height);

    bearer = {id: "amseht", name: "Amseht"};
    // Un jeton de 100 px dont le centre est en (500, 450) : sa tête est en (500, 400).
    token = {center: {x: 500, y: 450}, h: 100, w: 100, visible: true, destroyed: false, actor: bearer};
    card = {
        uuid: CARD_UUID, name: "Riposte", face: 0,
        faces: [{img: "cards/riposte.png", text: "Renvoie le coup"}],
        back: {img: "cards/back.png"},
        system: {fq: {class: "monk", choices: [
            {name: "parade", action: "1", reactive: false},
            {name: "contre", action: "2", damage: "2d6", reactive: true}
        ]}}
    };
    documents = {
        [TOKEN_UUID]: {uuid: TOKEN_UUID, object: token},
        [OTHER_UUID]: {uuid: OTHER_UUID, object: {...token}},
        [CARD_UUID]: card
    };
    globalThis.fromUuidSync = uuid => documents[uuid];

    pan = {x: 0, y: 0};
    game.canvas = {
        stage: {scale: {x: 1}},
        clientCoordinatesFromCanvas: point => ({x: point.x + pan.x, y: point.y + pan.y})
    };
    vi.spyOn(DisplayCard, "fitDescriptionSize").mockImplementation(() => {});
    vi.spyOn(foundry.applications.handlebars, "renderTemplate")
        .mockImplementation(async (_template, data) => `<svg data-name="${data.name}"></svg>`);
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    document.body.innerHTML = "";
});

describe("ReactiveReveal — ce que la carte montre", () => {
    it("pose la carte face visible, dans le visuel commun à toutes les cartes", async () => {
        ReactiveReveal.show(announcement());
        await rendered();

        const [reveal] = reveals();
        expect(reveals()).toHaveLength(1);
        expect(reveal.parentElement).toBe(document.body);
        expect(reveal.getAttribute("aria-hidden")).toBe("true");
        expect(reveal.querySelector(".fq-reactive-reveal-card svg").dataset.name).toBe("Riposte");
        expect(foundry.applications.handlebars.renderTemplate).toHaveBeenCalledExactlyOnceWith(
            "modules/fq-card-engine/src/templates/partials/card-svg.hbs", expect.any(Object));
        expect(DisplayCard.fitDescriptionSize).toHaveBeenCalledExactlyOnceWith(reveal);
    });

    it("lui donne deux côtés pour qu'elle tourne comme une toupie : sa face, puis son dos", async () => {
        ReactiveReveal.show(announcement());
        await rendered();

        const spin = reveals()[0].querySelector(".fq-reactive-reveal-card > .fq-reactive-reveal-spin");
        const sides = [...spin.children];
        expect(sides.map(side => side.className)).toEqual(
            ["fq-reactive-reveal-side", "fq-reactive-reveal-side fq-reactive-reveal-side--back"]);
        // Le côté qu'on lit à l'arrêt porte la carte ; l'autre, son dos.
        expect(sides[0].querySelector("svg")).not.toBeNull();
        expect(sides[0].querySelector("img")).toBeNull();
        expect(sides[1].querySelector("img").getAttribute("src")).toBe("cards/back.png");
        expect(sides[1].querySelector("img").getAttribute("alt")).toBe("");
        expect(sides[1].querySelector("svg")).toBeNull();
        expect(spin.parentElement.classList.contains("fq-reactive-reveal-card--single")).toBe(false);
    });

    it("n'a qu'un côté, visible des deux, quand la carte n'a pas de dos connu", async () => {
        card.back = {};

        ReactiveReveal.show(announcement());
        await rendered();

        const spin = reveals()[0].querySelector(".fq-reactive-reveal-spin");
        expect(spin.children).toHaveLength(1);
        expect(spin.children[0].querySelector("svg").dataset.name).toBe("Riposte");
        expect(spin.parentElement.classList.contains("fq-reactive-reveal-card--single")).toBe(true);
    });

    it("donne au gabarit l'illustration, le nom, la description et les bulles du CHOIX joué", async () => {
        ReactiveReveal.show(announcement({choice: "contre"}));
        await rendered();

        const [, data] = foundry.applications.handlebars.renderTemplate.mock.calls[0];
        // `reactive` ne vaut vrai que pour le choix « contre ».
        expect(data).toMatchObject({img: "cards/riposte.png", name: "Riposte", reactive: true, fqClass: "monk"});
        expect(data.description).toContain("Renvoie le coup");
        expect(data.svgUid).toBeDefined();
        expect(data.titleSize).toBe(DisplayCard.getTitleSizeForCardSvg("Riposte"));
        expect(data.descriptionSize).toBe(DisplayCard.getDescriptionSizeForCardSvg(data.description));
    });

    it("retombe sur le premier choix quand le choix annoncé n'existe plus", async () => {
        ReactiveReveal.show(announcement({choice: "disparu"}));
        await rendered();

        expect(foundry.applications.handlebars.renderTemplate.mock.calls[0][1].reactive).toBe(false);
    });

    it("calcule la carte pour son PORTEUR, pas pour celui qui regarde", async () => {
        const seen = [];
        vi.spyOn(DisplayCard, "getDescriptionFromCard").mockImplementation(() => {
            seen.push(Constants.actorCurrent);
            return "texte";
        });

        ReactiveReveal.show(announcement());
        await rendered();

        expect(seen).toEqual([bearer]);
        // Le regard du porteur ne dure que le temps du calcul.
        expect(Constants.actorCurrent).not.toBe(bearer);
    });

    it("passe à la description les valeurs de X et Y retenues à la préparation", async () => {
        const describe = vi.spyOn(DisplayCard, "getDescriptionFromCard").mockReturnValue("texte");

        ReactiveReveal.show(announcement({xValue: 3, yValue: 2}));
        await rendered();

        expect(describe).toHaveBeenCalledExactlyOnceWith(card, 0, {xValue: 3, yValue: 2});
    });

    it("laisse X et Y symboliques quand la préparation n'en a pas fixé", async () => {
        const describe = vi.spyOn(DisplayCard, "getDescriptionFromCard").mockReturnValue("texte");

        ReactiveReveal.show(announcement());
        await rendered();

        expect(describe).toHaveBeenCalledExactlyOnceWith(card, 0, {xValue: undefined, yValue: undefined});
    });

    it("ne touche pas aux choix de la carte en calculant ses bulles", async () => {
        const before = JSON.stringify(card.system.fq.choices);
        vi.spyOn(DisplayCard, "buildBubbleData").mockImplementation(choice => {
            choice.action = "modifié";
            return {};
        });

        ReactiveReveal.show(announcement());
        await rendered();

        expect(JSON.stringify(card.system.fq.choices)).toBe(before);
    });

    it.each([
        ["annoncée face cachée", {hidden: true}, {}],
        ["face cachée chez ce client", {}, {face: null}],
        ["sans aucun choix à montrer", {}, {system: {fq: {choices: []}}}],
        ["sans données de jeu", {}, {system: {}}]
    ])("ne montre que le dos d'une carte %s", async (_label, overrides, cardOverrides) => {
        Object.assign(card, cardOverrides);

        ReactiveReveal.show(announcement(overrides));
        await rendered();

        const [reveal] = reveals();
        const sides = [...reveal.querySelector(".fq-reactive-reveal-spin").children];
        // Elle tourne aussi : son dos est porté des deux côtés, jamais sa face.
        expect(sides.map(side => side.className)).toEqual(
            ["fq-reactive-reveal-side", "fq-reactive-reveal-side fq-reactive-reveal-side--back"]);
        expect(sides.map(side => side.querySelector("img").getAttribute("src"))).toEqual(["cards/back.png", "cards/back.png"]);
        expect(sides.map(side => side.querySelector("img").getAttribute("alt"))).toEqual(["", ""]);
        expect(reveal.querySelector("svg")).toBeNull();
        expect(reveal.querySelector(".fq-reactive-reveal-card--single")).toBeNull();
        expect(foundry.applications.handlebars.renderTemplate).not.toHaveBeenCalled();
    });

    it("ne pose rien pour une carte cachée qui n'a pas de dos", async () => {
        card.back = {};

        await ReactiveReveal.show(announcement({hidden: true}));

        expect(reveals()).toHaveLength(0);
    });
});

describe("ReactiveReveal — où elle se pose", () => {
    it("s'ancre sur la tête du jeton, centrée sur lui, à sa taille d'écran fixe", async () => {
        ReactiveReveal.show(announcement());
        await rendered();

        const [reveal] = reveals();
        expect(px(reveal, "--reveal-x")).toBe(500);
        expect(px(reveal, "--reveal-y")).toBe(400);
        expect(px(reveal, "--reveal-w")).toBe(164);
        // Elle surgit du centre du jeton : la moitié de sa hauteur à l'écran.
        expect(px(reveal, "--reveal-token-half")).toBe(50);
    });

    it("part du centre du jeton TEL QU'IL EST À L'ÉCRAN : la moitié de sa hauteur, au zoom de la vue", async () => {
        game.canvas.stage.scale.x = 0.5;

        ReactiveReveal.show(announcement());
        await rendered();

        expect(px(reveals()[0], "--reveal-token-half")).toBe(25);
    });

    it("se passe du zoom et de la hauteur quand le canvas ne les donne pas", async () => {
        delete game.canvas.stage;
        delete token.h;

        ReactiveReveal.show(announcement());
        await rendered();

        const [reveal] = reveals();
        // Sans hauteur, la tête du jeton est son centre.
        expect(px(reveal, "--reveal-y")).toBe(450);
        expect(px(reveal, "--reveal-token-half")).toBe(0);
    });

    it.each([
        ["à gauche", {x: -450, y: 0}, 90, 400],
        ["à droite", {x: 800, y: 0}, 910, 400],
        ["en bas", {x: 0, y: 900}, 500, 792]
    ])("reste entière dans la fenêtre quand le jeton sort %s", async (_label, offset, x, y) => {
        pan = offset;

        ReactiveReveal.show(announcement());
        await rendered();

        const [reveal] = reveals();
        expect(px(reveal, "--reveal-x")).toBe(x);
        expect(px(reveal, "--reveal-y")).toBe(y);
        expect(reveal.classList.contains("fq-reactive-reveal--below")).toBe(false);
    });

    it("se tient au-dessus du jeton dès qu'elle y a tout juste sa place, pas avant", async () => {
        // La tête du jeton est à la hauteur exacte qu'il faut à la carte : sa hauteur, l'écart, la marge.
        game.canvas.clientCoordinatesFromCanvas = () => ({x: 500, y: ROOM});
        ReactiveReveal.show(announcement());
        await rendered();
        expect(reveals()[0].classList.contains("fq-reactive-reveal--below")).toBe(false);
        expect(px(reveals()[0], "--reveal-y")).toBe(Math.round(ROOM));

        // Un rien plus haut, elle n'y tient plus : elle passe dessous.
        document.body.innerHTML = "";
        game.canvas.clientCoordinatesFromCanvas = () => ({x: 500, y: ROOM - 0.001});
        ReactiveReveal.show(announcement({token: OTHER_UUID}));
        await rendered();
        expect(reveals()[0].classList.contains("fq-reactive-reveal--below")).toBe(true);
    });

    it("passe SOUS le jeton quand le haut de la fenêtre ne lui laisse pas la place : elle ne le recouvre pas", async () => {
        // La tête du jeton est à 10 px du haut de la fenêtre, ses pieds à 110.
        pan = {x: 0, y: -390};

        ReactiveReveal.show(announcement());
        await rendered();

        const [reveal] = reveals();
        expect(reveal.classList.contains("fq-reactive-reveal--below")).toBe(true);
        // L'ancrage est le bas du jeton.
        expect(px(reveal, "--reveal-y")).toBe(110);
        expect(px(reveal, "--reveal-x")).toBe(500);
    });

    it("compte les pieds du jeton à sa taille d'écran, au zoom de la vue", async () => {
        game.canvas.stage.scale.x = 0.5;
        pan = {x: 0, y: -390};

        ReactiveReveal.show(announcement());
        await rendered();

        // Un jeton de 100 px vu à moitié : ses pieds sont 50 px sous sa tête.
        expect(px(reveals()[0], "--reveal-y")).toBe(60);
    });

    it("reste au-dessus, au plus près, quand la place manque aussi dessous", async () => {
        // Une fenêtre trop basse pour loger la carte d'un côté ou de l'autre du jeton.
        vi.stubGlobal("innerHeight", 300);
        pan = {x: 0, y: -300};

        ReactiveReveal.show(announcement());
        await rendered();

        const [reveal] = reveals();
        expect(reveal.classList.contains("fq-reactive-reveal--below")).toBe(false);
        expect(Math.abs(px(reveal, "--reveal-y") - ROOM)).toBeLessThanOrEqual(1);
    });

    it("passe dessous tant que la carte y tient tout juste, pas un rien de moins", async () => {
        pan = {x: 0, y: -390};
        // Les pieds du jeton sont à 110 : il faut à la carte la même place dessous, exactement.
        vi.stubGlobal("innerHeight", 110 + ROOM);
        ReactiveReveal.show(announcement());
        await rendered();
        expect(reveals()[0].classList.contains("fq-reactive-reveal--below")).toBe(true);

        document.body.innerHTML = "";
        vi.stubGlobal("innerHeight", 110 + ROOM - 0.001);
        ReactiveReveal.show(announcement({token: OTHER_UUID}));
        await rendered();
        expect(reveals()[0].classList.contains("fq-reactive-reveal--below")).toBe(false);
    });

    it("change de côté en suivant son jeton : remonte au-dessus dès que la place revient", async () => {
        pan = {x: 0, y: -390};
        ReactiveReveal.show(announcement());
        await rendered();
        const [reveal] = reveals();
        expect(reveal.classList.contains("fq-reactive-reveal--below")).toBe(true);

        pan = {x: 0, y: 0};
        vi.advanceTimersToNextFrame();

        expect(reveal.classList.contains("fq-reactive-reveal--below")).toBe(false);
        expect(px(reveal, "--reveal-y")).toBe(400);
    });

    it("suit son jeton image par image quand la vue glisse", async () => {
        ReactiveReveal.show(announcement());
        await rendered();
        const [reveal] = reveals();

        pan = {x: 120, y: -60};
        vi.advanceTimersToNextFrame();

        expect(px(reveal, "--reveal-x")).toBe(620);
        expect(px(reveal, "--reveal-y")).toBe(340);

        token.center = {x: 300, y: 550};
        vi.advanceTimersToNextFrame();

        expect(px(reveal, "--reveal-x")).toBe(420);
        expect(px(reveal, "--reveal-y")).toBe(440);
    });
});

describe("ReactiveReveal — ce qu'elle refuse de montrer", () => {
    it.each([
        ["sans annonce", () => undefined],
        ["sans jeton désigné", () => announcement({token: null})],
        ["pour un jeton qui n'existe plus", () => announcement({token: "Scene.fight.Token.gone"})],
        ["pour une carte qui n'existe plus", () => announcement({card: "Cards.handAmseht.Card.gone"})],
        ["pour une carte désignée autrement que par son uuid", () => announcement({card: {uuid: CARD_UUID}})]
    ])("ne pose rien %s", async (_label, build) => {
        await ReactiveReveal.show(build());

        expect(reveals()).toHaveLength(0);
        expect(foundry.applications.handlebars.renderTemplate).not.toHaveBeenCalled();
    });

    it("ne pose rien quand le jeton est sur une autre scène que celle affichée", async () => {
        documents[TOKEN_UUID].object = null;

        await ReactiveReveal.show(announcement());

        expect(reveals()).toHaveLength(0);
    });

    it("ne trahit ni la carte ni la place d'un jeton que ce client ne voit pas", async () => {
        token.visible = false;

        await ReactiveReveal.show(announcement());

        expect(reveals()).toHaveLength(0);
        expect(foundry.applications.handlebars.renderTemplate).not.toHaveBeenCalled();
    });

    it("ne pose rien sur un jeton déjà détruit, et ne rend même pas la carte", async () => {
        token.destroyed = true;

        await ReactiveReveal.show(announcement());

        expect(reveals()).toHaveLength(0);
        expect(foundry.applications.handlebars.renderTemplate).not.toHaveBeenCalled();
    });

    it("ne pose rien sur un jeton dont ce client ne sait pas s'il le voit", async () => {
        delete token.visible;

        await ReactiveReveal.show(announcement());

        expect(reveals()).toHaveLength(0);
    });

    it("renonce si le jeton disparaît pendant le rendu de la carte", async () => {
        foundry.applications.handlebars.renderTemplate.mockImplementation(async () => {
            token.destroyed = true;
            return "<svg></svg>";
        });

        await ReactiveReveal.show(announcement());

        expect(reveals()).toHaveLength(0);
    });

    it("lit la carte AVANT le rendu : elle peut quitter la main dans l'instant qui suit", async () => {
        const shown = ReactiveReveal.show(announcement());
        // La carte part à la défausse pendant que le gabarit se rend.
        delete documents[CARD_UUID];
        card.faces = [];
        card.system = {};
        await rendered();

        expect(reveals()[0].querySelector("svg").dataset.name).toBe("Riposte");
        await vi.advanceTimersByTimeAsync(GONE_AFTER_MS);
        await shown;
    });

    it("consigne une mise en scène qui échoue, sans jamais lever", async () => {
        const error = new Error("gabarit introuvable");
        vi.spyOn(console, "error").mockImplementation(() => {});
        foundry.applications.handlebars.renderTemplate.mockRejectedValue(error);

        await expect(ReactiveReveal.show(announcement())).resolves.toBeUndefined();

        expect(console.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("Révélation"), error);
        expect(reveals()).toHaveLength(0);
    });
});

describe("ReactiveReveal — le ménage", () => {
    it("reste le temps de l'animation, puis quitte la page et tient sa promesse", async () => {
        let done = false;
        ReactiveReveal.show(announcement()).then(() => {
            done = true;
        });
        await rendered();

        await vi.advanceTimersByTimeAsync(GONE_AFTER_MS - 1);
        expect(reveals()).toHaveLength(1);
        expect(done).toBe(false);

        await vi.advanceTimersByTimeAsync(1);
        expect(reveals()).toHaveLength(0);
        expect(done).toBe(true);
    });

    it("cesse de suivre son jeton une fois partie", async () => {
        ReactiveReveal.show(announcement());
        await rendered();
        const [reveal] = reveals();
        await vi.advanceTimersByTimeAsync(GONE_AFTER_MS);
        const place = vi.spyOn(game.canvas, "clientCoordinatesFromCanvas");

        pan = {x: 300, y: 0};
        await vi.advanceTimersByTimeAsync(200);

        expect(place).not.toHaveBeenCalled();
        expect(px(reveal, "--reveal-x")).toBe(500);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("part avec son jeton : supprimé en pleine révélation, il emporte sa carte", async () => {
        let done = false;
        ReactiveReveal.show(announcement()).then(() => {
            done = true;
        });
        await rendered();
        expect(reveals()).toHaveLength(1);

        token.destroyed = true;
        vi.advanceTimersToNextFrame();
        await rendered();

        expect(reveals()).toHaveLength(0);
        expect(done).toBe(true);
        expect(vi.getTimerCount()).toBe(0);
    });

    it("une carte chasse l'autre au-dessus d'un même jeton", async () => {
        let firstDone = false;
        ReactiveReveal.show(announcement({choice: "parade"})).then(() => {
            firstDone = true;
        });
        await rendered();
        const [first] = reveals();

        await vi.advanceTimersByTimeAsync(600);
        ReactiveReveal.show(announcement({choice: "contre"}));
        await rendered();

        expect(reveals()).toHaveLength(1);
        expect(reveals()[0]).not.toBe(first);
        expect(firstDone).toBe(true);

        // La seconde vit sa propre durée : la fin prévue de la première ne l'emporte pas.
        await vi.advanceTimersByTimeAsync(GONE_AFTER_MS - 600);
        expect(reveals()).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(600);
        expect(reveals()).toHaveLength(0);
    });

    it("laisse vivre ensemble les cartes de deux jetons différents", async () => {
        const other = {center: {x: 200, y: 300}, h: 100, visible: true, destroyed: false, actor: {id: "pakhur"}};
        documents["Scene.fight.Token.tPakhur"] = {object: other};

        ReactiveReveal.show(announcement());
        ReactiveReveal.show(announcement({token: "Scene.fight.Token.tPakhur"}));
        await rendered();

        expect(reveals().map(reveal => px(reveal, "--reveal-x")).sort()).toEqual([200, 500]);

        await vi.advanceTimersByTimeAsync(GONE_AFTER_MS);
        expect(reveals()).toHaveLength(0);
    });

    it("une carte passée ne retient plus son jeton : la suivante se pose sans rien chasser", async () => {
        ReactiveReveal.show(announcement());
        await rendered();
        await vi.advanceTimersByTimeAsync(GONE_AFTER_MS);

        ReactiveReveal.show(announcement());
        await rendered();

        expect(reveals()).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(GONE_AFTER_MS);
        expect(reveals()).toHaveLength(0);
    });
});
