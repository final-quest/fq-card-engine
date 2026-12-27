import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import {prefersReducedMotion} from "../../src/core/utils/motion.utils.js";

/**
 * Couvre la lecture du réglage « animations réduites » du système, dont se
 * servent les mises en scène que le code pilote.
 */

let previousMatchMedia;

beforeEach(() => {
    previousMatchMedia = window.matchMedia;
});

afterEach(() => {
    window.matchMedia = previousMatchMedia;
});

describe("prefersReducedMotion", () => {
    it("le système demande moins d'animations : vrai", () => {
        window.matchMedia = vi.fn(() => ({matches: true}));

        expect(prefersReducedMotion()).toBe(true);
        expect(window.matchMedia).toHaveBeenCalledExactlyOnceWith("(prefers-reduced-motion: reduce)");
    });

    it("le système ne demande rien : faux", () => {
        window.matchMedia = vi.fn(() => ({matches: false}));

        expect(prefersReducedMotion()).toBe(false);
    });

    it("navigateur sans lecture des préférences : faux, sans erreur", () => {
        window.matchMedia = undefined;

        expect(prefersReducedMotion()).toBe(false);
    });

    it("lecture qui ne rend rien : faux", () => {
        window.matchMedia = vi.fn(() => undefined);

        expect(prefersReducedMotion()).toBe(false);
    });
});
