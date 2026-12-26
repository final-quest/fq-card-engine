import ReachPreview from "../domain/interface/targeting/reach-preview.js";

// L'aperçu de portée de la carte survolée suit la scène : un jeton qui bouge,
// arrive ou part change ce que la carte peut viser.
for (const hook of ["updateToken", "createToken", "deleteToken"]) {
    Hooks.on(hook, () => ReachPreview.refresh());
}

// Une scène redessinée a des calques neufs : l'aperçu y est reposé.
Hooks.on("canvasReady", () => ReachPreview.refresh({redrawn: true}));
