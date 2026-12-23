import { FILMS } from "./engine/stocks";

/** What the picker shows about a film. */
export interface FilmCard {
  id: string;
  /** Short name for small spaces. */
  name: string;
  fullName: string;
  /** Colour that marks this film in the interface. */
  color: string;
  about: string;
  popular: boolean;
}

const DETAILS: Record<string, [color: string, about: string]> = {
  kodak_portra_400: [
    "#8a5aa8",
    "Soft contrast and warm, natural skin. Handles bright light very well.",
  ],
  kodak_gold_200: ["#f0b400", "Golden warmth, the classic holiday film."],
  fujifilm_c200: ["#2f9e4f", "Cool greens and clean light, an everyday Fujifilm look."],
  fujifilm_velvia_50: [
    "#c2297a",
    "Slide film with intense colour and deep shadows. Made for landscapes.",
  ],
  fujifilm_provia_100f: ["#2b6fc4", "Slide film with neutral, accurate colour."],
  kodak_ektar_100: ["#d9482b", "Vivid colour and the finest grain of any colour negative film."],
  cinestill_800t: ["#d0263c", "Cinema film for artificial light. Red glow around lamps."],
  fujifilm_xtra_400: ["#6aa81f", "Fujifilm Superia. Punchy, with fresh greens and visible grain."],
  fujifilm_pro_400h: ["#2a9a94", "Pale, airy colour. A wedding favourite, now discontinued."],
  kodak_portra_160: ["#b07cc6", "Portra 400 with finer grain and calmer colour."],
  kodak_portra_800: ["#6b3f8f", "Portra for low light, with stronger grain."],
  kodak_portra_800_push1: [
    "#5a3180",
    "Portra 800 developed one stop longer: more contrast and colour.",
  ],
  kodak_portra_800_push2: ["#482270", "Portra 800 developed two stops longer: bold and grainy."],
  kodak_ultramax_400: ["#2454b5", "Bright, saturated and a little grainy."],
  kodak_ektachrome_100: ["#1c86c7", "Clean slide film with cool blue skies."],
  kodak_kodachrome_64: ["#c98a12", "The slide film of old magazines. Rich reds, dense shadows."],
  fujifilm_velvia_100: ["#a3216e", "A little calmer than Velvia 50, with strong reds."],
  kodak_vision3_50d: ["#d6a13a", "Cinema film for bright daylight. Very fine grain."],
  kodak_vision3_250d: ["#c4762c", "Cinema film for daylight."],
  kodak_vision3_200t: ["#4f7fa8", "Cinema film for studio light."],
  kodak_vision3_500t: ["#33608c", "Cinema film for dim light. What many night scenes are shot on."],
  kodak_verita_200d: ["#a88a4a", "Daylight cinema film with a gentle, older look."],
};

const POPULAR = 9;
const NAMES: Record<string, string> = {
  cinestill_800t: "CineStill 800T",
  fujifilm_xtra_400: "Superia X-TRA 400",
  kodak_portra_800_push1: "Portra 800, push 1",
  kodak_portra_800_push2: "Portra 800, push 2",
  kodak_ultramax_400: "UltraMax 400",
};

export const FILM_CARDS: FilmCard[] = FILMS.map((film, index) => {
  const [brand, ...rest] = film.name.split(" ");
  const name = NAMES[film.id] ?? rest.join(" ");
  const [color, about] = DETAILS[film.id] ?? ["#808080", ""];

  return {
    id: film.id,
    name,
    fullName: name.startsWith(brand!) ? name : `${brand} ${name}`,
    color,
    about,
    popular: index < POPULAR,
  };
});

const byId = new Map(FILM_CARDS.map((card) => [card.id, card]));

export function filmCard(id: string): FilmCard {
  return byId.get(id) ?? FILM_CARDS[0]!;
}
