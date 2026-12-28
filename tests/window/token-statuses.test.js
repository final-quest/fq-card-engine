import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import TokenStatuses from "../../src/domain/interface/token-statuses.js";
import StatusEffects from "../../src/domain/system/effects/status-effects.js";

/**
 * Couvre les états comptés sous les jetons : ce qui se compte sur un acteur, et
 * l'icône d'un statut — posée aussitôt si Foundry l'a déjà chargée, plus tard
 * sinon. PIXI et le chargeur d'images de Foundry sont remplacés par des
 * doublures ; le dessin réel se vérifie dans un navigateur.
 */

class FakeContainer {
    constructor() {
        this.children = [];
    }

    addChild(child) {
        this.children.push(child);
        return child;
    }
}

class FakeSprite {
    constructor(texture) {
        this.texture = texture;
        this.destroyed = false;
    }
}

const EMPTY = {valid: false, label: "vide"};
const BURN = StatusEffects.counted().find(status => status.key === "burn");

/**
 * Laisse passer les promesses en attente : l'image arrive.
 *
 * @returns {Promise<void>}
 */
async function settle() {
    for (let i = 0; i < 5; i++) {
        await Promise.resolve();
    }
}

/**
 * Construit un acteur porteur d'effets, donnés par leur nom.
 *
 * @param {...string} names - Les noms de ses effets.
 *
 * @returns {object} L'acteur.
 */
function actorWith(...names) {
    return {effects: names.map(name => ({name}))};
}

beforeEach(() => {
    globalThis.PIXI = {Container: FakeContainer, Sprite: FakeSprite, Texture: {EMPTY}};
    globalThis.foundry.canvas = {getTexture: vi.fn(() => null), loadTexture: vi.fn(async () => null)};
});

afterEach(() => {
    vi.restoreAllMocks();
    delete globalThis.PIXI;
    delete globalThis.foundry.canvas;
});

describe("pills — les états comptés d'un acteur", () => {
    it("une pastille par statut FQ porté, avec le nombre de ses effets", () => {
        const pills = TokenStatuses.pills(actorWith("Burn", "Burn", "Frost", "Burn"));

        expect(pills).toEqual([
            {key: "status.burn", status: "burn", img: BURN.img, value: 3},
            {key: "status.frost", status: "frost", img: StatusEffects.expand("frost")[0].img, value: 1}
        ]);
    });

    it("dans l'ordre du registre, quel que soit l'ordre où les effets ont été posés", () => {
        const pills = TokenStatuses.pills(actorWith("Warded", "Curse", "Air Effect", "Poison", "Burn"));

        expect(pills.map(pill => pill.status)).toEqual(["poison", "burn", "curse", "air", "warded"]);
    });

    it("chaque statut du registre est compté sous le nom de ses effets", () => {
        const pills = TokenStatuses.pills(actorWith(...StatusEffects.counted().map(status => status.name)));

        expect(pills.map(pill => [pill.status, pill.value]))
            .toEqual(StatusEffects.counted().map(status => [status.key, 1]));
    });

    it("l'acide pose trois effets : la pastille en compte trois", () => {
        const names = StatusEffects.expand("acid").map(data => data.name);

        expect(TokenStatuses.pills(actorWith(...names))).toEqual([expect.objectContaining({status: "acid", value: 3})]);
    });

    it("les autres effets ne sont pas comptés : conditions dnd5e, effets propres à une carte", () => {
        expect(TokenStatuses.pills(actorWith("Prone", "Bénédiction", "burn", "Frost "))).toEqual([]);
    });

    it("un effet écrit à la main sous le nom d'un statut est compté avec lui, sous l'icône du statut", () => {
        const actor = {effects: [{name: "Frost", img: "icons/rune.webp"}, {name: "Frost"}]};

        expect(TokenStatuses.pills(actor)).toEqual([expect.objectContaining({status: "frost", value: 2, img: StatusEffects.expand("frost")[0].img})]);
    });

    it("la collection d'effets de Foundry — une Map parcourue par ses valeurs — est lue comme un tableau", () => {
        class Collection extends Map {
            [Symbol.iterator]() {
                return this.values();
            }
        }
        const effects = new Collection([["a", {name: "Haunt"}], ["b", {name: "Haunt"}]]);

        expect(TokenStatuses.pills({effects})).toEqual([expect.objectContaining({status: "haunt", value: 2})]);
    });

    it("acteur sans effet, sans collection d'effets, ou pas d'acteur : aucune pastille", () => {
        expect(TokenStatuses.pills(actorWith())).toEqual([]);
        expect(TokenStatuses.pills({})).toEqual([]);
        expect(TokenStatuses.pills(undefined)).toEqual([]);
        expect(TokenStatuses.pills({effects: [undefined, {}]})).toEqual([]);
    });
});

describe("icon — l'icône d'un statut", () => {
    it("un carré à la taille voulue, dans un conteneur qui garde sa place", () => {
        const holder = TokenStatuses.icon(BURN.img, 15);

        expect(holder).toBeInstanceOf(FakeContainer);
        expect(holder.children).toHaveLength(1);
        expect(holder.children[0]).toBeInstanceOf(FakeSprite);
        expect([holder.children[0].width, holder.children[0].height]).toEqual([15, 15]);
    });

    it("image déjà chargée par Foundry : posée aussitôt, sans rien redemander", async () => {
        const texture = {valid: true};
        foundry.canvas.getTexture.mockReturnValue(texture);

        const [sprite] = TokenStatuses.icon(BURN.img, 15).children;
        await settle();

        expect(foundry.canvas.getTexture).toHaveBeenCalledWith(BURN.img);
        expect(sprite.texture).toBe(texture);
        expect(foundry.canvas.loadTexture).not.toHaveBeenCalled();
    });

    it("image pas encore chargée : le carré est vide, puis l'image vient s'y poser à la même taille", async () => {
        const texture = {valid: true};
        foundry.canvas.loadTexture.mockResolvedValue(texture);

        const [sprite] = TokenStatuses.icon(BURN.img, 30).children;
        expect(sprite.texture).toBe(EMPTY);
        sprite.width = sprite.height = 1;
        await settle();

        expect(foundry.canvas.loadTexture).toHaveBeenCalledWith(BURN.img, {fallback: "icons/svg/hazard.svg"});
        expect(sprite.texture).toBe(texture);
        expect([sprite.width, sprite.height]).toEqual([30, 30]);
    });

    it("image rangée par Foundry mais plus valide : redemandée", async () => {
        const texture = {valid: true};
        foundry.canvas.getTexture.mockReturnValue({valid: false});
        foundry.canvas.loadTexture.mockResolvedValue(texture);

        const [sprite] = TokenStatuses.icon(BURN.img, 15).children;
        expect(sprite.texture).toBe(EMPTY);
        await settle();

        expect(sprite.texture).toBe(texture);
    });

    it("pastille détruite avant l'arrivée de l'image : on n'y touche plus", async () => {
        foundry.canvas.loadTexture.mockResolvedValue({valid: true});

        const [sprite] = TokenStatuses.icon(BURN.img, 15).children;
        sprite.destroyed = true;
        await settle();

        expect(sprite.texture).toBe(EMPTY);
    });

    it.each([
        ["introuvable — le chargeur ne rend rien", async () => null],
        ["rendue invalide", async () => ({valid: false})],
        ["dont le chargement échoue", async () => {
            throw new Error("réseau coupé");
        }],
        ["dont le chargeur échoue d'emblée", () => {
            throw new Error("chargeur cassé");
        }]
    ])("image %s : le carré reste vide, sans erreur", async (_label, load) => {
        foundry.canvas.loadTexture.mockImplementation(load);
        const unhandled = vi.fn();
        process.on("unhandledRejection", unhandled);

        const [sprite] = TokenStatuses.icon(BURN.img, 15).children;
        await settle();
        await new Promise(resolve => setTimeout(resolve, 0));
        process.off("unhandledRejection", unhandled);

        expect(sprite.texture).toBe(EMPTY);
        expect([sprite.width, sprite.height]).toEqual([15, 15]);
        expect(unhandled).not.toHaveBeenCalled();
    });

    it.each([
        ["sans chargeur d'images", () => {
            globalThis.foundry.canvas = {};
        }],
        ["sans scène de Foundry", () => {
            delete globalThis.foundry.canvas;
        }]
    ])("%s : le carré reste vide, sans erreur", async (_label, arrange) => {
        arrange();

        const [sprite] = TokenStatuses.icon(BURN.img, 15).children;
        await settle();

        expect(sprite.texture).toBe(EMPTY);
    });
});
