import HandLayout from "../domain/interface/window/hand-layout.js";

// Disposition « main principale » : les barres sont désignées et rangées à
// chaque tri (cf. `sortHandBars`). Restent ici les seuls moments où la place
// change sans qu'aucune barre ne bouge : l'interface qui s'installe, la liste
// des joueurs de Foundry qui se redessine, la fenêtre qui change de taille.

Hooks.once("ready", () => {
    HandLayout.apply();
    window.addEventListener("resize", () => HandLayout.measure());
});

// Un joueur arrive ou part : la liste change de hauteur, et les miniatures
// rangées au-dessus d'elle doivent la suivre.
Hooks.on("renderPlayers", () => HandLayout.measure());
