import {beforeEach, describe, expect, test, vi} from "vitest";
import CharGauges, {gaugesVisible, renderGauges} from "../../src/domain/interface/window/char-gauges.js";

// `char-gauges.js` lit `game.settings` et écrit dans le DOM (jsdom). Les jauges
// appartiennent désormais à CHAQUE barre de main : `renderGauges` peint un
// acteur dans la racine d'une barre (repères `data-cg`), et `updateCharGauges`
// se contente de les rafraîchir toutes. `game` est fourni par tests/setup.js
// (beforeEach global) ; on ne surcharge que ce qui est spécifique à chaque cas.
describe("CharGauges", () => {
    let root;

    /**
     * Construit un personnage pourvu des ressources lues par les jauges.
     *
     * @param {object} [fq] - Surcharge du bloc `system.fq`.
     *
     * @returns {object} Un acteur minimal.
     */
    function makeActor(fq = {}) {
        return {
            img: "avatar.png",
            system: {
                attributes: {hp: {value: 30, max: 60}},
                fq: {
                    action: {value: 1, max: 2},
                    mana: {value: 3, max: 4},
                    zeal: {value: 0, max: 8},
                    ...fq
                }
            }
        };
    }

    beforeEach(() => {
        globalThis.FqCardEngineModule = {
            moduleName: "fq-card-engine",
            updateCharGauges: CharGauges.updateCharGauges,
            handBarList: []
        };
        // setup.js ne définit que game.settings.get/register : on ajoute set.
        game.settings.set = vi.fn().mockResolvedValue(undefined);

        document.body.innerHTML = `
            <div id="fq-char-gauges-toggle"></div>
            <div class="fq-hand-gauges" style="display:none">
                <img data-cg="avatar" />
                <div data-cg="hp-fill"></div><span data-cg="hp-val"></span>
                <div data-cg="action-fill"></div><span data-cg="action-val"></span>
                <div data-cg="mana-fill"></div><span data-cg="mana-val"></span>
                <div data-cg="zeal-fill"></div><span data-cg="zeal-val"></span>
                <span data-cg="critical"></span>
                <span data-cg="evasion"></span>
                <span data-cg-chip="sacrifice"><span data-cg="sacrifice"></span></span>
                <span data-cg-chip="range"><span data-cg="range"></span></span>
                <span data-cg-chip="damage"><span data-cg="damage"></span></span>
                <span data-cg-chip="heal"><span data-cg="heal"></span></span>
            </div>
        `;
        root = document.querySelector(".fq-hand-gauges");
    });

    describe("renderGauges", () => {
        test("affiche les jauges et calcule les pourcentages depuis les stats du personnage", () => {
            // game.settings.get renvoie undefined par défaut → ShowCharGauges ?? true → visible
            renderGauges(root, makeActor());

            expect(root.style.display).toBe("flex");
            expect(root.querySelector("[data-cg='avatar']").src).toContain("avatar.png");

            expect(root.querySelector("[data-cg='hp-fill']").style.width).toBe("50%");
            expect(root.querySelector("[data-cg='hp-val']").textContent).toBe("30/60");
            expect(root.querySelector("[data-cg='action-fill']").style.width).toBe("50%");
            expect(root.querySelector("[data-cg='action-val']").textContent).toBe("1/2");
            expect(root.querySelector("[data-cg='mana-fill']").style.width).toBe("75%");
            expect(root.querySelector("[data-cg='mana-val']").textContent).toBe("3/4");
            expect(root.querySelector("[data-cg='zeal-fill']").style.width).toBe("0%");
            expect(root.querySelector("[data-cg='zeal-val']").textContent).toBe("0/8");
        });

        test("renseigne les pastilles critique / esquive et n'affiche les bonus que s'ils sont > 0", () => {
            renderGauges(root, makeActor({
                attributes: {critical: 5, evasion: 3},
                minions: {sacrificedMinion: 0},
                bonus: {range: 2, damage: "1d6", heal: "0"}
            }));

            // Toujours affichées
            expect(root.querySelector("[data-cg='critical']").textContent).toBe("5");
            expect(root.querySelector("[data-cg='evasion']").textContent).toBe("3");

            // sacrifice = 0 → masqué ; range = 2 → affiché
            expect(root.querySelector("[data-cg-chip='sacrifice']").style.display).toBe("none");
            expect(root.querySelector("[data-cg-chip='range']").style.display).toBe("inline-flex");
            expect(root.querySelector("[data-cg='range']").textContent).toBe("2");

            // damage = "1d6" (non vide, ≠ "0") → affiché ; heal = "0" → masqué
            expect(root.querySelector("[data-cg-chip='damage']").style.display).toBe("inline-flex");
            expect(root.querySelector("[data-cg='damage']").textContent).toBe("1d6");
            expect(root.querySelector("[data-cg-chip='heal']").style.display).toBe("none");
        });

        test("masque les jauges quand le réglage ShowCharGauges est false", () => {
            game.settings.get = vi.fn(() => false);

            renderGauges(root, makeActor());

            expect(root.style.display).toBe("none");
            // Sortie anticipée : les barres ne sont pas renseignées
            expect(root.querySelector("[data-cg='hp-fill']").style.width).toBe("");
        });

        test("ne renseigne pas les barres en l'absence de personnage", () => {
            renderGauges(root, undefined);

            // Une barre sans personnage n'affiche pas des jauges vides
            expect(root.style.display).toBe("none");
            expect(root.querySelector("[data-cg='hp-val']").textContent).toBe("");
        });

        test("ne fait rien (et ne jette pas) sans racine de jauges", () => {
            expect(() => renderGauges(null, makeActor())).not.toThrow();
        });
    });

    describe("gaugesVisible", () => {
        test("vrai par défaut, faux quand le réglage est explicitement désactivé", () => {
            expect(gaugesVisible()).toBe(true);
            game.settings.get = vi.fn(() => false);
            expect(gaugesVisible()).toBe(false);
        });
    });

    describe("updateCharGauges", () => {
        test("rafraîchit les jauges de chaque barre de main et l'opacité de la bascule", () => {
            const bars = [{renderGauges: vi.fn()}, {renderGauges: vi.fn()}];
            FqCardEngineModule.handBarList = bars;

            CharGauges.updateCharGauges();

            expect(document.getElementById("fq-char-gauges-toggle").style.opacity).toBe("1");
            expect(bars[0].renderGauges).toHaveBeenCalled();
            expect(bars[1].renderGauges).toHaveBeenCalled();
        });

        test("ne fait rien (et ne jette pas) sans bascule ni barre", () => {
            document.body.innerHTML = "";
            expect(() => CharGauges.updateCharGauges()).not.toThrow();
        });
    });

    describe("toggleCharGauges", () => {
        test("inverse le réglage ShowCharGauges puis rafraîchit l'affichage", async () => {
            game.settings.get = vi.fn(() => true);
            FqCardEngineModule.updateCharGauges = vi.fn();

            CharGauges.toggleCharGauges();

            expect(game.settings.set).toHaveBeenCalledWith("fq-card-engine", "ShowCharGauges", false);
            await vi.waitFor(() => expect(FqCardEngineModule.updateCharGauges).toHaveBeenCalled());
        });
    });
});
