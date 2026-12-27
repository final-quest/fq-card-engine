/**
 * Dit si l'utilisateur a demandé moins d'animations à son système (réglage
 * d'accessibilité lu par `prefers-reduced-motion`).
 *
 * Les feuilles de style s'y plient d'elles-mêmes, par leurs blocs
 * `@media (prefers-reduced-motion: reduce)`. Cette lecture sert aux mises en
 * scène que le CODE pilote — faces d'un dé qui défilent, total qui monte,
 * secousse à remplacer par un message : ce qu'aucune feuille de style ne peut
 * arrêter.
 *
 * @returns {boolean} Vrai si moins d'animations sont demandées.
 */
export function prefersReducedMotion() {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
}
