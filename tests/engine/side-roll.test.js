import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import SideRoll from "../../src/domain/engine/roll/side-roll.js";
import RollReport from "../../src/domain/engine/roll/roll-report.js";

/**
 * Jets annexes des scripts de carte (`src/domain/engine/roll/side-roll.js`) :
 * le script demande, le moteur jette, inscrit au rapport et rend le total.
 */

describe("SideRoll", () => {
    let savedRoll;
    let nextTotal;

    beforeEach(() => {
        savedRoll = globalThis.Roll;
        nextTotal = 4;
        // Un d6 qui tombe sur `nextTotal`, avec le détail de dé d'un vrai jet.
        globalThis.Roll = vi.fn(function (formula) {
            this.formula = formula;
            this.total = nextTotal;
            this.dice = [{faces: 6, results: [{result: nextTotal, active: true}]}];
            this.evaluate = async () => this;
        });
    });

    afterEach(() => {
        globalThis.Roll = savedRoll;
    });

    describe("request", () => {
        it("met le jet en file sur le choix joué", () => {
            const cardContent = {};
            const onResult = vi.fn();

            SideRoll.request(cardContent, {title: "T", formula: "1d6"}, onResult);

            expect(cardContent.sideRolls).toEqual([{title: "T", formula: "1d6", onResult}]);
        });

        it("sans formule ni choix : rien n'est demandé", () => {
            const cardContent = {};

            SideRoll.request(cardContent, {title: "T"});
            SideRoll.request(null, {formula: "1d6"});

            expect(cardContent.sideRolls).toBeUndefined();
        });
    });

    describe("settle", () => {
        it("jette le dé, rend le total au rappel et inscrit le jet et son issue au rapport", async () => {
            const cardContent = {};
            const onResult = vi.fn(() => "FQCARDENGINE.RollOutcomeZeal");
            SideRoll.request(cardContent, {title: "FQCARDTITLE.ArcaneMagic", formula: "1d6"}, onResult);
            const report = new RollReport();

            await SideRoll.settle(cardContent, report);

            expect(Roll).toHaveBeenCalledWith("1d6");
            expect(onResult).toHaveBeenCalledWith(4);
            expect(report.extraRolls).toEqual([{
                title: "FQCARDTITLE.ArcaneMagic", formula: "1d6", dice: [{sides: 6, value: 4}],
                total: 4, hit: true, outcome: "FQCARDENGINE.RollOutcomeZeal", side: true
            }]);
        });

        it("un booléen renvoyé devient le verdict réussite / échec", async () => {
            const cardContent = {};
            SideRoll.request(cardContent, {title: "Pile", formula: "1d2"}, roll => roll === 2);
            const report = new RollReport();

            await SideRoll.settle(cardContent, report);

            expect(report.extraRolls[0]).toMatchObject({hit: false, side: true});
            expect(report.extraRolls[0]).not.toHaveProperty("outcome");
        });

        it("retire la file du choix : ses fonctions ne partent pas au MJ", async () => {
            const cardContent = {};
            SideRoll.request(cardContent, {formula: "1d6"}, () => null);

            await SideRoll.settle(cardContent, new RollReport());

            expect(cardContent).not.toHaveProperty("sideRolls");
        });

        it("un rappel qui ne renvoie rien : aucun verdict", async () => {
            const cardContent = {};
            SideRoll.request(cardContent, {title: "T", formula: "1d6"}, () => {
            });
            const report = new RollReport();

            await SideRoll.settle(cardContent, report);

            expect(report.extraRolls[0]).toMatchObject({hit: null, total: 4, side: true});
            expect(report.extraRolls[0]).not.toHaveProperty("outcome");
        });

        it("un rappel qui lève n'avorte rien : l'erreur est consignée, le jet reste inscrit", async () => {
            const error = vi.spyOn(console, "error").mockImplementation(() => {
            });
            const cardContent = {};
            SideRoll.request(cardContent, {title: "A", formula: "1d6"}, () => {
                throw new Error("script cassé");
            });
            SideRoll.request(cardContent, {title: "B", formula: "1d6"}, () => "ok");
            const report = new RollReport();

            await SideRoll.settle(cardContent, report);

            expect(error).toHaveBeenCalled();
            expect(report.extraRolls.map(extra => extra.title)).toEqual(["A", "B"]);
            error.mockRestore();
        });

        it("rien de demandé : aucun jet", async () => {
            await SideRoll.settle({}, new RollReport());
            await SideRoll.settle(null, null);

            expect(Roll).not.toHaveBeenCalled();
        });
    });
});
