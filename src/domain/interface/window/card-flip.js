/**
 * Structure de retournement 3D d'une carte déjà rendue : la face avant existante
 * et une face de dos sont placées dans un enveloppeur qui, seul, pivote.
 *
 * Pourquoi un enveloppeur plutôt que la carte elle-même ? Les animations posent
 * un `filter` sur la carte (halo, embrasement), et un `filter` force l'aplatis-
 * sement de l'espace 3D de ses enfants : les deux faces seraient alors projetées
 * dans le même plan, et un demi-tour montrerait la face avant EN MIROIR au lieu
 * du dos. L'enveloppeur, lui, ne porte aucun filtre.
 *
 * Les deux fonctions sont symétriques : {@link wrapCardFaces} monte la structure,
 * {@link unwrapCardFaces} la défait et rend à la carte son balisage d'origine.
 */

/**
 * Place la face avant d'une carte rendue et une face de dos dans un enveloppeur
 * pivotant. Sans effet si la carte est déjà enveloppée.
 *
 * @param {Element} element            - L'élément de carte (`.fq-card`).
 * @param {object}  options            - Les classes à poser et l'image de dos.
 * @param {string}  options.flipClass  - La classe de l'enveloppeur pivotant.
 * @param {string}  options.backClass  - La classe de la face de dos.
 * @param {string}  [options.backImg]  - L'image de dos ; à défaut, la face reste unie.
 *
 * @returns {Element|null} L'enveloppeur monté, ou null si rien n'a été fait.
 */
export function wrapCardFaces(element, {flipClass, backClass, backImg} = {}) {
    if (!element?.querySelector || element.querySelector("." + flipClass)) {
        return null;
    }
    const doc = element.ownerDocument;
    const flip = doc.createElement("div");
    flip.className = flipClass;
    const inner = element.querySelector(".fq-card-inner");
    if (inner) {
        element.insertBefore(flip, inner);
        flip.appendChild(inner);
    } else {
        element.appendChild(flip);
    }
    const back = doc.createElement("div");
    back.className = backClass;
    if (backImg) {
        back.style.backgroundImage = `url('${backImg}')`;
    }
    flip.appendChild(back);
    return flip;
}

/**
 * Défait la structure montée par {@link wrapCardFaces} : la face avant retrouve
 * sa place sous la carte, l'enveloppeur et la face de dos disparaissent.
 *
 * @param {Element} element           - L'élément de carte (`.fq-card`).
 * @param {object}  options           - La classe de l'enveloppeur à retirer.
 * @param {string}  options.flipClass - La classe de l'enveloppeur pivotant.
 *
 * @returns {void}
 */
export function unwrapCardFaces(element, {flipClass} = {}) {
    const flip = element?.querySelector?.("." + flipClass);
    if (!flip) {
        return;
    }
    const inner = flip.querySelector(".fq-card-inner");
    if (inner) {
        element.insertBefore(inner, flip);
    }
    flip.remove();
}
