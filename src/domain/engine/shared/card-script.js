/**
 * L'exécution des scripts de carte.
 *
 * Une carte peut porter du code : un script d'effet (`executeEval`), des
 * conditions de jeu (`customEvals`) et des valeurs calculées (`xvalue` /
 * `yvalue` préfixés par `SCRIPT:`). Ce code vit dans les DONNÉES — compendiums,
 * cartes déjà copiées dans les mondes — et non dans le moteur : il ne se
 * renomme pas avec lui, et personne ne le relit quand le moteur change.
 *
 * Il s'exécutait par un `eval()` posé au milieu du moteur, et voyait donc tout
 * ce que la fonction d'accueil avait sous la main : ses paramètres, ses
 * variables locales, les imports de son fichier. Rien ne disait lesquels de
 * ces noms une carte avait le droit de lire, et en renommer un pouvait casser
 * une carte sans qu'aucun test ne le voie.
 *
 * Un script s'exécute maintenant ICI, dans une fonction qui n'a en portée que
 * LE CONTRAT — et rien du moteur :
 *
 * - `cardContent` — le choix de carte en cours de jeu, déjà préparé (X et Y
 *   substitués). Un script d'effet peut le MODIFIER : c'est ainsi qu'il règle
 *   un soin ou dresse la liste des cartes à proposer.
 * - `card` — la carte jouée.
 * - `to` — la pile de défausse visée.
 * - les globaux : ceux de Foundry (`game`, `canvas`, `ui`, `foundry`,
 *   `ChatMessage`…) et la façade du moteur, `FqCardEngineModule` — `cst`
 *   (l'acteur joué, ses cibles), `cond` (les prédicats), `rolls` (les jets
 *   annexes), `walls` (les murs d'une zone).
 *
 * Une valeur X/Y se calcule hors d'un jeu précis — elle sert aussi au ciblage,
 * avant que la carte parte : son script ne reçoit ni `cardContent`, ni `card`,
 * ni `to`, qui y valent `undefined`.
 *
 * Ce qui ne change pas pour qui écrit une carte :
 *
 * - le script VAUT sa dernière expression, comme avec `eval()` — vraie pour
 *   une condition remplie, un nombre pour une valeur X/Y ;
 * - il s'exécute en mode strict : une variable se déclare (`const`, `let`) ;
 * - pas d'`await` ni de `return` à son premier niveau.
 *
 * Le contrat est gardé par un test qui passe TOUS les scripts des compendiums
 * au lint (`tests/decks/script-contract.test.js`) : une faute de syntaxe ou un
 * nom hors contrat casse la CI au lieu de rendre une carte muette en jeu.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class CardScript {

    /**
     * Les noms qu'un script d'effet ou de condition voit, en plus des globaux.
     * C'est LE contrat : en retirer un casse des cartes déjà distribuées.
     *
     * @type {ReadonlyArray<string>}
     */
    static SCOPE = Object.freeze(["cardContent", "card", "to"]);

    /**
     * La fonction qui exécute un script : ses paramètres sont les noms du
     * contrat, suivis du script lui-même.
     *
     * Elle est fabriquée par `new Function`, et c'est tout l'intérêt : une
     * telle fonction naît dans la portée GLOBALE, pas dans celle de ce fichier.
     * L'`eval()` qu'elle contient ne voit donc que ses paramètres et les
     * globaux — aucune variable du moteur.
     *
     * Le script n'a pas de nom de paramètre (`arguments[n]`), pour n'en ajouter
     * aucun à ce que la carte peut lire. `"use strict"` garde le mode strict
     * que les scripts ont toujours eu, évalués depuis un module ES.
     *
     * @type {Function}
     */
    static #runner = new Function(
        ...CardScript.SCOPE,
        `"use strict"; return eval(arguments[${CardScript.SCOPE.length}]);`
    );

    /**
     * Exécute un script de carte et rend sa valeur — celle de sa dernière
     * expression.
     *
     * Une exception levée par le script remonte telle quelle : c'est à
     * l'appelant de dire ce qu'elle vaut (condition non remplie, valeur
     * ramenée à 0, effet ignoré).
     *
     * @param {string} source  - Le script.
     * @param {object} [scope] - Ce que le script reçoit (cf. {@link CardScript.SCOPE}).
     * @param {object} [scope.cardContent] - Le choix de carte en cours de jeu.
     * @param {Card}   [scope.card]        - La carte jouée.
     * @param {Cards}  [scope.to]          - La pile de défausse visée.
     *
     * @returns {*} La valeur du script.
     */
    static run(source, scope = {}) {
        // Appelée sans receveur : `this` vaut `undefined` dans le script, et non
        // cette classe — qui serait une porte d'entrée sur le moteur.
        return CardScript.#runner.call(undefined, ...CardScript.SCOPE.map(name => scope[name]), source);
    }
}
