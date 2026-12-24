import {describe, expect, it, vi} from "vitest";
import CombatJournal from "../../src/domain/engine/shared/combat-journal.js";

/**
 * L'écriture des journaux d'un combat : un tableau ne s'allonge qu'en étant
 * réécrit en entier, et deux écritures rapprochées ne doivent pas s'effacer.
 */
describe("CombatJournal", () => {

    /**
     * Un combat dont les écritures n'arrivent qu'après un aller-retour, comme
     * celles de Foundry : ses flags gardent l'ancien état tant que la mise à
     * jour n'est pas revenue du serveur.
     *
     * @param {object} [flags] - Les journaux de départ.
     *
     * @returns {object} Le combat.
     */
    function networkedCombat(flags = {}) {
        const combat = {
            flags: {fq: {...flags}},
            update: vi.fn(async data => {
                await new Promise(resolve => setTimeout(resolve, 5));
                combat.flags.fq = {...combat.flags.fq, ...data["flags.fq"]};
            })
        };
        return combat;
    }

    it("part sur-le-champ quand rien n'est en cours, en gardant les entrées déjà là", async () => {
        const previous = [{card: "avant"}];
        const combat = networkedCombat({logs: previous});

        const write = CombatJournal.append(combat, "logs", {card: "une"});

        expect(combat.update).toHaveBeenCalledWith({"flags.fq": {logs: [{card: "avant"}, {card: "une"}]}});
        // Le tableau du document n'est jamais touché : y pousser viderait le
        // diff de `update()`.
        expect(previous).toHaveLength(1);
        await write;
    });

    it("crée le journal quand le combat n'en a pas encore", async () => {
        const combat = networkedCombat();

        await CombatJournal.append(combat, "logs", {card: "une"});

        expect(combat.flags.fq.logs).toEqual([{card: "une"}]);
    });

    // Le bug corrigé : trois écritures lancées coup sur coup lisaient toutes le
    // journal vide, et la dernière arrivée effaçait les deux autres.
    it("des écritures rapprochées s'additionnent, dans l'ordre où elles ont été demandées", async () => {
        const combat = networkedCombat();

        await Promise.all([
            CombatJournal.append(combat, "logs", {card: "une"}),
            CombatJournal.append(combat, "logs", {card: "deux"}),
            CombatJournal.append(combat, "logs", {card: "trois"})
        ]);

        expect(combat.flags.fq.logs).toEqual([{card: "une"}, {card: "deux"}, {card: "trois"}]);
    });

    it("la suivante ne part qu'une fois la précédente arrivée", async () => {
        const combat = networkedCombat();

        const first = CombatJournal.append(combat, "logs", {card: "une"});
        const second = CombatJournal.append(combat, "logs", {card: "deux"});
        expect(combat.update).toHaveBeenCalledTimes(1);

        await first;
        await second;
        expect(combat.update).toHaveBeenCalledTimes(2);
    });

    it("les deux journaux d'un combat passent par la même file, sans se marcher dessus", async () => {
        const combat = networkedCombat();

        await Promise.all([
            CombatJournal.append(combat, "logs", {card: "jouée"}),
            CombatJournal.append(combat, "discards", {cards: ["défaussée"]})
        ]);

        expect(combat.flags.fq).toEqual({logs: [{card: "jouée"}], discards: [{cards: ["défaussée"]}]});
    });

    it("deux combats ne s'attendent pas l'un l'autre", () => {
        const here = networkedCombat();
        const elsewhere = networkedCombat();

        CombatJournal.append(here, "logs", {card: "ici"});
        CombatJournal.append(elsewhere, "logs", {card: "ailleurs"});

        expect(here.update).toHaveBeenCalledTimes(1);
        expect(elsewhere.update).toHaveBeenCalledTimes(1);
    });

    it("une écriture refusée rejette pour qui l'a demandée, sans condamner la suivante", async () => {
        const combat = networkedCombat();
        const write = combat.update.getMockImplementation();
        combat.update.mockRejectedValueOnce(new Error("refusée")).mockImplementation(write);

        const first = CombatJournal.append(combat, "logs", {card: "une"});
        const second = CombatJournal.append(combat, "logs", {card: "deux"});

        await expect(first).rejects.toThrow("refusée");
        await second;
        expect(combat.flags.fq.logs).toEqual([{card: "deux"}]);
    });

    it("une fois tout arrivé, l'écriture suivante repart sur-le-champ", async () => {
        const combat = networkedCombat();
        await CombatJournal.append(combat, "logs", {card: "une"});
        await new Promise(resolve => setImmediate(resolve));

        CombatJournal.append(combat, "logs", {card: "deux"});

        expect(combat.update).toHaveBeenCalledTimes(2);
    });
});
