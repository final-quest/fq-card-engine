import PaidMovement, {EVALUATE_HOOK} from "../domain/engine/paid-movement.js";

// Déplacement payant : fq-restrain-movement soumet chaque décision à ce hook
// avant de l'appliquer, sur le client qui déplace le jeton. Sans ce module, le
// hook n'est jamais appelé et rien n'est facturé.
Hooks.on(EVALUATE_HOOK, (decision, changes, options) => PaidMovement.onEvaluate(decision, changes, options));

// Le prélèvement attend que le déplacement soit écrit.
Hooks.on("updateToken", (token, _changed, options, userId) => PaidMovement.onUpdateToken(token, options, userId));
