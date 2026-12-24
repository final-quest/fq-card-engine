import {describe, expect, it, vi} from "vitest";
import SerialUtils from "../../src/core/utils/serial.utils.js";

/**
 * Écritures en série : celles qui calculent leur valeur d'après un document
 * passent l'une après l'autre, chacune ne lisant qu'une fois la précédente
 * arrivée.
 */
describe("SerialUtils.run", () => {

    /** Un aller-retour au serveur. */
    const roundTrip = () => new Promise(resolve => setTimeout(resolve, 5));

    it("démarre sur-le-champ quand rien n'est en cours pour ce document", () => {
        const work = vi.fn();

        SerialUtils.run({}, work);

        expect(work).toHaveBeenCalledTimes(1);
    });

    it("rend ce que rend le travail", async () => {
        await expect(SerialUtils.run({}, async () => "écrit")).resolves.toBe("écrit");
        await expect(SerialUtils.run({}, () => "synchrone")).resolves.toBe("synchrone");
    });

    // Le bug que la file évite : deux écritures qui se suivent de trop près
    // lisent la même valeur de départ, et la seconde efface la première.
    it("le suivant ne lit qu'une fois le précédent arrivé", async () => {
        const document = {total: 20};
        const hit = amount => SerialUtils.run(document, async () => {
            const before = document.total;
            await roundTrip();
            document.total = before - amount;
        });

        await Promise.all([hit(5), hit(7)]);

        expect(document.total).toBe(8);
    });

    it("les travaux d'un même document passent dans l'ordre où ils ont été demandés", async () => {
        const document = {};
        const order = [];
        const work = name => SerialUtils.run(document, async () => {
            await roundTrip();
            order.push(name);
        });

        await Promise.all([work("un"), work("deux"), work("trois")]);

        expect(order).toEqual(["un", "deux", "trois"]);
    });

    it("deux documents ne s'attendent pas l'un l'autre", () => {
        const here = vi.fn(roundTrip);
        const elsewhere = vi.fn(roundTrip);

        SerialUtils.run({}, here);
        SerialUtils.run({}, elsewhere);

        expect(here).toHaveBeenCalledTimes(1);
        expect(elsewhere).toHaveBeenCalledTimes(1);
    });

    it("un travail qui échoue rejette pour qui l'a demandé, sans condamner le suivant", async () => {
        const document = {};
        const failing = SerialUtils.run(document, async () => {
            await roundTrip();
            throw new Error("refusé");
        });
        const next = SerialUtils.run(document, async () => "écrit");

        await expect(failing).rejects.toThrow("refusé");
        await expect(next).resolves.toBe("écrit");
    });

    it("un travail qui lève avant même d'attendre rejette, lui aussi, sans rien bloquer", async () => {
        const document = {};

        await expect(SerialUtils.run(document, () => {
            throw new Error("garde");
        })).rejects.toThrow("garde");
        await expect(SerialUtils.run(document, () => "suivant")).resolves.toBe("suivant");
    });

    it("une fois tout fini, le travail suivant repart sur-le-champ", async () => {
        const document = {};
        await SerialUtils.run(document, roundTrip);
        await new Promise(resolve => setImmediate(resolve));
        const work = vi.fn();

        SerialUtils.run(document, work);

        expect(work).toHaveBeenCalledTimes(1);
    });
});
