import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import TokenResources from "../../src/domain/interface/token-resources.js";

/**
 * Couvre les plaques de réserves sous les jetons : quels jetons en reçoivent,
 * ce qu'elles affichent, et leur cycle de vie sur le jeton — dessin, redessin,
 * placement, retrait. PIXI est remplacé par des doublures qui gardent ce que le
 * module y écrit ; le dessin réel se vérifie dans un navigateur.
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
 * Construit un acteur pourvu de réserves FQ.
 *
 * @param {object} [options] - Ses traits.
 *
 * @returns {object} L'acteur.
 */
function makeActor({action = [7, 10], mana = [2, 5], zeal = [3, 8], isOwner = true, hasPlayerOwner = false, fq = undefined} = {}) {
    const reserve = ([value, max]) => ({value, max});
    return {
        isOwner, hasPlayerOwner,
        system: {fq: fq === null ? undefined : (fq ?? {action: reserve(action), mana: reserve(mana), zeal: reserve(zeal)})}
    };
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
    globalThis.PIXI = {Container: FakeDisplay, Graphics: FakeGraphics, Text: FakeText, TextStyle: FakeStyle};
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
