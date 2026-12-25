import TokenResources from "../domain/interface/token-resources.js";

// Plaques de réserves sous les jetons. Foundry rafraîchit un jeton quand il est
// dessiné, déplacé, survolé ou que sa barre de vie bouge : la plaque se met à
// jour à cette occasion. Les réserves FQ, elles, ne rafraîchissent aucun
// jeton : leurs changements sont suivis sur l'acteur.

Hooks.on("refreshToken", token => TokenResources.refresh(token));

Hooks.on("updateActor", (actor, change) => TokenResources.onActorUpdated(actor, change));

for (const hook of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
    Hooks.on(hook, effect => TokenResources.onEffectChanged(effect));
}
