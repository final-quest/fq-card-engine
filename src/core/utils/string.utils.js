/**
 * Helpers génériques sur les chaînes, sans logique métier FQ.
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class StringUtils {

    /**
     * L'empreinte d'un texte : huit chiffres hexadécimaux, les mêmes pour le
     * même texte d'un client et d'une session à l'autre (FNV-1a sur 32 bits).
     *
     * Elle sert à reconnaître un texte qu'on a déjà vu sans en garder la copie.
     * Elle n'a rien de cryptographique : deux textes différents peuvent, très
     * rarement, porter la même.
     *
     * @param {string} text - Le texte.
     *
     * @returns {string} Son empreinte.
     */
    static fingerprint(text) {
        let hash = 0x811c9dc5;
        for (const char of String(text ?? "")) {
            hash ^= char.codePointAt(0);
            hash = Math.imul(hash, 0x01000193);
        }
        return (hash >>> 0).toString(16).padStart(8, "0");
    }
}
