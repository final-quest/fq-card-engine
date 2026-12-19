import {describe, expect, test} from "vitest";
import ActivityMemo from "../../src/domain/engine/shared/activity-memo.js";

describe("ActivityMemo", () => {

    test("retrouve l'entrée depuis une AUTRE instance de la même activité", () => {
        // Le cas réel : `preUseActivity` reçoit l'activité d'un clone de l'objet,
        // le jet de dés repart de l'activité embarquée. Seul l'UUID les relie.
        const memo = new ActivityMemo();
        const uuid = "Actor.a.Item.i.Activity.x";

        memo.remember({uuid}, "contexte");

        expect(memo.consume({uuid})).toBe("contexte");
    });

    test("ne rend l'entrée qu'une fois", () => {
        const memo = new ActivityMemo();
        const activity = {uuid: "Actor.a.Item.i.Activity.x"};

        memo.remember(activity, "contexte");

        expect(memo.consume(activity)).toBe("contexte");
        expect(memo.has(activity)).toBe(false);
        expect(memo.consume(activity)).toBeNull();
    });

    test("ne confond pas deux activités, ni ne rend rien sans activité", () => {
        const memo = new ActivityMemo();
        memo.remember({uuid: "Actor.a.Item.i.Activity.x"}, "x");

        expect(memo.consume({uuid: "Actor.a.Item.i.Activity.y"})).toBeNull();
        // Deux jetons NON LIÉS d'un même acteur portent le même identifiant relatif
        // mais des UUID distincts : ils ne doivent pas partager leur entrée.
        expect(memo.consume({uuid: "Scene.s.Token.t.Actor.a.Item.i.Activity.x"})).toBeNull();
        expect(memo.consume(null)).toBeNull();
        expect(memo.has(undefined)).toBe(false);
        expect(() => memo.remember(null, "x")).not.toThrow();
    });

    test("une activité sans UUID retombe sur son identité d'objet", () => {
        const memo = new ActivityMemo();
        const activity = {type: "attack"};

        memo.remember(activity, "contexte");

        expect(memo.consume({type: "attack"})).toBeNull();
        expect(memo.consume(activity)).toBe("contexte");
    });

    test("un nouvel usage remplace l'entrée du précédent", () => {
        const memo = new ActivityMemo();
        const uuid = "Actor.a.Item.i.Activity.x";

        memo.remember({uuid}, "premier");
        memo.remember({uuid}, "second");

        expect(memo.consume({uuid})).toBe("second");
        expect(memo.has({uuid})).toBe(false);
    });
});
