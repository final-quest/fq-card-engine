import TargetDistanceTooltip from "../domain/interface/targeting/target-distance-tooltip.js";

// En combat, survoler un token annonce sa distance au token dont c'est le tour.
// Armée une fois pour toute la session : c'est au survol que l'infobulle regarde
// si un combat est démarré, elle n'a donc à suivre ni son début ni sa fin.
TargetDistanceTooltip.watchCombat();
