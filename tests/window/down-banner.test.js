import {beforeEach, describe, expect, it, vi} from "vitest";
import {DEATH_SAVE_COUNT, downState, renderDownBanner} from "../../src/domain/interface/window/down-banner.js";

/**
 * Couvre le bandeau « À terre » d'une barre de main : l'état lu sur l'acteur
 * (`downState`) et sa peinture dans le DOM de la barre (`renderDownBanner`),
 * sur la structure que pose `hand.hbs`.
 */

/**
 * Construit un acteur aux points de vie et aux jets de sauvegarde donnés.
 *
 * @param {object}   [options]          - Les traits de l'acteur.
 * @param {*}        [options.hp]       - Ses points de vie courants.
 * @param {string}   [options.type]     - Son type de document.
 * @param {*}        [options.success]  - Ses jets de mort réussis.
 * @param {*}        [options.failure]  - Ses jets de mort ratés.
 * @param {string[]} [options.statuses] - Ses statuts.
 *
 * @returns {object} L'acteur.
 */
function makeActor({hp = 0, type = "character", success = 0, failure = 0, statuses = []} = {}) {
    return {
        type,
        statuses: new Set(statuses),
        system: {attributes: {hp: {value: hp, max: 30}, death: {success, failure}}}
    };
}

/**
 * Pose dans le document le bandeau tel que le gabarit de la barre le rend.
 *
 * @returns {HTMLElement} La racine du bandeau.
 */
function mountBanner() {
    const pips = "<span class=\"fq-hand-down-pip\"></span>".repeat(DEATH_SAVE_COUNT);
    document.body.innerHTML = `
        <div class="fq-hand-down" data-hand="down" style="display:none">
            <span class="fq-hand-down-title" data-down="title"></span>
            <span class="fq-hand-down-saves" data-down="saves" role="img">
                <span class="fq-hand-down-group" data-down-group="success">${pips}</span>
                <span class="fq-hand-down-group" data-down-group="failure">${pips}</span>
            </span>
        </div>`;
    return document.querySelector("[data-hand='down']");
}

/**
 * Le nombre de pastilles cochées d'un groupe du bandeau.
 *
 * @param {HTMLElement} root - La racine du bandeau.
 * @param {string}      kind - `success` ou `failure`.
 *
 * @returns {number} Le nombre de pastilles cochées.
 */
function litPips(root, kind) {
    return root.querySelectorAll(`[data-down-group='${kind}'] .fq-hand-down-pip--on`).length;
}

describe("downState — l'état « à terre » d'un acteur", () => {
    it.each([
        ["debout", makeActor({hp: 12})],
        ["à 1 point de vie", makeActor({hp: 1})],
        ["sans acteur", undefined],
        ["sans points de vie lisibles", {type: "character", system: {}}]
    ])("%s : pas à terre", (_label, actor) => {
        expect(downState(actor)).toBeNull();
    });

    it("personnage à 0 point de vie : à terre, avec ses jets de sauvegarde", () => {
        expect(downState(makeActor({success: 2, failure: 1})))
            .toEqual({dead: false, saves: {success: 2, failure: 1}});
    });

    it("personnage à 0 point de vie sans aucun jet : à terre, compteurs à zéro", () => {
        expect(downState(makeActor())).toEqual({dead: false, saves: {success: 0, failure: 0}});
    });

    it("points de vie négatifs : à terre aussi", () => {
        expect(downState(makeActor({hp: -4}))?.dead).toBe(false);
    });

    it("trois échecs : mort", () => {
        expect(downState(makeActor({success: 1, failure: 3})))
            .toEqual({dead: true, saves: {success: 1, failure: 3}});
    });

    it("statut « mort » posé sur l'acteur : mort, quels que soient ses jets", () => {
        expect(downState(makeActor({failure: 1, statuses: ["dead"]}))?.dead).toBe(true);
    });

    it("statut « mort » sur un acteur encore debout : pas à terre — ce sont les points de vie qui décident", () => {
        expect(downState(makeActor({hp: 5, statuses: ["dead"]}))).toBeNull();
    });

    it.each(["npc", "minion"])("acteur de type %s à 0 point de vie : à terre, sans jets de sauvegarde", type => {
        expect(downState(makeActor({type, success: 2, failure: 2}))).toEqual({dead: false, saves: null});
    });

    it("acteur sans type à 0 point de vie : à terre, sans jets de sauvegarde", () => {
        const actor = makeActor({success: 2, failure: 2});
        delete actor.type;

        expect(downState(actor)).toEqual({dead: false, saves: null});
    });

    it("PNJ au statut « mort » : mort, toujours sans jets", () => {
        expect(downState(makeActor({type: "npc", statuses: ["dead"]}))).toEqual({dead: true, saves: null});
    });

    it("compteurs aberrants : ramenés entre zéro et trois", () => {
        expect(downState(makeActor({success: 7, failure: -2}))?.saves).toEqual({success: 3, failure: 0});
        expect(downState(makeActor({success: "2", failure: null}))?.saves).toEqual({success: 2, failure: 0});
        expect(downState(makeActor({success: 1.9, failure: "abc"}))?.saves).toEqual({success: 1, failure: 0});
    });

    it("acteur sans bloc de jets de sauvegarde : compteurs à zéro", () => {
        const actor = {type: "character", system: {attributes: {hp: {value: 0}}}};

        expect(downState(actor)).toEqual({dead: false, saves: {success: 0, failure: 0}});
    });

    it("acteur sans jeu de statuts : seuls ses jets décident de sa mort", () => {
        const actor = {type: "character", system: {attributes: {hp: {value: 0}, death: {failure: 3}}}};

        expect(downState(actor)?.dead).toBe(true);
    });
});

describe("renderDownBanner — le bandeau de la barre", () => {
    let root;

    beforeEach(() => {
        root = mountBanner();
        game.i18n.localize = vi.fn(key => key);
        game.i18n.format = vi.fn((key, data) => key + JSON.stringify(data));
    });

    it("acteur debout : le bandeau reste caché", () => {
        expect(renderDownBanner(root, makeActor({hp: 9}))).toBeNull();

        expect(root.style.display).toBe("none");
    });

    it("barre sans acteur : le bandeau reste caché", () => {
        expect(renderDownBanner(root, undefined)).toBeNull();

        expect(root.style.display).toBe("none");
    });

    it("sans bandeau dans la barre : rien à peindre, aucune erreur", () => {
        expect(renderDownBanner(undefined, makeActor())).toBeNull();
        expect(renderDownBanner(null, makeActor())).toBeNull();
    });

    it("personnage à terre : bandeau affiché, titré « À terre », pastilles cochées d'après ses jets", () => {
        const state = renderDownBanner(root, makeActor({success: 2, failure: 1}));

        expect(state).toEqual({dead: false, saves: {success: 2, failure: 1}});
        expect(root.style.display).toBe("flex");
        expect(root.querySelector("[data-down='title']").textContent).toBe("FQCARDENGINE.HandDownTitle");
        expect(root.classList.contains("fq-hand-down--dead")).toBe(false);
        expect(litPips(root, "success")).toBe(2);
        expect(litPips(root, "failure")).toBe(1);
    });

    it("les pastilles cochées sont les PREMIÈRES de leur groupe", () => {
        renderDownBanner(root, makeActor({success: 1, failure: 2}));

        const lit = kind => [...root.querySelectorAll(`[data-down-group='${kind}'] .fq-hand-down-pip`)]
            .map(pip => pip.classList.contains("fq-hand-down-pip--on"));
        expect(lit("success")).toEqual([true, false, false]);
        expect(lit("failure")).toEqual([true, true, false]);
    });

    it("aucun jet encore tombé : six pastilles vides", () => {
        renderDownBanner(root, makeActor());

        expect(litPips(root, "success")).toBe(0);
        expect(litPips(root, "failure")).toBe(0);
        expect(root.querySelector("[data-down='saves']").style.display).toBe("");
    });

    it("le compte des jets est donné en toutes lettres aux lecteurs d'écran", () => {
        renderDownBanner(root, makeActor({success: 2, failure: 1}));

        expect(game.i18n.format).toHaveBeenCalledWith("FQCARDENGINE.HandDeathSaves",
            {success: 2, failure: 1, total: DEATH_SAVE_COUNT});
        expect(root.querySelector("[data-down='saves']").getAttribute("aria-label"))
            .toBe("FQCARDENGINE.HandDeathSaves{\"success\":2,\"failure\":1,\"total\":3}");
    });

    it("trois échecs : bandeau « Mort », marqué comme tel", () => {
        const state = renderDownBanner(root, makeActor({success: 1, failure: 3}));

        expect(state.dead).toBe(true);
        expect(root.querySelector("[data-down='title']").textContent).toBe("FQCARDENGINE.HandDeadTitle");
        expect(root.classList.contains("fq-hand-down--dead")).toBe(true);
        expect(litPips(root, "failure")).toBe(3);
    });

    it("PNJ à terre : bandeau sans pastilles", () => {
        renderDownBanner(root, makeActor({type: "npc"}));

        expect(root.style.display).toBe("flex");
        expect(root.querySelector("[data-down='title']").textContent).toBe("FQCARDENGINE.HandDownTitle");
        expect(root.querySelector("[data-down='saves']").style.display).toBe("none");
        expect(game.i18n.format).not.toHaveBeenCalled();
    });

    it("un jet de plus : la pastille suivante se coche au rendu suivant", () => {
        renderDownBanner(root, makeActor({failure: 1}));
        renderDownBanner(root, makeActor({failure: 2}));

        expect(litPips(root, "failure")).toBe(2);
    });

    it("le personnage se relève : le bandeau se cache", () => {
        renderDownBanner(root, makeActor({success: 2}));
        renderDownBanner(root, makeActor({hp: 1}));

        expect(root.style.display).toBe("none");
    });

    it("retombé après s'être relevé : les pastilles repartent de ses jets du moment, pas des anciens", () => {
        renderDownBanner(root, makeActor({success: 2, failure: 2}));
        renderDownBanner(root, makeActor({hp: 4}));
        renderDownBanner(root, makeActor());

        expect(root.style.display).toBe("flex");
        expect(litPips(root, "success")).toBe(0);
        expect(litPips(root, "failure")).toBe(0);
    });

    it("mort puis ranimé à terre : le bandeau redevient « À terre »", () => {
        renderDownBanner(root, makeActor({failure: 3}));
        renderDownBanner(root, makeActor({failure: 0}));

        expect(root.classList.contains("fq-hand-down--dead")).toBe(false);
        expect(root.querySelector("[data-down='title']").textContent).toBe("FQCARDENGINE.HandDownTitle");
    });

    it("PNJ puis personnage sur la même barre : les pastilles reparaissent", () => {
        renderDownBanner(root, makeActor({type: "npc"}));
        renderDownBanner(root, makeActor({success: 1}));

        expect(root.querySelector("[data-down='saves']").style.display).toBe("");
        expect(litPips(root, "success")).toBe(1);
    });

    it("bandeau amputé de son titre ou de ses pastilles : le reste est peint sans erreur", () => {
        root.querySelector("[data-down='title']").remove();
        root.querySelector("[data-down='saves']").remove();

        expect(renderDownBanner(root, makeActor({failure: 1}))).toEqual({dead: false, saves: {success: 0, failure: 1}});
        expect(root.style.display).toBe("flex");
    });
});
