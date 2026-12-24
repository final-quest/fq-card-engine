import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";

vi.mock("../../src/hook/integration/socketlib.hook.js", () => ({
    socket: {executeAsGM: vi.fn()}
}));

import DiscardJournal from "../../src/domain/engine/shared/discard-journal.js";
import {socket} from "../../src/hook/integration/socketlib.hook.js";

/**
 * Le journal des défausses d'un combat : ce que le client qui défausse envoie
 * au MJ, et ce que le MJ écrit dans les flags du combat.
 */
describe("DiscardJournal", () => {
    let originalCombat;

    beforeEach(() => {
        vi.clearAllMocks();
        originalCombat = globalThis.game.combat;
        globalThis.game.combat = {round: 2, turn: 1, flags: {}, update: vi.fn()};
    });

    afterEach(() => {
        globalThis.game.combat = originalCombat;
    });

    describe("report", () => {
        it("envoie au MJ l'acteur, le nom des cartes et la cause", async () => {
            await DiscardJournal.report("hero1", [{name: "FQCARDTITLE.a"}, {name: "FQCARDTITLE.b"}],
                DiscardJournal.CAUSE.COST);

            // Le combat du bac à sable n'a pas d'id : la référence transmise est null.
            expect(socket.executeAsGM).toHaveBeenCalledWith("logCardsDiscarded", "hero1",
                ["FQCARDTITLE.a", "FQCARDTITLE.b"], "cost", null);
        });

        // Le MJ écrit le journal, et il n'affiche pas forcément le combat des
        // joueurs : celui qui défausse lui dit dans lequel écrire.
        it("dit au MJ dans quel combat la défausse a lieu", async () => {
            globalThis.game.combat.id = "combat-des-joueurs";

            await DiscardJournal.report("hero1", [{name: "FQCARDTITLE.a"}], DiscardJournal.CAUSE.COST);

            expect(socket.executeAsGM).toHaveBeenCalledWith("logCardsDiscarded", "hero1",
                ["FQCARDTITLE.a"], "cost", "combat-des-joueurs");
        });

        it("n'envoie rien hors combat", async () => {
            globalThis.game.combat = null;

            await DiscardJournal.report("hero1", [{name: "FQCARDTITLE.a"}], DiscardJournal.CAUSE.ACTION);

            expect(socket.executeAsGM).not.toHaveBeenCalled();
        });

        it("n'envoie rien sans carte nommée", async () => {
            await DiscardJournal.report("hero1", [{}, null], DiscardJournal.CAUSE.ACTION);

            expect(socket.executeAsGM).not.toHaveBeenCalled();
        });

        it("ne fait pas échouer la défausse quand le MJ ne répond pas", async () => {
            const error = vi.spyOn(console, "error").mockImplementation(() => {});
            socket.executeAsGM.mockRejectedValueOnce(new Error("aucun MJ"));

            await expect(DiscardJournal.report("hero1", [{name: "FQCARDTITLE.a"}], DiscardJournal.CAUSE.MANUAL))
                .resolves.toBeUndefined();

            expect(error).toHaveBeenCalled();
            error.mockRestore();
        });
    });

    describe("write", () => {
        it("ajoute une entrée datée du round et du tour", () => {
            DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "action");

            expect(game.combat.update).toHaveBeenCalledWith({
                "flags.fq": {
                    discards: [{actorId: "hero1", cards: ["FQCARDTITLE.a"], cause: "action", round: 2, turn: 1}]
                }
            });
        });

        it("écrit UNE entrée pour toutes les cartes d'un même coût", () => {
            DiscardJournal.write("hero1", ["FQCARDTITLE.a", "FQCARDTITLE.b", "FQCARDTITLE.a"], "cost");

            const {discards} = game.combat.update.mock.calls[0][0]["flags.fq"];
            expect(discards).toHaveLength(1);
            expect(discards[0].cards).toEqual(["FQCARDTITLE.a", "FQCARDTITLE.b", "FQCARDTITLE.a"]);
        });

        it("garde les entrées précédentes sans toucher au tableau du document", () => {
            const previous = [{actorId: "hero2", cards: ["FQCARDTITLE.z"], cause: "cost", round: 1, turn: 0}];
            game.combat.flags = {fq: {discards: previous, logs: [{cardName: "FQCARDTITLE.y"}]}};

            DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "manual");

            const {discards} = game.combat.update.mock.calls[0][0]["flags.fq"];
            expect(discards).toHaveLength(2);
            expect(discards).not.toBe(previous);
            expect(previous).toHaveLength(1);
        });

        it("ne touche pas au journal des cartes jouées", () => {
            game.combat.flags = {fq: {logs: [{cardName: "FQCARDTITLE.y"}]}};

            DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "cost");

            expect(game.combat.update.mock.calls[0][0]["flags.fq"]).not.toHaveProperty("logs");
        });

        it("n'écrit rien hors combat ni sans carte", () => {
            DiscardJournal.write("hero1", [], "cost");
            DiscardJournal.write("hero1", [null, ""], "cost");
            expect(game.combat.update).not.toHaveBeenCalled();

            globalThis.game.combat = null;
            expect(() => DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "cost")).not.toThrow();
        });

        // Trois cartes défaussées coup sur coup par le MJ (Maj+clic) : chaque
        // écriture relisait le journal d'avant la précédente et l'effaçait.
        it("des défausses rapprochées s'additionnent, et la promesse attend l'écriture", async () => {
            const combat = {
                round: 2, turn: 1, flags: {},
                update: vi.fn(async data => {
                    await new Promise(resolve => setTimeout(resolve, 5));
                    combat.flags.fq = {...combat.flags.fq, ...data["flags.fq"]};
                })
            };
            globalThis.game.combat = combat;

            const first = DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "manual");
            const second = DiscardJournal.write("hero1", ["FQCARDTITLE.b"], "manual");
            expect(combat.flags.fq).toBeUndefined();
            await Promise.all([first, second]);

            expect(combat.flags.fq.discards.map(entry => entry.cards)).toEqual([["FQCARDTITLE.a"], ["FQCARDTITLE.b"]]);
        });

        it("une écriture refusée est consignée en console et ne lève pas", async () => {
            const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
            game.combat.update.mockRejectedValueOnce(new Error("combat verrouillé"));

            await expect(DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "cost")).resolves.toBeUndefined();

            expect(consoleError).toHaveBeenCalledWith(
                expect.stringContaining("Défausse non consignée"), expect.any(Error));
            consoleError.mockRestore();
        });

        describe("quand le MJ affiche une autre scène", () => {
            let playersCombat;

            beforeEach(() => {
                playersCombat = {id: "combat-des-joueurs", round: 4, turn: 2, flags: {}, update: vi.fn()};
                globalThis.game.combats = {get: id => (id === playersCombat.id ? playersCombat : undefined)};
            });

            afterEach(() => {
                delete globalThis.game.combats;
            });

            it("écrit dans le combat de celui qui défausse, pas dans celui que le MJ affiche", () => {
                DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "cost", "combat-des-joueurs");

                expect(playersCombat.update).toHaveBeenCalledWith({
                    "flags.fq": {
                        discards: [{actorId: "hero1", cards: ["FQCARDTITLE.a"], cause: "cost", round: 4, turn: 2}]
                    }
                });
                expect(game.combat.update).not.toHaveBeenCalled();
            });

            it("écrit même si le MJ n'affiche aucun combat", () => {
                globalThis.game.combat = null;

                DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "cost", "combat-des-joueurs");

                expect(playersCombat.update).toHaveBeenCalled();
            });

            it("n'écrit nulle part pour un combat qui n'existe plus, ni pour un joueur hors combat", () => {
                DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "cost", "combat-supprime");
                DiscardJournal.write("hero1", ["FQCARDTITLE.a"], "cost", null);

                expect(playersCombat.update).not.toHaveBeenCalled();
                expect(game.combat.update).not.toHaveBeenCalled();
            });
        });
    });
});
