import {afterEach, describe, expect, it} from "vitest";
import CardScript from "../../src/domain/engine/shared/card-script.js";

/**
 * L'exécution des scripts de carte : un script ne voit que son contrat —
 * `cardContent`, `card`, `to` et les globaux — et rien du moteur.
 */
describe("CardScript.run", () => {

    afterEach(() => {
        delete globalThis.__scriptProbe;
    });

    describe("la valeur du script", () => {
        it("est celle de son expression", () => {
            expect(CardScript.run("2 + 2")).toBe(4);
        });

        // Comme avec `eval()` : c'est ce qui laisse une condition tenir en
        // plusieurs instructions sans `return`.
        it("est celle de sa DERNIÈRE expression quand il en enchaîne plusieurs", () => {
            expect(CardScript.run("const base = 3; const bonus = 4; base + bonus;")).toBe(7);
        });

        it("est undefined quand il ne finit pas par une expression", () => {
            expect(CardScript.run("const seule = 1;")).toBeUndefined();
        });
    });

    describe("ce que le script voit : le contrat", () => {
        it("le contrat tient en trois noms", () => {
            expect(CardScript.SCOPE).toEqual(["cardContent", "card", "to"]);
            expect(Object.isFrozen(CardScript.SCOPE)).toBe(true);
        });

        it("cardContent, card et to", () => {
            const scope = {cardContent: {mana: "3"}, card: {id: "c1"}, to: {id: "pile1"}};

            expect(CardScript.run("[cardContent.mana, card.id, to.id].join()", scope)).toBe("3,c1,pile1");
        });

        it("il peut MODIFIER cardContent : c'est ainsi qu'un script d'effet règle la carte", () => {
            const cardContent = {heal: "0"};

            CardScript.run("cardContent.heal = String(2 * 4);", {cardContent});

            expect(cardContent.heal).toBe("8");
        });

        it("les globaux : game et la façade du moteur", () => {
            const saved = globalThis.FqCardEngineModule;
            globalThis.FqCardEngineModule = {cst: {myId: "hero1"}};

            expect(CardScript.run("!!game.user && FqCardEngineModule.cst.myId")).toBe("hero1");

            globalThis.FqCardEngineModule = saved;
        });

        it("sans jeu en cours, les noms du contrat valent undefined au lieu de manquer", () => {
            expect(CardScript.run("[typeof cardContent, typeof card, typeof to].join()"))
                .toBe("undefined,undefined,undefined");
        });

        it("ce qu'on lui passe hors contrat n'arrive pas jusqu'à lui", () => {
            expect(CardScript.run("typeof report", {report: {}})).toBe("undefined");
        });
    });

    describe("ce que le script ne voit pas : le moteur", () => {
        // Le script s'exécutait par un `eval()` au milieu du moteur : les
        // variables de la fonction d'accueil étaient à sa portée.
        it("aucune variable de la fonction qui l'appelle", () => {
            // eslint-disable-next-line no-unused-vars -- l'appât : une variable locale que le script ne doit pas voir.
            const resultArray = ["interne"];

            expect(CardScript.run("typeof resultArray")).toBe("undefined");
        });

        it("lire un nom hors contrat lève une ReferenceError, que l'appelant juge", () => {
            expect(() => CardScript.run("Constants.actorCurrent")).toThrow(ReferenceError);
        });

        it("ni la classe du moteur par `this`", () => {
            expect(CardScript.run("this")).toBeUndefined();
        });
    });

    describe("mode strict, comme toujours", () => {
        it("une variable non déclarée ne devient pas un global : elle lève", () => {
            expect(() => CardScript.run("oubliee = 1;")).toThrow(ReferenceError);
            expect("oubliee" in globalThis).toBe(false);
        });

        it("ce qu'un script déclare ne survit pas pour le suivant", () => {
            CardScript.run("const aid = 1; var book = 2;");

            expect(CardScript.run("[typeof aid, typeof book].join()")).toBe("undefined,undefined");
        });
    });

    describe("erreurs", () => {
        it("une faute de syntaxe remonte à l'appelant", () => {
            expect(() => CardScript.run("nExistePas(")).toThrow(SyntaxError);
        });

        it("une exception du script remonte telle quelle", () => {
            expect(() => CardScript.run("throw new Error(\"cible absente\")")).toThrow("cible absente");
        });
    });

    // Un script d'effet diffère parfois un geste (un message, une mise à jour)
    // qui relit la carte plus tard.
    it("ce que le script diffère garde le contrat en portée", async () => {
        CardScript.run("setTimeout(() => { globalThis.__scriptProbe = cardContent.name; }, 0);",
            {cardContent: {name: "FQCARDTITLE.Later"}});

        await new Promise(resolve => setTimeout(resolve, 5));

        expect(globalThis.__scriptProbe).toBe("FQCARDTITLE.Later");
    });
});
