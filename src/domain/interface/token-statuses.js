import StatusEffects from "../system/effects/status-effects.js";

/** L'icône posée quand celle d'un statut est introuvable. */
const FALLBACK_ICON = "icons/svg/hazard.svg";

/**
 * États FQ comptés sous un jeton : brûlure, gel, malédiction, hantise… Une
 * pastille par statut présent, avec le nombre de ses effets — beaucoup de
 * cartes les comptent, et Foundry ne montre qu'une icône par effet. Ces
 * statuts ne montrent donc plus leur icône sur le jeton (cf. le registre
 * `StatusEffects`) : la pastille la remplace.
 *
 * Ce module dit QUOI compter et fournit l'icône ; la plaque sous le jeton
 * (`TokenResources`) dessine les pastilles, sous celles des réserves. Tout le
 * monde les voit, sous tous les jetons, comme les icônes d'effets de Foundry.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class TokenStatuses {

    /**
     * Les pastilles d'états d'un acteur : une par statut FQ dont il porte au
     * moins un effet, dans l'ordre du registre — une pastille ne change pas de
     * place quand une autre paraît. Les effets se comptent par leur NOM, comme
     * dans les conditions des cartes (`CardCondition`) : ce que la pastille
     * affiche est ce qu'une carte compterait.
     *
     * @param {object} [actor] - L'acteur lu.
     *
     * @returns {{key: string, status: string, img: string, value: number}[]} Ses pastilles d'états.
     */
    static pills(actor) {
        const counts = new Map();
        for (const effect of actor?.effects ?? []) {
            if (StatusEffects.isCounted(effect?.name)) {
                counts.set(effect.name, (counts.get(effect.name) ?? 0) + 1);
            }
        }
        if (counts.size === 0) {
            return [];
        }
        return StatusEffects.counted()
            .filter(status => counts.has(status.name))
            .map(status => ({key: `status.${status.key}`, status: status.key, img: status.img, value: counts.get(status.name)}));
    }

    /**
     * L'icône d'un statut, à la taille voulue : un carré qui garde sa place
     * dans la pastille, où l'image vient se poser dès que Foundry l'a chargée —
     * aussitôt si elle l'est déjà. Une image introuvable laisse le carré vide :
     * la pastille garde son nombre.
     *
     * L'image est demandée à Foundry à chaque dessin plutôt que gardée ici : son
     * chargeur tient son propre cache, qu'il vide quand la scène change.
     *
     * @param {string} src  - Le chemin de l'image.
     * @param {number} size - Le côté du carré (px de scène).
     *
     * @returns {PIXI.Container} L'icône.
     */
    static icon(src, size) {
        const holder = new PIXI.Container();
        const loader = foundry.canvas ?? {};
        const ready = loader.getTexture?.(src);
        const sprite = new PIXI.Sprite(ready?.valid ? ready : PIXI.Texture.EMPTY);
        sprite.width = size;
        sprite.height = size;
        holder.addChild(sprite);
        if (!ready?.valid) {
            Promise.resolve()
                .then(() => loader.loadTexture?.(src, {fallback: FALLBACK_ICON}))
                .then(texture => {
                    if (texture?.valid && !sprite.destroyed) {
                        sprite.texture = texture;
                        sprite.width = size;
                        sprite.height = size;
                    }
                })
                // Purement cosmétique : sans image, la pastille garde son nombre.
                .catch(() => {});
        }
        return holder;
    }
}
