import {describe, expect, it} from "vitest";
import StringUtils from "../../src/core/utils/string.utils.js";

/**
 * Empreinte d'un texte (`src/core/utils/string.utils.js`) : de quoi
 * reconnaître un texte déjà vu sans en garder la copie.
 */
describe("StringUtils.fingerprint", () => {
    it("rend huit chiffres hexadécimaux", () => {
        expect(StringUtils.fingerprint("const target = targets[0];")).toMatch(/^[0-9a-f]{8}$/);
    });

    it("rend la même empreinte pour le même texte", () => {
        expect(StringUtils.fingerprint("// code")).toBe(StringUtils.fingerprint("// code"));
    });

    it("distingue deux textes qui ne diffèrent que d'un caractère", () => {
        expect(StringUtils.fingerprint("// code")).not.toBe(StringUtils.fingerprint("// cade"));
    });

    it("tient compte de l'ordre des caractères", () => {
        expect(StringUtils.fingerprint("ab")).not.toBe(StringUtils.fingerprint("ba"));
    });

    it("accepte un texte vide ou absent", () => {
        expect(StringUtils.fingerprint("")).toMatch(/^[0-9a-f]{8}$/);
        expect(StringUtils.fingerprint(undefined)).toBe(StringUtils.fingerprint(""));
    });
});
