import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import TokenRef from "../../src/domain/engine/shared/token-ref.js";

/**
 * La référence d'un jeton qui traverse le réseau : ce que celui qui joue envoie
 * au MJ (`of`), et ce que le MJ en retrouve sans dépendre de la scène qu'il
 * affiche (`resolve`, `actorOf`).
 */
describe("TokenRef", () => {
    let originalCanvas;

    beforeEach(() => {
        originalCanvas = globalThis.game.canvas;
    });

    afterEach(() => {
        globalThis.game.canvas = originalCanvas;
    });

    /**
     * Une scène qui connaît ses jetons par id, comme la collection de Foundry.
     *
     * @param {string}   sceneId  - L'id de la scène.
     * @param {string[]} tokenIds - Les ids des jetons qu'elle porte.
     *
     * @returns {object} La scène.
     */
    function sceneWith(sceneId, tokenIds) {
        const tokens = new Map(tokenIds.map(id => [id, {id, uuid: `Scene.${sceneId}.Token.${id}`}]));
        return {id: sceneId, tokens};
    }

    describe("of — ce que celui qui joue envoie", () => {
        it("un jeton du canevas donne l'uuid de son document", () => {
            expect(TokenRef.of({id: "t1", document: {id: "t1", uuid: "Scene.salle.Token.t1"}}))
                .toBe("Scene.salle.Token.t1");
        });

        it("un document de jeton donne son propre uuid", () => {
            expect(TokenRef.of({id: "t1", uuid: "Scene.salle.Token.t1"})).toBe("Scene.salle.Token.t1");
        });

        it("un id est rapporté à la scène donnée", () => {
            expect(TokenRef.of("t1", sceneWith("salle", ["t1"]))).toBe("Scene.salle.Token.t1");
        });

        it("un id est rapporté par défaut à la scène que ce client affiche", () => {
            globalThis.game.canvas = {scene: sceneWith("salle", ["t1"])};

            expect(TokenRef.of("t1")).toBe("Scene.salle.Token.t1");
        });

        // Deux scènes peuvent porter le même id de jeton — une scène dupliquée
        // garde ceux de son modèle. C'est la scène qui tranche, pas l'id.
        it("le même id désigne un jeton différent selon la scène", () => {
            expect(TokenRef.of("t1", sceneWith("salle-1", ["t1"]))).toBe("Scene.salle-1.Token.t1");
            expect(TokenRef.of("t1", sceneWith("salle-2", ["t1"]))).toBe("Scene.salle-2.Token.t1");
        });

        it("un uuid est rendu tel quel", () => {
            expect(TokenRef.of("Scene.salle.Token.t1", sceneWith("autre", ["t1"]))).toBe("Scene.salle.Token.t1");
        });

        it("ce qui ne se résout pas reste un id nu, que le MJ cherchera comme avant", () => {
            expect(TokenRef.of("inconnu", sceneWith("salle", ["t1"]))).toBe("inconnu");
            expect(TokenRef.of("t1", null)).toBe("t1");
            expect(TokenRef.of({id: "t1"})).toBe("t1");
        });

        it("rien ne donne rien", () => {
            expect(TokenRef.of(null)).toBeNull();
            expect(TokenRef.of(undefined)).toBeNull();
            expect(TokenRef.of("")).toBeNull();
        });
    });

    describe("resolve — ce que le MJ retrouve", () => {
        it("un uuid est résolu SANS regarder la scène affichée", () => {
            const tokenDocument = {id: "t1", actor: {id: "gobelin"}};
            globalThis.fromUuidSync = vi.fn(uuid => (uuid === "Scene.salle.Token.t1" ? tokenDocument : null));
            // Le MJ affiche une autre scène : son canevas ne connaît pas ce jeton.
            globalThis.game.canvas = {tokens: {get: vi.fn(() => undefined)}};

            expect(TokenRef.resolve("Scene.salle.Token.t1")).toBe(tokenDocument);
            expect(game.canvas.tokens.get).not.toHaveBeenCalled();
        });

        it("un id nu est cherché dans la scène affichée, comme avant", () => {
            const tokenDocument = {id: "t1"};
            globalThis.game.canvas = {tokens: {get: vi.fn(id => (id === "t1" ? {document: tokenDocument} : undefined))}};

            expect(TokenRef.resolve("t1")).toBe(tokenDocument);
        });

        it("un jeton qui n'existe plus donne null, sans lever", () => {
            globalThis.fromUuidSync = vi.fn(() => undefined);
            globalThis.game.canvas = {tokens: {get: vi.fn(() => undefined)}};

            expect(TokenRef.resolve("Scene.salle.Token.parti")).toBeNull();
            expect(TokenRef.resolve("parti")).toBeNull();
            expect(TokenRef.resolve(null)).toBeNull();
            expect(TokenRef.resolve(undefined)).toBeNull();
        });

        it("sans canevas du tout, un id nu ne désigne personne", () => {
            globalThis.game.canvas = undefined;

            expect(TokenRef.resolve("t1")).toBeNull();
        });
    });

    describe("actorOf", () => {
        it("rend l'acteur PROPRE du jeton désigné", () => {
            const own = {id: "gobelin-2"};
            globalThis.fromUuidSync = vi.fn(() => ({id: "t2", actor: own}));

            expect(TokenRef.actorOf("Scene.salle.Token.t2")).toBe(own);
        });

        it("rend null sans jeton ou sans acteur", () => {
            globalThis.fromUuidSync = vi.fn(() => ({id: "t2", actor: null}));
            expect(TokenRef.actorOf("Scene.salle.Token.t2")).toBeNull();

            globalThis.fromUuidSync = vi.fn(() => null);
            expect(TokenRef.actorOf("Scene.salle.Token.parti")).toBeNull();
        });
    });

    // Le chemin complet : ce que `of` écrit chez le joueur, `resolve` le relit
    // chez un MJ qui regarde ailleurs.
    it("aller-retour : la référence écrite chez le joueur désigne le même jeton chez un MJ parti sur une autre scène", () => {
        const playersScene = sceneWith("salle", ["t1"]);
        const reference = TokenRef.of("t1", playersScene);

        globalThis.game.canvas = {scene: sceneWith("salle-suivante", []), tokens: {get: vi.fn(() => undefined)}};
        globalThis.fromUuidSync = vi.fn(uuid => {
            const [, sceneId, , tokenId] = uuid.split(".");
            return sceneId === playersScene.id ? playersScene.tokens.get(tokenId) : null;
        });

        expect(TokenRef.resolve(reference)).toBe(playersScene.tokens.get("t1"));
    });
});
