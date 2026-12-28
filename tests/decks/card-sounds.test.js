import {describe, expect, it} from "vitest";
import fs from "fs";
import path from "path";
import {SOURCE_DIR, jsonFiles} from "./pack-source.js";
import {SOUND_PATH} from "../../src/domain/system/fx/soundEffectData.js";

/**
 * La garde des SONS PROPRES aux cartes du corpus `packs/_source`.
 *
 * POURQUOI cette garde existe : un choix de carte peut nommer son propre son
 * (`sound`), que le moteur va chercher dans le dossier des sons du module — il
 * met {@link SOUND_PATH} devant ce que la carte écrit (`Fx.getSoundEffectPath`).
 * L'Incantation de l'élémentaliste écrivait le chemin entier,
 * `modules/fq-card-engine/sounds/specific_spells/incantation.mp3` : le moteur
 * cherchait donc `modules/fq-card-engine/sounds/modules/fq-card-engine/sounds/…`,
 * ne trouvait rien, et la carte se jouait en silence, sans une erreur.
 *
 * La garde vérifie que chaque son de carte s'écrit depuis le dossier des sons
 * et désigne un fichier qui existe. Elle couvre aussi les decks historiques :
 * une archive garde son écriture d'époque, mais le moteur n'a jamais lu un
 * chemin entier — là, ce n'est pas une écriture, c'est le même silence.
 *
 * Le corpus est découvert par parcours des dossiers. `FQ_EXTRA_PACKS` y ajoute
 * d'autres racines (séparées par `path.delimiter`), pour passer la même garde
 * sur un module de contenu qui n'a pas de lanceur de tests — ses cartes puisent
 * dans le même dossier de sons, celui du moteur :
 *
 *     FQ_EXTRA_PACKS=../fq-card-engine-extended/packs/_source npx vitest run tests/decks/card-sounds.test.js
 */

/** Les racines de paquets à garder : celle du dépôt, et celles qu'on y ajoute. */
const PACK_ROOTS = [
    SOURCE_DIR,
    ...(process.env.FQ_EXTRA_PACKS ?? "").split(path.delimiter).filter(Boolean).map(root => path.resolve(root))
];

/** Le dossier des sons du module, dans le dépôt : ce que {@link SOUND_PATH} désigne une fois le module installé. */
const SOUNDS_DIR = path.join(process.cwd(), "sounds");

/**
 * Les sons propres aux cartes de tous les paquets.
 *
 * @returns {{where: string, sound: *}[]} Chaque son renseigné, avec de quoi retrouver sa carte.
 */
function cardSounds() {
    const found = [];
    for (const root of PACK_ROOTS) {
        for (const file of jsonFiles(root)) {
            const deck = JSON.parse(fs.readFileSync(file, "utf8"));
            for (const card of deck.cards ?? []) {
                (card.system?.fq?.choices ?? []).forEach((choice, index) => {
                    if (choice.sound !== undefined && choice.sound !== null && choice.sound !== "") {
                        found.push({where: `${path.relative(root, file)} · ${card.name} · choix ${index}`, sound: choice.sound});
                    }
                });
            }
        }
    }
    return found;
}

describe("Sons propres aux cartes des paquets", () => {
    const sounds = cardSounds();

    it("le corpus contient des cartes qui ont leur propre son", () => {
        expect(sounds.length).toBeGreaterThanOrEqual(9);
    });

    it("le dossier des sons est bien celui que le moteur met devant le son d'une carte", () => {
        expect(SOUND_PATH).toBe("modules/fq-card-engine/sounds/");
        expect(fs.statSync(SOUNDS_DIR).isDirectory()).toBe(true);
    });

    it("un son de carte s'écrit depuis le dossier des sons, jamais en chemin entier", () => {
        const offenders = sounds
            .filter(({sound}) => typeof sound !== "string"
                || sound.startsWith("/")
                || sound.startsWith("modules/")
                || sound.includes("\\")
                || sound.split("/").includes(".."))
            .map(({where, sound}) => `${where} · ${sound}`);

        expect(offenders).toEqual([]);
    });

    it("un son de carte désigne un fichier qui existe dans le dossier des sons", () => {
        const offenders = sounds
            .filter(({sound}) => !fs.existsSync(path.join(SOUNDS_DIR, String(sound)))
                || !fs.statSync(path.join(SOUNDS_DIR, String(sound))).isFile())
            .map(({where, sound}) => `${where} · ${sound}`);

        expect(offenders).toEqual([]);
    });
});
