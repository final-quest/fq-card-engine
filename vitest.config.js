import {defineConfig} from "vitest/config";

const SPEC = "*.{test,spec}.{js,mjs,cjs,ts,mts,cts,jsx,tsx}";

export default defineConfig({
    test: {
        globals: true,           // describe/it/expect sans import
        environment: "jsdom",    // simule le DOM pour les sheets
        include: [`tests/**/${SPEC}`],
        exclude: ["**/node_modules/**", "**/.claude/**"],
        setupFiles: ["./tests/setup.js"],
        testTimeout: 20000,
        coverage: {
            provider: "v8", reporter: ["text", "html"], include: ["src/**/*.{js,mjs}"],
            // Plancher de couverture, en pourcentage : une mesure (`--coverage`) qui
            // passe dessous échoue, en CI comme en local. Posé un point sous la
            // couverture du jour où il a été fixé (89 % des instructions, des
            // lignes et des fonctions, 87 % des branches) : il n'exige rien de
            // plus, il empêche de reculer sans le voir. À relever quand la
            // couverture monte.
            thresholds: {statements: 88, branches: 86, functions: 88, lines: 88},
        }
    }
});
