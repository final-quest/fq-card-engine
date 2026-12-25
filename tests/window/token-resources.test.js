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
    globalThis.canvas = {dimensions: {size: 100}, tokens: {placeables: []}};
    delete globalThis.foundry.canvas;
    document.documentElement.removeAttribute("style");
    TokenResources.reset();
});

afterEach(() => {
    vi.restoreAllMocks();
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
