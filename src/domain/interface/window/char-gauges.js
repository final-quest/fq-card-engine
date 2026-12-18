import DisplayCard from "../card-svg/display-card.js";

/**
 * Indique si les jauges sont affichées (réglage client `ShowCharGauges`, actif
 * par défaut).
 *
 * @returns {boolean} True si les jauges doivent être rendues.
 */
export function gaugesVisible() {
    return game.settings.get(FqCardEngineModule.moduleName, "ShowCharGauges") ?? true;
}

/**
 * Peint les jauges d'un ACTEUR dans le bloc de jauges d'une barre de main : PV,
 * action, mana, zèle, et les pastilles secondaires (critique, esquive,
 * sacrifice, bonus de portée/dégâts/soin). Le portrait, lui, appartient à
 * l'identité de la barre et non à ses ressources : il vit dans l'en-tête, hors de
 * ce bloc, et c'est `HandBoard#updateTitle` qui le peint.
 *
 * Les éléments sont repérés par `data-cg` et non par un id : chaque barre porte
 * son propre jeu de jauges, et des ids fixes se marcheraient dessus dès la
 * seconde barre.
 *
 * Sans acteur, ou jauges masquées par le réglage, le bloc entier est caché —
 * une barre sans personnage n'affiche pas des jauges vides.
 *
 * @param {HTMLElement} [root]  - La racine du bloc de jauges (`.fq-hand-gauges`).
 * @param {object}      [actor] - L'acteur dont montrer les ressources.
 *
 * @returns {boolean} True si les jauges sont affichées — le pied de barre qui
 *   les contient se montre ou s'efface d'après cette réponse.
 */
export function renderGauges(root, actor) {
    if (!root) return false;

    const shown = Boolean(gaugesVisible() && actor);
    root.style.display = shown ? "flex" : "none";
    if (!shown) return false;

    const el = (key) => root.querySelector(`[data-cg="${key}"]`);

    const set = (key, value, max) => {
        const pct = max > 0 ? Math.round((value / max) * 100) : 0;
        const fill = el(`${key}-fill`);
        const val = el(`${key}-val`);
        if (fill) fill.style.width = pct + "%";
        if (val) val.textContent = `${value}/${max}`;
    };

    const hp = actor.system?.attributes?.hp;
    const action = actor.system?.fq?.action;
    const mana = actor.system?.fq?.mana;
    const zeal = actor.system?.fq?.zeal;

    set("hp", hp?.value ?? 0, hp?.max ?? 1);
    set("action", action?.value ?? 0, action?.max ?? 1);
    set("mana", mana?.value ?? 0, mana?.max ?? 1);
    set("zeal", zeal?.value ?? 0, zeal?.max ?? 1);

    // Pastilles secondaires : critique / esquive (toujours) ; sacrifice,
    // bonus de portée, de dégâts et de soin (seulement si supérieurs à 0).
    const attributes = actor.system?.fq?.attributes;
    const bonus = actor.system?.fq?.bonus;

    // Renseigne la valeur d'une pastille, et affiche/masque son conteneur pour les
    // pastilles conditionnelles. `shown === null` ⇒ toujours affichée.
    const setChip = (key, value, shown = null) => {
        const val = el(key);
        if (val) val.textContent = value;
        if (shown !== null) {
            const chip = root.querySelector(`[data-cg-chip="${key}"]`);
            if (chip) chip.style.display = shown ? "inline-flex" : "none";
        }
    };

    setChip("critical", attributes?.critical ?? 0);
    setChip("evasion", attributes?.evasion ?? 0);

    const sacrifice = actor.system?.fq?.minions?.sacrificedMinion ?? 0;
    setChip("sacrifice", sacrifice, sacrifice > 0);

    const range = bonus?.range ?? 0;
    setChip("range", range, range > 0);

    setChip("damage", bonus?.damage, DisplayCard.hasBonusStr(bonus?.damage));
    setChip("heal", bonus?.heal, DisplayCard.hasBonusStr(bonus?.heal));

    return true;
}

/**
 * Jauges de personnage des barres de main et bascule de leur affichage. Extrait
 * de la façade `FqCardEngineModule` ; réassemblé par spread dans
 * `init-engine.js`.
 */
export default {
    /**
     * Rafraîchit les jauges de TOUTES les barres de main : chacune peint celles
     * de son propre acteur.
     *
     * @returns {void}
     */
    updateCharGauges: function () {
        const toggle = document.getElementById("fq-char-gauges-toggle");
        if (toggle) toggle.style.opacity = gaugesVisible() ? "1" : "0.35";
        for (const bar of FqCardEngineModule.handBarList) {
            bar.renderGauges();
        }
    },

    /**
     * Bascule la visibilité des jauges (réglage `ShowCharGauges`) puis rafraîchit
     * leur affichage sur toutes les barres.
     *
     * @returns {void}
     */
    toggleCharGauges: function () {
        const current = game.settings.get(FqCardEngineModule.moduleName, "ShowCharGauges") ?? true;
        game.settings.set(FqCardEngineModule.moduleName, "ShowCharGauges", !current).then(() => {
            FqCardEngineModule.updateCharGauges();
        });
    },
};
