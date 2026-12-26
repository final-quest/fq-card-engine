import CostPreview from "../domain/interface/window/cost-preview.js";
import ResourceHandler from "../domain/engine/shared/resource-handler.js";

// Aperçu de coût : la main dit elle-même quelle carte est survolée (cf.
// `HandBoard.previewCard`). Reste ici ce que le moteur annonce sans connaître
// l'interface : un jeu refusé faute de réserve fait trembler cette réserve.
Hooks.on(ResourceHandler.COST_REFUSED_HOOK, (actor, field) => CostPreview.refuse(actor, field));
