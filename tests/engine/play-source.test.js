import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {executeAsGM: vi.fn()}
}));

import PlaySource from "../../src/domain/engine/shared/play-source.js";
import Minion from "../../src/domain/engine/shared/minion.js";

const SCOPE = "fq-card-engine";
const HERO = {id: "hero1"};
const CARD = {name: "FQCARDTITLE.fireball"};

/**
 * L'estampille d'un jeu de carte : ce qui dit, à côté du jeu, quelle carte a
 * fait bouger des points de vie — sur le moment (options de mise à jour) et
 * dans la durée (effets posés, sbires invoqués).
 */
describe("PlaySource", () => {
    /** @type {object[]} Les jeux ouverts par le test, refermés quoi qu'il arrive. */
    let opened;

    /**
     * Ouvre un jeu et le retient pour le refermer en fin de test.
     *
     * @param {object} [card]   - La carte jouée.
     * @param {object} [choice] - Le choix joué.
     *
     * @returns {?object} L'estampille.
     */
    function open(card = CARD, choice = {}) {
        const play = PlaySource.open(HERO, card, choice);
        opened.push(play);
        return play;
    }

    beforeEach(() => {
        opened = [];
    });

    afterEach(() => {
        opened.forEach(play => PlaySource.close(play));
    });

    describe("of", () => {
        it("nomme l'acteur, la carte et le choix joués", () => {
            const play = PlaySource.of(HERO, CARD, {name: "FQCARDCHOICE.red"});

            expect(play).toEqual({
                id: expect.any(String),
                actorId: "hero1",
                cardName: "FQCARDTITLE.fireball",
                choiceName: "FQCARDCHOICE.red"
            });
        });

        it("laisse le choix vide quand il n'a pas de nom", () => {
            expect(PlaySource.of(HERO, CARD, {name: ""}).choiceName).toBeNull();
            expect(PlaySource.of(HERO, CARD, {}).choiceName).toBeNull();
        });

        it("distingue deux jeux de la même carte", () => {
            expect(PlaySource.of(HERO, CARD, {}).id).not.toBe(PlaySource.of(HERO, CARD, {}).id);
        });

        it("ne rend rien sans carte nommée", () => {
            expect(PlaySource.of(HERO, null, {})).toBeNull();
            expect(PlaySource.of(HERO, {}, {})).toBeNull();
        });
    });

    describe("update", () => {
        it("porte l'estampille dans les options de la mise à jour", () => {
            const actor = {update: vi.fn()};
            const play = PlaySource.of(HERO, CARD, {});

            PlaySource.update(actor, {"system.attributes.hp.value": 3}, play);

            expect(actor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 3}, {[SCOPE]: {play}});
        });

        it("part comme une mise à jour ordinaire sans estampille", () => {
            const actor = {update: vi.fn()};

            PlaySource.update(actor, {"system.attributes.hp.value": 3});

            expect(actor.update).toHaveBeenCalledWith({"system.attributes.hp.value": 3});
        });
    });

    describe("currentSource", () => {
        it("ne nomme aucune carte hors de tout jeu", () => {
            expect(PlaySource.currentSource()).toBeNull();
        });

        it("nomme la carte en cours de résolution, sans l'id du jeu", () => {
            open(CARD, {name: "FQCARDCHOICE.red"});

            expect(PlaySource.currentSource()).toEqual({
                cardName: "FQCARDTITLE.fireball",
                choiceName: "FQCARDCHOICE.red"
            });
        });

        it("oublie la carte une fois son jeu refermé", () => {
            const play = open();

            PlaySource.close(play);

            expect(PlaySource.currentSource()).toBeNull();
        });

        it("rend la main à la carte qui attendait quand une carte réactive se referme", () => {
            open(CARD);
            const reactive = open({name: "FQCARDTITLE.riposte"});
            expect(PlaySource.currentSource().cardName).toBe("FQCARDTITLE.riposte");

            PlaySource.close(reactive);

            expect(PlaySource.currentSource().cardName).toBe("FQCARDTITLE.fireball");
        });

        it("ne referme que le jeu demandé, même s'il s'est ouvert le premier", () => {
            const first = open(CARD);
            open({name: "FQCARDTITLE.riposte"});

            PlaySource.close(first);

            expect(PlaySource.currentSource().cardName).toBe("FQCARDTITLE.riposte");
        });

        it("n'ouvre rien pour une carte sans nom", () => {
            expect(PlaySource.open(HERO, {}, {})).toBeNull();
            expect(PlaySource.currentSource()).toBeNull();
        });
    });

    describe("sbire invoqué", () => {
        beforeEach(() => {
            globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: SCOPE};
        });

        it("porte la carte qui l'invoque", () => {
            open(CARD, {name: "FQCARDCHOICE.red"});
            const actorData = {};

            Minion.stampSummoner(actorData, {type: "skeleton"});

            expect(actorData.flags[SCOPE].source).toEqual({
                cardName: "FQCARDTITLE.fireball",
                choiceName: "FQCARDCHOICE.red"
            });
        });

        it("ne porte aucune carte quand il ne naît pas d'un jeu de carte", () => {
            const actorData = {};

            Minion.stampSummoner(actorData, {type: "skeleton"});

            expect(actorData.flags[SCOPE]).not.toHaveProperty("source");
        });
    });
});
