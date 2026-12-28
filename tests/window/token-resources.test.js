import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import TokenResources from "../../src/domain/interface/token-resources.js";
import TokenStatuses from "../../src/domain/interface/token-statuses.js";
import StatusEffects from "../../src/domain/system/effects/status-effects.js";

/**
 * Couvre les plaques sous les jetons — réserves, puis états : quels jetons en
 * reçoivent, ce qu'elles affichent, et leur cycle de vie sur le jeton — dessin,
 * redessin, placement, retrait. PIXI est remplacé par des doublures qui gardent
 * ce que le module y écrit ; le dessin réel se vérifie dans un navigateur.
 */

class FakeDisplay {
    constructor() {
        this.children = [];
        this.destroyed = false;
        this.alpha = 1;
        this.x = 0;
        this.y = 0;
        this.position = {set: (x, y) => {
            this.x = x;
            this.y = y;
        }};
        this.scale = {x: 1, set: value => {
            this.scale.x = value;
        }};
    }

    addChild(...children) {
        for (const child of children) {
            child.parent = this;
            this.children.push(child);
        }
        return children[0];
    }

    destroy(options) {
        this.destroyed = true;
        this.destroyOptions = options;
        if (this.parent) {
            this.parent.children = this.parent.children.filter(child => child !== this);
        }
    }
}

class FakeGraphics extends FakeDisplay {
    constructor() {
        super();
        this.calls = [];
    }

    lineStyle(...args) {
        this.calls.push(["lineStyle", ...args]);
    }

    beginFill(...args) {
        this.calls.push(["beginFill", ...args]);
    }

    drawRoundedRect(...args) {
        this.calls.push(["drawRoundedRect", ...args]);
    }

    endFill() {
        this.calls.push(["endFill"]);
    }
}

class FakeText extends FakeDisplay {
    constructor(text, style) {
        super();
        this.text = text;
        this.style = style;
        // Une largeur qui dépend du texte et de sa taille, comme un vrai texte.
        this.width = text.length * style.fontSize * 0.5;
        this.height = style.fontSize;
    }
}

class FakeSprite extends FakeDisplay {
    constructor(texture) {
        super();
        this.texture = texture;
    }
}

class FakeStyle {
    constructor(values = {}) {
        Object.assign(this, values);
    }

    clone() {
        return new FakeStyle(this);
    }
}

let settings;
let ticker;
let previousMatchMedia;

/**
 * L'horloge de la scène : elle garde ce qu'on lui confie, sans rien faire
 * tourner — les tests choisissent les instants.
 *
 * @returns {{add: Function, remove: Function}} L'horloge.
 */
function makeTicker() {
    return {add: vi.fn(), remove: vi.fn()};
}

/**
 * Construit un acteur pourvu de réserves FQ, et des effets dont on donne le nom.
 *
 * @param {object} [options] - Ses traits.
 *
 * @returns {object} L'acteur.
 */
function makeActor({action = [7, 10], mana = [2, 5], zeal = [3, 8], isOwner = true, hasPlayerOwner = false, fq = undefined, effects = []} = {}) {
    const reserve = ([value, max]) => ({value, max});
    return {
        isOwner, hasPlayerOwner,
        effects: effects.map(name => ({name})),
        system: {fq: fq === null ? undefined : (fq ?? {action: reserve(action), mana: reserve(mana), zeal: reserve(zeal)})}
    };
}

/**
 * Construit un adversaire : ses réserves ne se lisent pas, ses états si.
 *
 * @param {...string} effects - Les noms de ses effets.
 *
 * @returns {object} L'acteur.
 */
function makeFoe(...effects) {
    return makeActor({isOwner: false, hasPlayerOwner: false, effects});
}

/**
 * Les pastilles d'états d'un acteur porteur des effets donnés, comme
 * `TokenStatuses.pills` les rend.
 *
 * @param {Object<string, number>} counts - Le nombre d'effets par clé de statut.
 *
 * @returns {object[]} Les pastilles.
 */
function statusPills(counts) {
    return StatusEffects.counted()
        .filter(status => counts[status.key] > 0)
        .map(status => ({key: `status.${status.key}`, status: status.key, img: status.img, value: counts[status.key]}));
}

/**
 * Construit un jeton de scène : un conteneur aux dimensions données, avec son
 * acteur et le nom que Foundry pose sous lui.
 *
 * @param {object} [actor]   - Son acteur.
 * @param {object} [options] - Ses dimensions et son nom.
 *
 * @returns {object} Le jeton.
 */
function makeToken(actor = makeActor(), {w = 100, h = 100, nameplate = undefined} = {}) {
    const token = new FakeDisplay();
    Object.assign(token, {w, h, actor, nameplate});
    return token;
}

beforeEach(() => {
    settings = {};
    game.settings.get = vi.fn((module, key) => settings[`${module}.${key}`]);
    globalThis.FqCardEngineModule = {moduleName: "fq-card-engine"};
    globalThis.PIXI = {
        Container: FakeDisplay, Graphics: FakeGraphics, Text: FakeText, TextStyle: FakeStyle,
        Sprite: FakeSprite, Texture: {EMPTY: {valid: false}}
    };
    globalThis.CONFIG.canvasTextStyle = new FakeStyle({fontFamily: "Signika", fontSize: 36, dropShadow: true});
    ticker = makeTicker();
    globalThis.canvas = {dimensions: {size: 100}, tokens: {placeables: []}, app: {ticker}};
    previousMatchMedia = window.matchMedia;
    delete globalThis.foundry.canvas;
    document.documentElement.removeAttribute("style");
    TokenResources.reset();
});

afterEach(() => {
    vi.restoreAllMocks();
    window.matchMedia = previousMatchMedia;
    delete globalThis.PIXI;
    delete globalThis.canvas;
});

describe("enabled — le réglage du joueur", () => {
    it("actif par défaut, éteint par le réglage", () => {
        expect(TokenResources.enabled()).toBe(true);
        settings["fq-card-engine.ShowTokenResources"] = false;
        expect(TokenResources.enabled()).toBe(false);
        expect(game.settings.get).toHaveBeenCalledWith("fq-card-engine", "ShowTokenResources");
    });
});

describe("concerns — quels jetons reçoivent une plaque", () => {
    it("le jeton d'un acteur que l'utilisateur possède", () => {
        expect(TokenResources.concerns(makeToken(makeActor({isOwner: true})))).toBe(true);
    });

    it("le jeton du personnage d'un autre joueur", () => {
        expect(TokenResources.concerns(makeToken(makeActor({isOwner: false, hasPlayerOwner: true})))).toBe(true);
    });

    it("le jeton d'un adversaire, pour un joueur : non", () => {
        expect(TokenResources.concerns(makeToken(makeActor({isOwner: false, hasPlayerOwner: false})))).toBe(false);
    });

    it("un acteur sans réserves FQ, un jeton sans acteur, pas de jeton : non", () => {
        expect(TokenResources.concerns(makeToken(makeActor({fq: null})))).toBe(false);
        expect(TokenResources.concerns(makeToken(null))).toBe(false);
        expect(TokenResources.concerns(undefined)).toBe(false);
    });
});

describe("colorOf — la teinte d'une réserve", () => {
    const action = {cssColor: "--fq8-color-action-2", color: 0xe0d607};

    it("celle de la feuille de style du module quand elle est lisible", () => {
        document.documentElement.style.setProperty("--fq8-color-action-2", " #1A2b3C ");

        expect(TokenResources.colorOf(action)).toBe(0x1a2b3c);
    });

    it("teinte de repli sans feuille de style, ou si la valeur n'est pas un code à six chiffres", () => {
        expect(TokenResources.colorOf(action)).toBe(0xe0d607);
        document.documentElement.style.setProperty("--fq8-color-action-2", "rgb(1, 2, 3)");
        expect(TokenResources.colorOf(action)).toBe(0xe0d607);
        document.documentElement.style.setProperty("--fq8-color-action-2", "#abc");
        expect(TokenResources.colorOf(action)).toBe(0xe0d607);
    });
});

describe("pills — ce qu'affiche une plaque", () => {
    it("points d'action, mana et zèle, dans cet ordre, avec leur valeur", () => {
        const pills = TokenResources.pills(makeActor());

        expect(pills.map(({key, icon, value, empty}) => [key, icon, value, empty]))
            .toEqual([["action", "⚡", 7, false], ["mana", "✦", 2, false], ["zeal", "☀", 3, false]]);
        expect(pills.map(pill => pill.color)).toEqual([0xe0d607, 0x4886f7, 0xed5555]);
    });

    it("réserve à sec : marquée vide", () => {
        const pills = TokenResources.pills(makeActor({mana: [0, 5], zeal: [0, 8]}));

        expect(pills.map(pill => pill.empty)).toEqual([false, true, true]);
    });

    it("réserve sans maximum ni valeur : pas de pastille", () => {
        expect(TokenResources.pills(makeActor({mana: [0, 0], zeal: [0, 0]})).map(pill => pill.key)).toEqual(["action"]);
    });

    it("valeur sans maximum déclaré : la pastille reste", () => {
        expect(TokenResources.pills(makeActor({mana: [2, 0]})).map(pill => pill.key)).toEqual(["action", "mana", "zeal"]);
    });

    it("valeurs aberrantes : ramenées à un entier positif", () => {
        const actor = makeActor({fq: {action: {value: "4", max: 10}, mana: {value: -2, max: 5}, zeal: {value: 2.9, max: 8}}});

        expect(TokenResources.pills(actor).map(pill => pill.value)).toEqual([4, 0, 2]);
    });

    it("acteur sans réserves FQ, ou pas d'acteur : aucune pastille", () => {
        expect(TokenResources.pills(makeActor({fq: null}))).toEqual([]);
        expect(TokenResources.pills(undefined)).toEqual([]);
    });
});

describe("unit — l'échelle de dessin", () => {
    it.each([[100, 1], [140, 1.4], [50, 0.5]])("grille de %i px : échelle %f", (size, unit) => {
        globalThis.canvas = {dimensions: {size}};

        expect(TokenResources.unit()).toBe(unit);
    });

    it("à défaut de dimensions, la taille de la grille", () => {
        globalThis.canvas = {grid: {size: 200}};

        expect(TokenResources.unit()).toBe(2);
    });

    it("pas de scène, ou taille illisible : échelle 1", () => {
        globalThis.canvas = undefined;
        expect(TokenResources.unit()).toBe(1);
        globalThis.canvas = {dimensions: {size: 0}};
        expect(TokenResources.unit()).toBe(1);
    });
});

describe("text — un texte de scène", () => {
    it("au style des textes de Foundry, ramené à la taille et à la teinte voulues, sans ombre", () => {
        const text = TokenResources.text(7, 14, 0xffffff);

        expect(text).toBeInstanceOf(FakeText);
        expect(text.text).toBe("7");
        expect(text.style).toMatchObject({fontFamily: "Signika", fontSize: 14, fontWeight: "bold", fill: 0xffffff, dropShadow: false});
    });

    it("le style partagé de Foundry n'est pas modifié", () => {
        TokenResources.text("⚡", 11, 0xe0d607);

        expect(CONFIG.canvasTextStyle).toMatchObject({fontSize: 36, dropShadow: true});
        expect(CONFIG.canvasTextStyle.fill).toBeUndefined();
    });

    it("le texte net de Foundry est préféré quand il existe", () => {
        class Precise extends FakeText {}
        globalThis.foundry.canvas = {containers: {PreciseText: Precise}};

        expect(TokenResources.text("7", 14, 0xffffff)).toBeInstanceOf(Precise);
    });

    it("sans style de Foundry : un style neuf", () => {
        globalThis.CONFIG.canvasTextStyle = undefined;

        expect(TokenResources.text("7", 14, 0xffffff).style).toMatchObject({fontSize: 14, fontWeight: "bold"});
    });
});

describe("draw — le dessin d'une plaque", () => {
    const pills = () => TokenResources.pills(makeActor({mana: [0, 5]}));

    it("par pastille : un fond, un signe, un chiffre", () => {
        const plate = TokenResources.draw(pills(), 1);

        expect(plate.children).toHaveLength(9);
        expect(plate.children.filter(child => child instanceof FakeText).map(text => text.text))
            .toEqual(["⚡", "7", "✦", "0", "☀", "3"]);
    });

    it("le fond est un rectangle aux bouts ronds, cerné à la teinte de la réserve", () => {
        const [back] = TokenResources.draw(pills(), 1).children;
        const m = TokenResources.METRICS;

        expect(back.calls[0]).toEqual(["lineStyle", m.line, 0xe0d607, 1]);
        expect(back.calls[2].slice(0, 3)).toEqual(["drawRoundedRect", 0, 0]);
        expect(back.calls[2].slice(4)).toEqual([m.height, m.height / 2]);
        expect(back.calls.at(-1)).toEqual(["endFill"]);
    });

    it("réserve à sec : cernée et chiffrée en rouge", () => {
        const plate = TokenResources.draw(pills(), 1);
        const manaBack = plate.children[3], manaCount = plate.children[5];

        expect(manaBack.calls[0][2]).toBe(0xe23b3b);
        expect(manaCount.style.fill).toBe(0xff6b6b);
        expect(plate.children[2].style.fill).toBe(0xffffff);
    });

    it("les pastilles se suivent sans se recouvrir, et la largeur totale est gardée", () => {
        const plate = TokenResources.draw(pills(), 1);
        const backs = plate.children.filter(child => child instanceof FakeGraphics).map(back => back.calls[2]);
        const m = TokenResources.METRICS;

        for (let i = 1; i < backs.length; i++) {
            expect(backs[i][1]).toBeCloseTo(backs[i - 1][1] + backs[i - 1][3] + m.gap);
        }
        expect(plate.fqWidth).toBeCloseTo(backs.at(-1)[1] + backs.at(-1)[3]);
    });

    it("tout est à l'échelle de la grille", () => {
        const small = TokenResources.draw(pills(), 1), large = TokenResources.draw(pills(), 2);

        expect(large.fqWidth).toBeCloseTo(small.fqWidth * 2);
        expect(large.children[1].style.fontSize).toBe(TokenResources.METRICS.icon * 2);
    });

    it("aucune pastille : plaque vide, de largeur nulle", () => {
        const plate = TokenResources.draw([], 1);

        expect(plate.children).toHaveLength(0);
        expect(plate.fqWidth).toBe(0);
    });
});

describe("place — la plaque sous le jeton", () => {
    const plateOf = width => Object.assign(new FakeDisplay(), {fqWidth: width});

    it("centrée, juste sous le jeton", () => {
        const plate = plateOf(60);

        TokenResources.place(makeToken(undefined, {w: 100, h: 100}), plate, 1);

        expect([plate.x, plate.y]).toEqual([20, 100 + TokenResources.METRICS.offset]);
        expect(plate.scale.x).toBe(1);
    });

    it("sous le nom du jeton quand il est affiché", () => {
        const plate = plateOf(60);
        const token = makeToken(undefined, {nameplate: {visible: true, y: 102, height: 28}});

        TokenResources.place(token, plate, 1);

        expect(plate.y).toBe(130 + TokenResources.METRICS.offset);
    });

    it("nom caché : comme s'il n'y en avait pas", () => {
        const plate = plateOf(60);
        const token = makeToken(undefined, {nameplate: {visible: false, y: 102, height: 28}});

        TokenResources.place(token, plate, 1);

        expect(plate.y).toBe(100 + TokenResources.METRICS.offset);
    });

    it("plaque plus large que le jeton : réduite à sa largeur, pour ne pas mordre sur le voisin", () => {
        const plate = plateOf(125);

        TokenResources.place(makeToken(undefined, {w: 100}), plate, 1);

        expect(plate.scale.x).toBeCloseTo(0.8);
        expect(plate.x).toBeCloseTo(0);
    });

    it("grand jeton : la plaque garde sa taille et se centre", () => {
        const plate = plateOf(60);

        TokenResources.place(makeToken(undefined, {w: 200, h: 200}), plate, 1);

        expect([plate.x, plate.y, plate.scale.x]).toEqual([70, 200 + TokenResources.METRICS.offset, 1]);
    });

    it("l'écart sous le jeton suit l'échelle de la grille", () => {
        const plate = plateOf(60);

        TokenResources.place(makeToken(), plate, 2);

        expect(plate.y).toBe(100 + TokenResources.METRICS.offset * 2);
    });
});

describe("refresh — la plaque suit son jeton", () => {
    it("jeton concerné : une plaque est dessinée et accrochée au jeton", () => {
        const token = makeToken();

        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(plate).toBeInstanceOf(FakeDisplay);
        expect(token.children).toEqual([plate]);
        expect(plate.fqSignature).toContain("action:7");
    });

    it("rafraîchissements sans changement : la plaque n'est pas redessinée", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        const plate = token[TokenResources.PLATE];
        const draw = vi.spyOn(TokenResources, "draw");

        for (let i = 0; i < 50; i++) {
            TokenResources.refresh(token);
        }

        expect(draw).not.toHaveBeenCalled();
        expect(token[TokenResources.PLATE]).toBe(plate);
        expect(token.children).toHaveLength(1);
    });

    it("une réserve change : l'ancienne plaque est détruite, une nouvelle la remplace", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        const old = token[TokenResources.PLATE];

        token.actor.system.fq.action.value = 4;
        TokenResources.refresh(token);

        expect(old.destroyed).toBe(true);
        expect(old.destroyOptions).toEqual({children: true});
        expect(token[TokenResources.PLATE]).not.toBe(old);
        expect(token.children).toEqual([token[TokenResources.PLATE]]);
        expect(token[TokenResources.PLATE].fqSignature).toContain("action:4");
    });

    it("la grille change de taille : la plaque est redessinée à la nouvelle échelle", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        const old = token[TokenResources.PLATE];

        globalThis.canvas.dimensions.size = 140;
        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE]).not.toBe(old);
    });

    it("la teinte d'une réserve change — la feuille de style arrive après le premier dessin : la plaque est redessinée", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        const old = token[TokenResources.PLATE];

        document.documentElement.style.setProperty("--fq8-color-mana-2", "#123456");
        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE]).not.toBe(old);
        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
    });

    it("plaque détruite avec son jeton redessiné : une nouvelle est posée", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        token[TokenResources.PLATE].destroyed = true;
        token.children = [];

        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE].destroyed).toBe(false);
        expect(token.children).toHaveLength(1);
    });

    it("la plaque est replacée à chaque rafraîchissement — le nom du jeton vient d'apparaître", () => {
        const token = makeToken(makeActor(), {nameplate: {visible: false, y: 102, height: 28}});
        TokenResources.refresh(token);
        const before = token[TokenResources.PLATE].y;

        token.nameplate.visible = true;
        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE].y).toBe(before + 30);
    });

    it.each([
        ["réglage éteint", () => {
            settings["fq-card-engine.ShowTokenResources"] = false;
        }, token => token],
        ["jeton d'un adversaire", () => {}, token => Object.assign(token, {actor: makeActor({isOwner: false})})],
        ["acteur sans aucune réserve", () => {}, token => Object.assign(token, {
            actor: makeActor({action: [0, 0], mana: [0, 0], zeal: [0, 0]})
        })]
    ])("%s : pas de plaque, et celle qui était là est retirée", (_label, arrange, alter) => {
        const token = makeToken();
        TokenResources.refresh(token);
        const old = token[TokenResources.PLATE];

        arrange();
        TokenResources.refresh(alter(token));

        expect(old.destroyed).toBe(true);
        expect(token[TokenResources.PLATE]).toBeNull();
        expect(token.children).toHaveLength(0);
    });

    it("pas de jeton : rien, aucune erreur", () => {
        expect(() => TokenResources.refresh(undefined)).not.toThrow();
    });

    it("dessin impossible : l'erreur est journalisée une fois, et les plaques abandonnées pour la session", () => {
        const failure = new Error("API de scène inattendue");
        const draw = vi.spyOn(TokenResources, "draw").mockImplementation(() => {
            throw failure;
        });
        const log = vi.spyOn(console, "error").mockImplementation(() => {});

        expect(() => TokenResources.refresh(makeToken())).not.toThrow();
        TokenResources.refresh(makeToken());
        TokenResources.refresh(makeToken());

        expect(log).toHaveBeenCalledTimes(1);
        expect(log).toHaveBeenCalledWith(expect.stringContaining("Plaques de réserves"), failure);
        expect(draw).toHaveBeenCalledTimes(1);
    });

    it("reset : le dessin est de nouveau tenté", () => {
        vi.spyOn(TokenResources, "draw").mockImplementationOnce(() => {
            throw new Error("raté");
        });
        vi.spyOn(console, "error").mockImplementation(() => {});
        TokenResources.refresh(makeToken());

        TokenResources.reset();
        const token = makeToken();
        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE]).toBeInstanceOf(FakeDisplay);
    });
});

describe("marks — ce qui bouge sur une plaque qui va être redessinée", () => {
    const T0 = 50000;
    const pills = values => TokenResources.pills(makeActor(values));
    const plateOf = (values, marks = {}) => ({fqValues: values, fqMarks: marks});

    it("premier dessin du jeton — aucune plaque avant : rien ne bouge", () => {
        expect(TokenResources.marks(pills(), null, T0)).toEqual({});
        expect(TokenResources.marks(pills(), undefined, T0)).toEqual({});
    });

    it("une réserve baisse : une dépense, qui part de maintenant", () => {
        const marks = TokenResources.marks(pills({action: [4, 10]}), plateOf({action: 7, mana: 2, zeal: 3}), T0);

        expect(marks).toEqual({action: {direction: TokenResources.DOWN, start: T0}});
    });

    it("une réserve monte : un gain", () => {
        const marks = TokenResources.marks(pills({zeal: [5, 8]}), plateOf({action: 7, mana: 2, zeal: 3}), T0);

        expect(marks).toEqual({zeal: {direction: TokenResources.UP, start: T0}});
    });

    it("plusieurs réserves bougent ensemble : chacune dans son sens", () => {
        const marks = TokenResources.marks(pills({action: [5, 10], mana: [0, 5], zeal: [4, 8]}), plateOf({action: 7, mana: 2, zeal: 3}), T0);

        expect(Object.fromEntries(Object.entries(marks).map(([key, mark]) => [key, mark.direction])))
            .toEqual({action: "down", mana: "down", zeal: "up"});
    });

    it("rien n'a changé — la grille a changé de taille, le jeton a été redessiné : rien ne bouge", () => {
        expect(TokenResources.marks(pills(), plateOf({action: 7, mana: 2, zeal: 3}), T0)).toEqual({});
    });

    it("réserve inchangée dont l'éclat n'est pas fini : elle le garde, avec son instant de départ", () => {
        const running = {direction: TokenResources.DOWN, start: T0 - 200};

        const marks = TokenResources.marks(pills({mana: [1, 5]}), plateOf({action: 7, mana: 2, zeal: 3}, {action: running}), T0);

        expect(marks.action).toBe(running);
        expect(marks.mana).toEqual({direction: TokenResources.DOWN, start: T0});
    });

    it("réserve inchangée dont l'éclat est fini : il est oublié", () => {
        const done = {direction: TokenResources.UP, start: T0 - TokenResources.PULSE.duration};

        expect(TokenResources.marks(pills(), plateOf({action: 7, mana: 2, zeal: 3}, {action: done}), T0)).toEqual({});
    });

    it("réserve qui bouge de nouveau en plein éclat : il repart de maintenant", () => {
        const running = {direction: TokenResources.DOWN, start: T0 - 200};

        const marks = TokenResources.marks(pills({action: [9, 10]}), plateOf({action: 7, mana: 2, zeal: 3}, {action: running}), T0);

        expect(marks.action).toEqual({direction: TokenResources.UP, start: T0});
    });

    it("pastille qui n'existait pas sur l'ancienne plaque : elle paraît sans éclat", () => {
        expect(TokenResources.marks(pills(), plateOf({action: 7, zeal: 3}), T0)).toEqual({});
    });

    it("animations réduites : rien ne bouge", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));

        expect(TokenResources.marks(pills({action: [4, 10]}), plateOf({action: 7, mana: 2, zeal: 3}), T0)).toEqual({});
    });
});

describe("draw — une pastille dont la réserve vient de bouger", () => {
    const pills = () => TokenResources.pills(makeActor());
    const mark = direction => ({direction, start: 0});

    it("sans réserve qui bouge : ni voile ni repère", () => {
        const plate = TokenResources.draw(pills(), 1);

        expect(plate.children).toHaveLength(9);
        expect(plate.fqParts).toEqual({});
    });

    it("le voile est posé entre le fond et le chiffre, sur toute la pastille, encore invisible", () => {
        const plate = TokenResources.draw(pills(), 1, {mana: mark(TokenResources.DOWN)});
        const [, , , manaBack, flash, manaIcon, manaCount] = plate.children;

        expect(plate.children).toHaveLength(10);
        expect(flash).toBeInstanceOf(FakeGraphics);
        expect(flash.alpha).toBe(0);
        expect(flash.calls[1]).toEqual(manaBack.calls[2]);
        expect(manaIcon.text).toBe("✦");
        expect(manaCount.text).toBe("2");
    });

    it("dépense : voile rouge orangé ; gain : voile clair", () => {
        const plate = TokenResources.draw(pills(), 1, {action: mark(TokenResources.DOWN), zeal: mark(TokenResources.UP)});

        expect(plate.fqParts.action.flash.calls[0]).toEqual(["beginFill", 0xff8f6b, 1]);
        expect(plate.fqParts.zeal.flash.calls[0]).toEqual(["beginFill", 0xffffff, 1]);
    });

    it("les repères de la pastille sont gardés : son chiffre, son voile, la place et la taille du chiffre au repos", () => {
        const plate = TokenResources.draw(pills(), 1, {action: mark(TokenResources.UP)});
        const count = plate.children[3];

        expect(Object.keys(plate.fqParts)).toEqual(["action"]);
        expect(plate.fqParts.action).toEqual({
            count, flash: plate.children[1], x: count.x, y: count.y, width: count.width, height: count.height
        });
    });
});

describe("pulse / step — l'éclat d'une réserve qui vient de bouger", () => {
    const T0 = 80000;
    const {duration, swell, flash: flashAlpha} = TokenResources.PULSE;

    /**
     * Une plaque dont une réserve vient de bouger, prête à s'animer.
     *
     * @param {string} [key]   - La réserve qui bouge.
     * @param {number} [start] - L'instant où elle a bougé.
     *
     * @returns {object} La plaque.
     */
    function givenPlate(key = "action", start = T0) {
        const marks = {[key]: {direction: TokenResources.DOWN, start}};
        const plate = TokenResources.draw(TokenResources.pills(makeActor()), 1, marks);
        plate.fqMarks = marks;
        return plate;
    }

    const centerOf = part => [part.count.x + part.width * part.count.scale.x / 2, part.count.y + part.height * part.count.scale.x / 2];

    it("au départ : le chiffre est enflé, le voile allumé, et l'horloge de la scène est prise", () => {
        const plate = givenPlate();
        const {count, flash} = plate.fqParts.action;

        expect(TokenResources.pulse(plate, T0)).toBe(1);

        expect(count.scale.x).toBe(swell);
        expect(flash.alpha).toBe(flashAlpha);
        expect(ticker.add).toHaveBeenCalledExactlyOnceWith(expect.any(Function));
    });

    it("le chiffre enfle autour de son centre : il ne se décale pas", () => {
        const plate = givenPlate();
        const part = plate.fqParts.action;
        const rest = [part.x + part.width / 2, part.y + part.height / 2];

        TokenResources.pulse(plate, T0);
        const atStart = centerOf(part);
        TokenResources.step(T0 + duration / 2);
        const midway = centerOf(part);

        expect(atStart[0]).toBeCloseTo(rest[0], 6);
        expect(atStart[1]).toBeCloseTo(rest[1], 6);
        expect(midway[0]).toBeCloseTo(rest[0], 6);
        expect(midway[1]).toBeCloseTo(rest[1], 6);
    });

    it("en cours de route : le chiffre retombe et le voile s'éteint, départ vif et arrivée douce", () => {
        const plate = givenPlate();
        const {count, flash} = plate.fqParts.action;
        TokenResources.pulse(plate, T0);

        expect(TokenResources.step(T0 + duration / 2)).toBe(1);

        // À mi-durée, les trois quarts du chemin sont faits.
        expect(count.scale.x).toBeCloseTo(swell + (1 - swell) * 0.75, 6);
        expect(flash.alpha).toBeCloseTo(flashAlpha * 0.25, 6);
        expect(ticker.remove).not.toHaveBeenCalled();
    });

    it("à la fin : chiffre à sa taille et à sa place, voile éteint, horloge rendue", () => {
        const plate = givenPlate();
        const part = plate.fqParts.action;
        TokenResources.pulse(plate, T0);

        expect(TokenResources.step(T0 + duration)).toBe(0);

        expect(part.count.scale.x).toBe(1);
        expect([part.count.x, part.count.y]).toEqual([part.x, part.y]);
        expect(part.flash.alpha).toBe(0);
        expect(ticker.remove).toHaveBeenCalledExactlyOnceWith(ticker.add.mock.calls[0][0]);
    });

    it("l'horloge fait avancer l'éclat à chaque image", () => {
        const plate = givenPlate();
        TokenResources.pulse(plate, T0);
        const onTick = ticker.add.mock.calls[0][0];

        vi.spyOn(Date, "now").mockReturnValue(T0 + duration / 2);
        onTick();
        expect(plate.fqParts.action.count.scale.x).toBeCloseTo(swell + (1 - swell) * 0.75, 6);

        Date.now.mockReturnValue(T0 + duration + 1);
        onTick();
        expect(plate.fqParts.action.count.scale.x).toBe(1);
        expect(ticker.remove).toHaveBeenCalledTimes(1);
    });

    it("deux plaques s'animent ensemble : une seule prise d'horloge, rendue quand la dernière a fini", () => {
        const first = givenPlate("action", T0);
        const second = givenPlate("zeal", T0 + 300);

        TokenResources.pulse(first, T0);
        TokenResources.pulse(second, T0 + 300);
        expect(ticker.add).toHaveBeenCalledTimes(1);

        expect(TokenResources.step(T0 + duration)).toBe(1);
        expect(ticker.remove).not.toHaveBeenCalled();
        expect(TokenResources.step(T0 + 300 + duration)).toBe(0);
        expect(ticker.remove).toHaveBeenCalledTimes(1);
    });

    it("éclat repris en route après un redessin : la pastille est posée là où il en était", () => {
        const plate = givenPlate("action", T0 - 350);

        TokenResources.pulse(plate, T0);

        expect(plate.fqParts.action.count.scale.x).toBeCloseTo(swell + (1 - swell) * 0.75, 6);
    });

    it("plaque détruite en plein éclat : l'éclat est oublié sans y toucher, l'horloge rendue", () => {
        const plate = givenPlate();
        const {count} = plate.fqParts.action;
        TokenResources.pulse(plate, T0);
        plate.destroyed = true;
        const scaled = vi.spyOn(count.scale, "set");

        expect(TokenResources.step(T0 + 100)).toBe(0);

        expect(scaled).not.toHaveBeenCalled();
        expect(ticker.remove).toHaveBeenCalledTimes(1);
    });

    it("plaque sans réserve qui bouge : rien n'est lancé", () => {
        const plate = TokenResources.draw(TokenResources.pills(makeActor()), 1);
        plate.fqMarks = {};

        expect(TokenResources.pulse(plate, T0)).toBe(0);
        expect(TokenResources.pulse(null, T0)).toBe(0);
        expect(ticker.add).not.toHaveBeenCalled();
    });

    it("pas d'horloge de scène : la pastille reste au repos, sans erreur — et l'éclat reviendra avec l'horloge", () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        const app = globalThis.canvas.app;
        delete globalThis.canvas.app;
        const plate = givenPlate();
        const {count, flash} = plate.fqParts.action;

        expect(TokenResources.pulse(plate, T0)).toBe(0);

        expect(count.scale.x).toBe(1);
        expect(flash.alpha).toBe(0);
        expect(TokenResources.step(T0)).toBe(0);
        expect(log).not.toHaveBeenCalled();

        globalThis.canvas.app = app;
        expect(TokenResources.pulse(givenPlate(), T0)).toBe(1);
    });

    it("éclat impossible : l'erreur est journalisée une fois, et plus rien ne s'anime de la session — les plaques restent", () => {
        const failure = new Error("API de scène inattendue");
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        const plate = givenPlate();
        plate.fqParts.action.count.scale.set = () => {
            throw failure;
        };

        expect(TokenResources.pulse(plate, T0)).toBe(0);

        expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("éclat impossible"), failure);
        expect(ticker.remove).toHaveBeenCalledTimes(1);
        expect(TokenResources.step(T0)).toBe(0);
        // Plus aucune réserve n'est marquée : les plaques sont redessinées sans éclat.
        expect(TokenResources.marks(TokenResources.pills(makeActor({action: [1, 10]})), {fqValues: {action: 7}}, T0)).toEqual({});
        const token = makeToken();
        TokenResources.refresh(token);
        expect(token[TokenResources.PLATE]).toBeInstanceOf(FakeDisplay);
    });

    it("échec pendant une image : les éclats s'arrêtent, sans erreur pour la scène", () => {
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        const plate = givenPlate();
        TokenResources.pulse(plate, T0);
        const onTick = ticker.add.mock.calls[0][0];
        plate.fqParts.action.count.scale.set = () => {
            throw new Error("raté");
        };

        expect(() => onTick()).not.toThrow();

        expect(log).toHaveBeenCalledTimes(1);
        expect(ticker.remove).toHaveBeenCalledTimes(1);
    });

    it("reset : les éclats sont de nouveau tentés", () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        const broken = givenPlate();
        broken.fqParts.action.count.scale.set = () => {
            throw new Error("raté");
        };
        TokenResources.pulse(broken, T0);

        TokenResources.reset();

        expect(TokenResources.pulse(givenPlate(), T0)).toBe(1);
    });
});

describe("refresh — une réserve qui bouge se signale", () => {
    const T0 = 120000;

    beforeEach(() => {
        vi.spyOn(Date, "now").mockReturnValue(T0);
    });

    it("premier dessin : la plaque garde ses chiffres, sans éclat", () => {
        const token = makeToken();

        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE].fqValues).toEqual({action: 7, mana: 2, zeal: 3});
        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
        expect(ticker.add).not.toHaveBeenCalled();
    });

    it("une réserve est dépensée : sa pastille part enflée et voilée, les autres ne bougent pas", () => {
        const token = makeToken();
        TokenResources.refresh(token);

        token.actor.system.fq.action.value = 4;
        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(plate.fqValues).toEqual({action: 4, mana: 2, zeal: 3});
        expect(plate.fqMarks).toEqual({action: {direction: TokenResources.DOWN, start: T0}});
        expect(Object.keys(plate.fqParts)).toEqual(["action"]);
        expect(plate.fqParts.action.count.scale.x).toBe(TokenResources.PULSE.swell);
        expect(plate.fqParts.action.flash.alpha).toBe(TokenResources.PULSE.flash);
        expect(ticker.add).toHaveBeenCalledTimes(1);
    });

    it("une autre réserve bouge en plein éclat : le premier reprend là où il en était", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        token.actor.system.fq.action.value = 4;
        TokenResources.refresh(token);

        Date.now.mockReturnValue(T0 + 350);
        token.actor.system.fq.zeal.value = 5;
        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(plate.fqMarks.action.start).toBe(T0);
        expect(plate.fqMarks.zeal).toEqual({direction: TokenResources.UP, start: T0 + 350});
        expect(plate.fqParts.action.count.scale.x).toBeCloseTo(1.45 - 0.45 * 0.75, 6);
        expect(plate.fqParts.zeal.count.scale.x).toBe(1.45);
        expect(ticker.add).toHaveBeenCalledTimes(1);
    });

    it("jeton redessiné par Foundry — sa plaque est détruite avec lui : la nouvelle part des mêmes chiffres, sans éclat", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        token[TokenResources.PLATE].destroyed = true;

        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
        expect(ticker.add).not.toHaveBeenCalled();
    });

    it("la grille change de taille : plaque redessinée, sans éclat", () => {
        const token = makeToken();
        TokenResources.refresh(token);

        globalThis.canvas.dimensions.size = 140;
        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
        expect(ticker.add).not.toHaveBeenCalled();
    });

    it("plaque retirée puis revenue — réglage éteint, rallumé : elle revient sans éclat, même si la réserve a bougé entre-temps", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        settings["fq-card-engine.ShowTokenResources"] = false;
        TokenResources.refresh(token);

        token.actor.system.fq.action.value = 1;
        settings["fq-card-engine.ShowTokenResources"] = true;
        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
        expect(ticker.add).not.toHaveBeenCalled();
    });

    it("animations réduites : le chiffre change d'un coup, sans voile ni horloge", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));
        const token = makeToken();
        TokenResources.refresh(token);

        token.actor.system.fq.action.value = 4;
        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(plate.fqSignature).toContain("action:4");
        expect(plate.children).toHaveLength(9);
        expect(plate.fqMarks).toEqual({});
        expect(ticker.add).not.toHaveBeenCalled();
    });
});

describe("clear — retirer la plaque d'un jeton", () => {
    it("la plaque est détruite avec ses enfants et oubliée du jeton", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        const plate = token[TokenResources.PLATE];

        TokenResources.clear(token);

        expect(plate.destroyed).toBe(true);
        expect(token[TokenResources.PLATE]).toBeNull();
    });

    it("plaque déjà détruite par Foundry : seulement oubliée", () => {
        const token = makeToken();
        TokenResources.refresh(token);
        const plate = token[TokenResources.PLATE];
        plate.destroyed = true;
        const destroy = vi.spyOn(plate, "destroy");

        TokenResources.clear(token);

        expect(destroy).not.toHaveBeenCalled();
        expect(token[TokenResources.PLATE]).toBeNull();
    });

    it("jeton sans plaque, ou pas de jeton : aucune erreur", () => {
        expect(() => TokenResources.clear(makeToken())).not.toThrow();
        expect(() => TokenResources.clear(undefined)).not.toThrow();
    });
});

describe("ce qui met les plaques à jour", () => {
    let refresh;

    beforeEach(() => {
        refresh = vi.spyOn(TokenResources, "refresh").mockImplementation(() => {});
    });

    it("refreshAll : tous les jetons de la scène", () => {
        const tokens = [makeToken(), makeToken()];
        globalThis.canvas.tokens.placeables = tokens;

        TokenResources.refreshAll();

        expect(refresh.mock.calls.map(([token]) => token)).toEqual(tokens);
    });

    it("refreshAll sans scène : rien, aucune erreur", () => {
        globalThis.canvas = undefined;

        expect(() => TokenResources.refreshAll()).not.toThrow();
        expect(refresh).not.toHaveBeenCalled();
    });

    it("refreshActor : les jetons actifs de l'acteur", () => {
        const tokens = [makeToken(), makeToken()];

        TokenResources.refreshActor({getActiveTokens: () => tokens});

        expect(refresh.mock.calls.map(([token]) => token)).toEqual(tokens);
    });

    it("refreshActor sans acteur, ou sans jeton sur la scène : rien", () => {
        TokenResources.refreshActor(undefined);
        TokenResources.refreshActor({});
        TokenResources.refreshActor({getActiveTokens: () => []});

        expect(refresh).not.toHaveBeenCalled();
    });

    it.each([
        ["ses réserves FQ changent", {system: {fq: {mana: {value: 1}}}}],
        ["les droits sur sa fiche changent", {ownership: {u1: 3}}]
    ])("acteur mis à jour, %s : ses jetons sont mis à jour", (_label, change) => {
        const token = makeToken();

        TokenResources.onActorUpdated({getActiveTokens: () => [token]}, change);

        expect(refresh).toHaveBeenCalledWith(token);
    });

    it("acteur mis à jour, autre chose change — ses points de vie, son nom : Foundry rafraîchit déjà le jeton", () => {
        const actor = {getActiveTokens: vi.fn(() => [makeToken()])};

        TokenResources.onActorUpdated(actor, {system: {attributes: {hp: {value: 3}}}});
        TokenResources.onActorUpdated(actor, {name: "Héros"});
        TokenResources.onActorUpdated(actor, undefined);

        expect(actor.getActiveTokens).not.toHaveBeenCalled();
        expect(refresh).not.toHaveBeenCalled();
    });

    it("effet posé sur un acteur, ou sur un de ses objets : ses jetons sont mis à jour", () => {
        const token = makeToken();
        const actor = {documentName: "Actor", getActiveTokens: () => [token]};

        TokenResources.onEffectChanged({parent: actor});
        TokenResources.onEffectChanged({parent: {documentName: "Item", parent: actor}});

        expect(refresh).toHaveBeenCalledTimes(2);
    });

    it("effet sans acteur : rien, aucune erreur", () => {
        TokenResources.onEffectChanged({parent: {documentName: "Item", parent: null}});
        TokenResources.onEffectChanged(undefined);

        expect(refresh).not.toHaveBeenCalled();
    });
});

describe("draw — les états, sous les réserves", () => {
    const m = TokenResources.METRICS;
    const reserves = () => TokenResources.pills(makeActor());
    const backsOf = plate => plate.children.filter(child => child instanceof FakeGraphics).map(back => back.calls[2]);
    const rowsOf = plate => [...new Set(backsOf(plate).map(rect => rect[2]))];

    it("état porté une fois : un fond et son icône, sans chiffre", () => {
        const plate = TokenResources.draw([], 1, {}, statusPills({curse: 1}));
        const [back, icon] = plate.children;

        expect(plate.children).toHaveLength(2);
        expect(back).toBeInstanceOf(FakeGraphics);
        expect(icon.children[0]).toBeInstanceOf(FakeSprite);
        expect([icon.children[0].width, icon.children[0].height]).toEqual([m.status, m.status]);
    });

    it("état porté plusieurs fois : son nombre suit l'icône", () => {
        const plate = TokenResources.draw([], 1, {}, statusPills({burn: 3}));
        const [, icon, count] = plate.children;

        expect(plate.children).toHaveLength(3);
        expect(count.text).toBe("3");
        expect(count.style).toMatchObject({fontSize: m.font, fill: 0xffffff});
        expect(count.x).toBe(icon.x + m.status + m.inner);
    });

    it("le fond est cerné d'un trait clair et discret, pas à la teinte d'une réserve", () => {
        const [back] = TokenResources.draw([], 1, {}, statusPills({burn: 3})).children;

        expect(back.calls[0]).toEqual(["lineStyle", m.line, 0xfff4d6, 0.5]);
        expect(back.calls[1]).toEqual(["beginFill", 0x08080c, 0.9]);
        expect(back.calls[2].slice(4)).toEqual([m.height, m.height / 2]);
    });

    it("l'icône est centrée en hauteur, à la marge serrée des états ; la pastille s'ajuste à son contenu", () => {
        const single = TokenResources.draw([], 1, {}, statusPills({curse: 1}));
        const counted = TokenResources.draw([], 1, {}, statusPills({burn: 3}));
        const [back, icon] = single.children;

        expect([icon.x, icon.y]).toEqual([m.statusPadding, (m.height - m.status) / 2]);
        expect(back.calls[2][3]).toBe(m.statusPadding * 2 + m.status);
        expect(counted.children[0].calls[2][3]).toBe(m.statusPadding * 2 + m.status + m.inner + counted.children[2].width);
    });

    it("l'icône demandée est celle du statut, au côté voulu", () => {
        const icon = vi.spyOn(TokenStatuses, "icon");

        TokenResources.draw([], 2, {}, statusPills({frost: 1}));

        expect(icon).toHaveBeenCalledWith(StatusEffects.expand("frost")[0].img, m.status * 2);
    });

    it("les états se rangent sous les réserves, à une ligne de pastilles plus bas", () => {
        const plate = TokenResources.draw(reserves(), 1, {}, statusPills({burn: 3, curse: 1}));

        expect(rowsOf(plate)).toEqual([0, m.height + m.gap]);
        expect(backsOf(plate).map(rect => rect[2])).toEqual([0, 0, 0, m.height + m.gap, m.height + m.gap]);
    });

    it("sans réserves à lire : les états prennent la première ligne", () => {
        const plate = TokenResources.draw([], 1, {}, statusPills({burn: 3, curse: 1}));

        expect(rowsOf(plate)).toEqual([0]);
        expect(backsOf(plate)[0][1]).toBe(0);
    });

    it("chaque ligne est centrée sur la plus longue, dont la largeur est gardée", () => {
        const plate = TokenResources.draw(reserves(), 1, {}, statusPills({curse: 1}));
        const backs = backsOf(plate);
        const reservesWidth = backs[2][1] + backs[2][3];
        const [, x, , width] = backs[3];

        expect(plate.fqWidth).toBeCloseTo(reservesWidth);
        expect(backs[0][1]).toBe(0);
        expect(x).toBeCloseTo((reservesWidth - width) / 2);
    });

    it("des états plus longs que les réserves : ce sont les réserves qui sont centrées", () => {
        const all = Object.fromEntries(StatusEffects.counted().map(status => [status.key, 2]));
        const plate = TokenResources.draw(reserves(), 1, {}, statusPills(all));
        const backs = backsOf(plate);

        expect(backs[0][1]).toBeGreaterThan(0);
        expect(backs[3][1]).toBe(0);
        expect(plate.fqWidth).toBeCloseTo(backs.at(-1)[1] + backs.at(-1)[3]);
    });

    it("au-delà de la limite, les états vont à la ligne, sans jamais la dépasser", () => {
        const all = Object.fromEntries(StatusEffects.counted().map(status => [status.key, 1]));
        const width = m.statusPadding * 2 + m.status;
        const limit = width * 4 + m.gap * 3;

        const plate = TokenResources.draw([], 1, {}, statusPills(all), limit);

        const perRow = rowsOf(plate).map(y => backsOf(plate).filter(rect => rect[2] === y).length);
        expect(perRow).toEqual([4, 4, 4, 2]);
        expect(plate.fqWidth).toBeCloseTo(limit);
        expect(rowsOf(plate)).toEqual([0, 1, 2, 3].map(row => row * (m.height + m.gap)));
    });

    it("une pastille de trop pour la ligne, à un pixel près, ouvre la suivante", () => {
        const width = m.statusPadding * 2 + m.status;

        const plate = TokenResources.draw([], 1, {}, statusPills({burn: 1, frost: 1, curse: 1}), width * 3 + m.gap * 2 - 1);

        expect(rowsOf(plate)).toHaveLength(2);
    });

    it("des réserves plus larges que la limite la repoussent : les états s'alignent sur elles", () => {
        const all = Object.fromEntries(StatusEffects.counted().map(status => [status.key, 1]));
        const reservesWidth = TokenResources.draw(reserves(), 1).fqWidth;

        const plate = TokenResources.draw(reserves(), 1, {}, statusPills(all), 10);

        expect(plate.fqWidth).toBeCloseTo(reservesWidth);
        expect(backsOf(plate).filter(rect => rect[2] === m.height + m.gap).length).toBeGreaterThan(1);
    });

    it("limite plus étroite qu'une pastille : une par ligne, aucune perdue", () => {
        const plate = TokenResources.draw([], 1, {}, statusPills({burn: 3, frost: 2, curse: 1}), 1);

        expect(rowsOf(plate)).toHaveLength(3);
        expect(backsOf(plate).every(rect => rect[1] >= 0)).toBe(true);
    });

    it("sans limite : tous les états sur une ligne", () => {
        const all = Object.fromEntries(StatusEffects.counted().map(status => [status.key, 1]));

        expect(rowsOf(TokenResources.draw([], 1, {}, statusPills(all)))).toEqual([0]);
    });

    it("tout est à l'échelle de la grille", () => {
        const pills = () => statusPills({burn: 3, curse: 1});
        const small = TokenResources.draw(reserves(), 1, {}, pills()), large = TokenResources.draw(reserves(), 2, {}, pills());

        expect(large.fqWidth).toBeCloseTo(small.fqWidth * 2);
        expect(backsOf(large).at(-1)[2]).toBe((m.height + m.gap) * 2);
        expect(backsOf(large).at(-1)[3]).toBeCloseTo(backsOf(small).at(-1)[3] * 2);
    });

    it("état chiffré qui vient de bouger : voile sur sa pastille, et c'est son chiffre qui enflera", () => {
        const plate = TokenResources.draw([], 1, {"status.burn": {direction: TokenResources.UP, start: 0}}, statusPills({burn: 3}));
        const [back, flash, , count] = plate.children;

        expect(flash.calls[0]).toEqual(["beginFill", 0xffffff, 1]);
        expect(flash.calls[1]).toEqual(back.calls[2]);
        expect(flash.alpha).toBe(0);
        expect(plate.fqParts["status.burn"]).toEqual({count, flash, x: count.x, y: count.y, width: count.width, height: count.height});
    });

    it("état sous les réserves qui vient de bouger : son voile est sur sa pastille, à sa ligne", () => {
        const plate = TokenResources.draw(reserves(), 1, {"status.burn": {direction: TokenResources.UP, start: 0}}, statusPills({burn: 3}));
        const [back, flash] = plate.children.slice(9);

        expect(back.calls[2][2]).toBe(m.height + m.gap);
        expect(flash.calls[1]).toEqual(back.calls[2]);
    });

    it("état porté une fois qui vient d'être posé : c'est son icône qui enflera, autour de son centre", () => {
        const plate = TokenResources.draw([], 1, {"status.curse": {direction: TokenResources.UP, start: 0}}, statusPills({curse: 1}));
        const [, flash, icon] = plate.children;

        expect(plate.children).toHaveLength(3);
        expect(plate.fqParts["status.curse"]).toEqual({count: icon, flash, x: icon.x, y: icon.y, width: m.status, height: m.status});
    });

    it("un effet de moins : voile rouge orangé, comme une dépense", () => {
        const plate = TokenResources.draw([], 1, {"status.burn": {direction: TokenResources.DOWN, start: 0}}, statusPills({burn: 2}));

        expect(plate.fqParts["status.burn"].flash.calls[0]).toEqual(["beginFill", 0xff8f6b, 1]);
    });
});

describe("marks — un état qui bouge", () => {
    const T0 = 50000;
    const plateOf = (values, marks = {}) => ({fqValues: values, fqMarks: marks});

    it("un état qui n'était pas là vient d'être posé : il part de zéro et se signale", () => {
        const marks = TokenResources.marks(statusPills({burn: 1}), plateOf({action: 7}), T0);

        expect(marks).toEqual({"status.burn": {direction: TokenResources.UP, start: T0}});
    });

    it("un effet de plus, un effet de moins : chacun dans son sens", () => {
        const marks = TokenResources.marks(statusPills({burn: 4, frost: 1}), plateOf({"status.burn": 3, "status.frost": 2}), T0);

        expect(marks).toEqual({
            "status.burn": {direction: TokenResources.UP, start: T0},
            "status.frost": {direction: TokenResources.DOWN, start: T0}
        });
    });

    it("état inchangé : rien ne bouge ; en plein éclat : il le garde", () => {
        const running = {direction: TokenResources.UP, start: T0 - 200};

        expect(TokenResources.marks(statusPills({burn: 3}), plateOf({"status.burn": 3}), T0)).toEqual({});
        expect(TokenResources.marks(statusPills({burn: 3}), plateOf({"status.burn": 3}, {"status.burn": running}), T0))
            .toEqual({"status.burn": running});
    });

    it("premier dessin du jeton — rien avant : un état déjà porté paraît sans éclat", () => {
        expect(TokenResources.marks(statusPills({burn: 3}), null, T0)).toEqual({});
    });

    it("une réserve qui n'avait pas de pastille paraît toujours sans éclat, à côté d'un état qui se signale", () => {
        const pills = [...TokenResources.pills(makeActor()), ...statusPills({curse: 1})];

        expect(Object.keys(TokenResources.marks(pills, plateOf({}), T0))).toEqual(["status.curse"]);
    });

    it("animations réduites : rien ne bouge", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));

        expect(TokenResources.marks(statusPills({burn: 1}), plateOf({}), T0)).toEqual({});
    });
});

describe("refresh — les états d'un jeton", () => {
    const T0 = 160000;
    const textsOf = plate => plate.children.filter(child => child instanceof FakeText).map(text => text.text);
    const iconsOf = plate => plate.children.filter(child => child.children[0] instanceof FakeSprite);

    beforeEach(() => {
        vi.spyOn(Date, "now").mockReturnValue(T0);
    });

    it("jeton d'un adversaire : pas de réserves, mais ses états, sous le jeton", () => {
        const token = makeToken(makeFoe("Burn", "Burn", "Burn", "Curse"));

        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(token.children).toEqual([plate]);
        expect(textsOf(plate)).toEqual(["3"]);
        expect(iconsOf(plate)).toHaveLength(2);
        expect(plate.fqValues).toEqual({"status.burn": 3, "status.curse": 1});
        expect(plate.y).toBe(100 + TokenResources.METRICS.offset);
    });

    it("jeton d'un joueur : ses réserves, puis ses états", () => {
        const token = makeToken(makeActor({effects: ["Warded", "Frost", "Frost"]}));

        TokenResources.refresh(token);

        expect(textsOf(token[TokenResources.PLATE])).toEqual(["⚡", "7", "✦", "2", "☀", "3", "2"]);
        expect(token[TokenResources.PLATE].fqValues).toEqual({action: 7, mana: 2, zeal: 3, "status.frost": 2, "status.warded": 1});
    });

    it.each([
        ["réglage des réserves éteint", () => {
            settings["fq-card-engine.ShowTokenResources"] = false;
            return makeActor({effects: ["Haunt", "Haunt"]});
        }],
        ["acteur sans réserves FQ", () => makeActor({fq: null, effects: ["Haunt", "Haunt"]})]
    ])("%s : les états restent, seuls", (_label, arrange) => {
        const token = makeToken(arrange());

        TokenResources.refresh(token);

        expect(textsOf(token[TokenResources.PLATE])).toEqual(["2"]);
        expect(token[TokenResources.PLATE].fqValues).toEqual({"status.haunt": 2});
    });

    it("adversaire sans état, ou porteur d'effets qui ne sont pas comptés : pas de plaque", () => {
        const bare = makeToken(makeFoe()), other = makeToken(makeFoe("Prone", "Bénédiction"));

        TokenResources.refresh(bare);
        TokenResources.refresh(other);

        expect(bare[TokenResources.PLATE]).toBeUndefined();
        expect(other.children).toHaveLength(0);
    });

    it("jeton sans acteur : rien, aucune erreur", () => {
        const token = makeToken(null);

        expect(() => TokenResources.refresh(token)).not.toThrow();
        expect(token.children).toHaveLength(0);
    });

    it("premier dessin d'un jeton qui porte déjà des états : sans éclat", () => {
        const token = makeToken(makeFoe("Burn", "Burn"));

        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
        expect(ticker.add).not.toHaveBeenCalled();
    });

    it("un effet de plus : la plaque est redessinée, le nombre suit et se signale", () => {
        const token = makeToken(makeFoe("Burn", "Burn"));
        TokenResources.refresh(token);
        const old = token[TokenResources.PLATE];

        token.actor.effects.push({name: "Burn"});
        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(old.destroyed).toBe(true);
        expect(textsOf(plate)).toEqual(["3"]);
        expect(plate.fqMarks).toEqual({"status.burn": {direction: TokenResources.UP, start: T0}});
        expect(plate.fqParts["status.burn"].count.scale.x).toBe(TokenResources.PULSE.swell);
        expect(plate.fqParts["status.burn"].flash.alpha).toBe(TokenResources.PULSE.flash);
        expect(ticker.add).toHaveBeenCalledTimes(1);
    });

    it("un premier état posé sur un jeton déjà dessiné, qui n'avait pas de plaque : il se signale, son icône enflée", () => {
        const token = makeToken(makeFoe());
        TokenResources.refresh(token);

        token.actor.effects.push({name: "Curse"});
        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(plate.fqMarks).toEqual({"status.curse": {direction: TokenResources.UP, start: T0}});
        expect(plate.fqParts["status.curse"].count).toBe(iconsOf(plate)[0]);
        expect(plate.fqParts["status.curse"].count.scale.x).toBe(TokenResources.PULSE.swell);
        expect(ticker.add).toHaveBeenCalledTimes(1);
    });

    it("un nouvel état à côté des réserves : lui seul se signale", () => {
        const token = makeToken();
        TokenResources.refresh(token);

        token.actor.effects.push({name: "Warded"});
        TokenResources.refresh(token);

        expect(Object.keys(token[TokenResources.PLATE].fqMarks)).toEqual(["status.warded"]);
    });

    it("un effet de moins : le nombre baisse, d'un éclat de retrait", () => {
        const token = makeToken(makeFoe("Frost", "Frost"));
        TokenResources.refresh(token);

        token.actor.effects.pop();
        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(textsOf(plate)).toEqual([]);
        expect(plate.fqMarks).toEqual({"status.frost": {direction: TokenResources.DOWN, start: T0}});
    });

    it("le dernier effet tombe : sa pastille part, et la plaque avec elle s'il ne reste rien", () => {
        const token = makeToken(makeFoe("Curse"));
        TokenResources.refresh(token);
        const old = token[TokenResources.PLATE];

        token.actor.effects.pop();
        TokenResources.refresh(token);

        expect(old.destroyed).toBe(true);
        expect(token[TokenResources.PLATE]).toBeNull();
        expect(token.children).toHaveLength(0);
    });

    it("état retiré puis reposé : il se signale de nouveau", () => {
        const token = makeToken(makeFoe("Curse"));
        TokenResources.refresh(token);
        token.actor.effects.pop();
        TokenResources.refresh(token);

        token.actor.effects.push({name: "Curse"});
        TokenResources.refresh(token);

        expect(Object.keys(token[TokenResources.PLATE].fqMarks)).toEqual(["status.curse"]);
    });

    it("jeton redessiné par Foundry — sa plaque est détruite avec lui : mêmes états, sans éclat", () => {
        const token = makeToken(makeFoe("Burn", "Burn"));
        TokenResources.refresh(token);
        token[TokenResources.PLATE].destroyed = true;

        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
        expect(ticker.add).not.toHaveBeenCalled();
    });

    it("rafraîchissements sans changement : la plaque n'est pas redessinée", () => {
        const token = makeToken(makeFoe("Burn", "Frost"));
        TokenResources.refresh(token);
        const plate = token[TokenResources.PLATE];
        const draw = vi.spyOn(TokenResources, "draw");

        for (let i = 0; i < 50; i++) {
            TokenResources.refresh(token);
        }

        expect(draw).not.toHaveBeenCalled();
        expect(token[TokenResources.PLATE]).toBe(plate);
    });

    it("les états vont à la ligne un peu au-delà de la largeur du jeton", () => {
        const draw = vi.spyOn(TokenResources, "draw");

        TokenResources.refresh(makeToken(makeFoe("Burn"), {w: 200}));

        expect(draw).toHaveBeenCalledWith([], 1, {}, [expect.objectContaining({status: "burn"})], 200 * TokenResources.WRAP);
    });

    it("le jeton change de largeur : ses états sont rangés de nouveau", () => {
        const token = makeToken(makeFoe("Burn"));
        TokenResources.refresh(token);
        const old = token[TokenResources.PLATE];

        token.w = 200;
        TokenResources.refresh(token);

        expect(token[TokenResources.PLATE]).not.toBe(old);
        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
    });

    it("jeton sans largeur connue : aucun retour à la ligne", () => {
        const draw = vi.spyOn(TokenResources, "draw");

        TokenResources.refresh(makeToken(makeFoe("Burn"), {w: 0}));

        expect(draw.mock.calls[0][4]).toBe(Infinity);
    });

    it("trois états chiffrés tiennent sur une ligne sous un jeton d'une case", () => {
        const token = makeToken(makeFoe("Burn", "Burn", "Frost", "Frost", "Curse", "Curse"));

        TokenResources.refresh(token);

        const rows = new Set(token[TokenResources.PLATE].children.filter(child => child instanceof FakeGraphics).map(back => back.calls[2][2]));
        expect(rows.size).toBe(1);
    });

    it("plaque d'états plus large que le jeton : ramenée à sa largeur", () => {
        const token = makeToken(makeFoe(...Array(12).fill("Burn"), "Frost", "Frost", "Curse", "Curse"));

        TokenResources.refresh(token);

        const plate = token[TokenResources.PLATE];
        expect(plate.fqWidth).toBeGreaterThan(100);
        expect(plate.scale.x).toBeCloseTo(100 / plate.fqWidth);
        expect(plate.x).toBeCloseTo(0);
    });

    it("animations réduites : le nombre change d'un coup, sans voile ni horloge", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));
        const token = makeToken(makeFoe("Burn"));
        TokenResources.refresh(token);

        token.actor.effects.push({name: "Burn"});
        TokenResources.refresh(token);

        expect(textsOf(token[TokenResources.PLATE])).toEqual(["2"]);
        expect(token[TokenResources.PLATE].fqMarks).toEqual({});
        expect(ticker.add).not.toHaveBeenCalled();
    });

    it("un effet posé ou retiré met à jour les jetons de son acteur", () => {
        const actor = makeFoe("Burn");
        const token = makeToken(actor);
        actor.getActiveTokens = () => [token];
        actor.documentName = "Actor";
        TokenResources.refresh(token);

        actor.effects.push({name: "Burn"});
        TokenResources.onEffectChanged({parent: actor});

        expect(textsOf(token[TokenResources.PLATE])).toEqual(["2"]);
    });
});
