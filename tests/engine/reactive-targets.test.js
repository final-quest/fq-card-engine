import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import ReactiveTargets from "../../src/domain/engine/reaction/reactive-targets.js";
import Constants from "../../src/domain/constants.js";
import CardCondition from "../../src/domain/engine/shared/card-condition.js";

const FRIENDLY = 1;
const HOSTILE = -1;

/**
 * Un jeton du combat, sous ses deux formes : le document (disposition, case,
 * visibilité) et le placeable que le moteur tient pour « ciblé ».
 *
 * @param {string} id      - L'id du jeton.
 * @param {object} options - Sa forme.
 * @param {number} options.disposition - Son camp.
 * @param {number} options.x           - Sa colonne, en cases.
 * @param {number} [options.hp=10]     - Ses points de vie, sur 10.
 * @param {boolean} [options.hidden]   - Caché aux joueurs.
 *
 * @returns {object} Le placeable.
 */
function token(id, {disposition, x, hp = 10, hidden = false}) {
    const document = {id, disposition, hidden, x: x * 100, y: 0, width: 1, height: 1};
    const placeable = {id, document, actor: {system: {attributes: {hp: {value: hp, max: 10}}}}};
    document.object = placeable;
    return placeable;
}

/**
 * Monte un combat dont ces jetons sont les combattants ; le premier est le porteur.
 *
 * @param {object[]} tokens       - Les placeables, porteur en tête.
 * @param {string[]} [defeated]   - Les ids des combattants vaincus.
 *
 * @returns {object} L'acteur porteur.
 */
function mountCombat(tokens, defeated = []) {
    const bearer = {id: "bearer-actor", token: tokens[0].document};
    game.combat = {
        combatants: tokens.map(t => ({token: t.document, isDefeated: defeated.includes(t.id)}))
    };
    return bearer;
}

/**
 * Un verdict de jeu qui n'accepte que les groupes de cibles listés, lus comme
 * le moteur les lit : par `Constants.currentTargets`.
 *
 * @param {...string[]} accepted - Les groupes d'ids acceptés.
 *
 * @returns {import("vitest").Mock} Le verdict.
 */
function acceptOnly(...accepted) {
    const keys = accepted.map(group => group.join(","));
    return vi.fn(() => keys.includes(Constants.currentTargets.map(t => t.id).join(",")));
}

const HOSTILE_CHOICE = {reactive: true, minReach: "1", maxReach: "8", damage: "1d6[piercing]"};
const FRIENDLY_CHOICE = {reactive: true, minReach: "0", maxReach: "8", heal: "2d4"};

describe("ReactiveTargets", () => {
    let attacker;

    beforeEach(() => {
        attacker = vi.spyOn(CardCondition, "lastAttackerToken").mockReturnValue(undefined);
        game.user.targets = new Set();
    });

    afterEach(() => {
        attacker.mockRestore();
        game.combat = null;
    });

    describe("camp", () => {
        it("des dégâts, une attaque ou une sauvegarde visent l'ennemi", () => {
            expect(ReactiveTargets.campOf({damage: "2"})).toBe("enemies");
            expect(ReactiveTargets.campOf({hitType: "attack"})).toBe("enemies");
            expect(ReactiveTargets.campOf({hitType: "save"})).toBe("enemies");
        });

        it("un soin, un bouclier, une aide visent l'allié", () => {
            expect(ReactiveTargets.campOf({heal: "2"})).toBe("allies");
            expect(ReactiveTargets.campOf({damage: "  "})).toBe("allies");
            expect(ReactiveTargets.campOf({})).toBe("allies");
        });

        it("la donnée de la carte tranche la déduction", () => {
            expect(ReactiveTargets.campOf({reactiveCamp: "enemies"})).toBe("enemies");
            expect(ReactiveTargets.campOf({reactiveCamp: "allies", damage: "2"})).toBe("allies");
            expect(ReactiveTargets.campOf({reactiveCamp: "n'importe quoi", damage: "2"})).toBe("enemies");
        });
    });

    describe("annonce à la préparation", () => {
        it("dit au joueur sur qui la carte se jouera, selon la même règle que le choix", () => {
            expect(ReactiveTargets.hintKey(HOSTILE_CHOICE)).toBe("FQCARDENGINE.PreparedTargetsEnemies");
            expect(ReactiveTargets.hintKey(FRIENDLY_CHOICE)).toBe("FQCARDENGINE.PreparedTargetsAllies");
            expect(ReactiveTargets.hintKey({...FRIENDLY_CHOICE, reactiveCamp: "enemies"}))
                .toBe("FQCARDENGINE.PreparedTargetsEnemies");
            expect(ReactiveTargets.hintKey({reactive: true, minReach: "", maxReach: "", damage: "3"}))
                .toBe("FQCARDENGINE.PreparedTargetsSelf");
        });

        it("ne dit rien d'un ciblage que la préparation ne choisit pas", () => {
            expect(ReactiveTargets.hintKey({reactive: true, targetType: "Skeletons"})).toBeNull();
        });

        it("chaque annonce a sa traduction, en français comme en anglais", async () => {
            const fs = await import("fs");
            const keys = ["FQCARDENGINE.PreparedTargetsEnemies", "FQCARDENGINE.PreparedTargetsAllies",
                "FQCARDENGINE.PreparedTargetsSelf"];
            for (const lang of ["fr", "en"]) {
                const strings = JSON.parse(fs.readFileSync(`lang/${lang}.json`, "utf-8"));
                expect(keys.filter(key => !strings[key])).toEqual([]);
            }
        });
    });

    describe("carte offensive", () => {
        it("vise l'ennemi qui remplit ses conditions, et jamais la sélection du joueur", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const ally = token("ally", {disposition: FRIENDLY, x: 1});
            const wolf = token("wolf", {disposition: HOSTILE, x: 3});
            const bearer = mountCombat([me, ally, wolf]);
            game.user.targets = new Set([ally]);

            const targets = ReactiveTargets.choose(HOSTILE_CHOICE, bearer, acceptOnly(["wolf"]));

            expect(targets).toEqual([wolf]);
            expect([...game.user.targets]).toEqual([ally]);
        });

        it("le dernier assaillant passe avant un ennemi plus proche", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const near = token("near", {disposition: HOSTILE, x: 1});
            const archer = token("archer", {disposition: HOSTILE, x: 6});
            const bearer = mountCombat([me, near, archer]);
            attacker.mockReturnValue(archer.document);

            expect(ReactiveTargets.choose(HOSTILE_CHOICE, bearer, () => true)).toEqual([archer]);
        });

        it("sans assaillant, l'ennemi le plus proche passe en premier", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const far = token("far", {disposition: HOSTILE, x: 6});
            const near = token("near", {disposition: HOSTILE, x: 2});
            const bearer = mountCombat([me, far, near]);

            expect(ReactiveTargets.choose(HOSTILE_CHOICE, bearer, () => true)).toEqual([near]);
        });

        it("n'achève pas un ennemi à terre, vaincu ou caché", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const corpse = token("corpse", {disposition: HOSTILE, x: 1, hp: 0});
            const beaten = token("beaten", {disposition: HOSTILE, x: 1});
            const lurker = token("lurker", {disposition: HOSTILE, x: 1, hidden: true});
            const bearer = mountCombat([me, corpse, beaten, lurker], ["beaten"]);

            expect(ReactiveTargets.choose(HOSTILE_CHOICE, bearer, () => true)).toBeNull();
        });

        it("aucun ennemi ne remplit les conditions : la carte attend", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const wolf = token("wolf", {disposition: HOSTILE, x: 3});
            const bearer = mountCombat([me, wolf]);

            expect(ReactiveTargets.choose(HOSTILE_CHOICE, bearer, () => false)).toBeNull();
        });

        it("une carte à plusieurs cibles réunit les meilleures, autant qu'elle en admet", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const a = token("a", {disposition: HOSTILE, x: 1});
            const b = token("b", {disposition: HOSTILE, x: 2});
            const c = token("c", {disposition: HOSTILE, x: 3});
            const bearer = mountCombat([me, c, b, a]);
            const verdict = acceptOnly(["a"], ["b"], ["c"], ["a", "b"]);

            expect(ReactiveTargets.choose({...HOSTILE_CHOICE, nbTargets: "3"}, bearer, verdict)).toEqual([a, b]);
        });

        it("un nombre de cibles sans limite (`infini`) réunit toutes celles qui conviennent", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const a = token("a", {disposition: HOSTILE, x: 1});
            const b = token("b", {disposition: HOSTILE, x: 2});
            const c = token("c", {disposition: HOSTILE, x: 3});
            const bearer = mountCombat([me, c, b, a]);

            expect(ReactiveTargets.choose({...HOSTILE_CHOICE, nbTargets: "infini"}, bearer, () => true))
                .toEqual([a, b, c]);
        });
    });

    describe("carte bienveillante", () => {
        it("vise l'allié le plus mal en point, porteur compris, jamais l'ennemi", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0, hp: 6});
            const hurt = token("hurt", {disposition: FRIENDLY, x: 5, hp: 2});
            const wolf = token("wolf", {disposition: HOSTILE, x: 1, hp: 1});
            const bearer = mountCombat([me, hurt, wolf]);

            expect(ReactiveTargets.choose(FRIENDLY_CHOICE, bearer, () => true)).toEqual([hurt]);
            expect(ReactiveTargets.candidates(FRIENDLY_CHOICE, bearer)).toEqual([hurt, me]);
        });

        it("un allié à terre reste une cible", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const down = token("down", {disposition: FRIENDLY, x: 2, hp: 0});
            const bearer = mountCombat([me, down], ["down"]);

            expect(ReactiveTargets.choose(FRIENDLY_CHOICE, bearer, acceptOnly(["down"]))).toEqual([down]);
        });
    });

    describe("carte sans portée", () => {
        it("se juge sans aucune cible, même si le joueur en a sélectionné", () => {
            const me = token("me", {disposition: FRIENDLY, x: 0});
            const wolf = token("wolf", {disposition: HOSTILE, x: 1});
            const bearer = mountCombat([me, wolf]);
            game.user.targets = new Set([wolf]);
            const verdict = acceptOnly([]);

            expect(ReactiveTargets.choose({reactive: true, minReach: "", maxReach: ""}, bearer, verdict)).toEqual([]);
            expect(verdict).toHaveBeenCalledTimes(1);
            expect(ReactiveTargets.choose({reactive: true}, bearer, () => false)).toBeNull();
        });
    });

    describe("cibles imposées (Constants.withTargets)", () => {
        it("tiennent le temps du travail, puis rendent la sélection du joueur", async () => {
            const mine = token("mine", {disposition: HOSTILE, x: 1});
            const chosen = token("chosen", {disposition: HOSTILE, x: 2});
            game.user.targets = new Set([mine]);
            let seen;

            await Constants.withTargets([chosen], async () => {
                await Promise.resolve();
                seen = Constants.myTargets();
            });

            expect(seen).toEqual([chosen]);
            expect(Constants.myTargets()).toEqual([mine]);
        });

        it("rendent la sélection même quand le travail échoue", async () => {
            const mine = token("mine", {disposition: HOSTILE, x: 1});
            game.user.targets = new Set([mine]);

            await expect(Constants.withTargets([], async () => {
                throw new Error("échec");
            })).rejects.toThrow("échec");
            expect(Constants.withTargetsSync([], () => Constants.currentTargets)).toEqual([]);
            expect(Constants.currentTargets).toEqual([mine]);
        });

        // Avec une case unique, chaque travail « restaurait » en finissant les
        // cibles trouvées en arrivant : le premier fini, le second restaurait
        // celles du premier, imposées dès lors à tous les jeux suivants.
        it("deux travaux entrecroisés ne laissent aucune cible imposée derrière eux", async () => {
            const mine = token("mine", {disposition: HOSTILE, x: 1});
            const first = token("first", {disposition: HOSTILE, x: 2});
            const second = token("second", {disposition: HOSTILE, x: 3});
            game.user.targets = new Set([mine]);
            let finishFirst;
            let finishSecond;

            const a = Constants.withTargets([first], () => new Promise(resolve => {
                finishFirst = resolve;
            }));
            const b = Constants.withTargets([second], () => new Promise(resolve => {
                finishSecond = resolve;
            }));
            expect(Constants.currentTargets).toEqual([second]);

            finishFirst();
            await a;
            expect(Constants.currentTargets).toEqual([second]);

            finishSecond();
            await b;
            expect(Constants.currentTargets).toEqual([mine]);
        });
    });
});
