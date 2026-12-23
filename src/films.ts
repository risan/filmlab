import { FILMS } from "./engine/stocks";
import type { FilmInfo } from "./engine/types";

export const FILM_GROUPS = [
  "Popular",
  "Colour negative",
  "Slide",
  "Black and white",
  "Cinema",
] as const;

export type FilmGroup = (typeof FILM_GROUPS)[number];

/** What the picker shows about a film. */
export interface FilmCard {
  id: string;
  /** Short name for small spaces. */
  name: string;
  fullName: string;
  /** Colour that marks this film in the interface. */
  color: string;
  about: string;
  group: Exclude<FilmGroup, "Popular">;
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
  kodak_portra_400nc: ["#9c7fae", "The calm Portra of 1998 to 2010. NC stands for natural colour."],
  kodak_portra_400vc: ["#a34fb0", "The lively sister of 400NC. VC stands for vivid colour."],
  kodak_ultramax_400: ["#2454b5", "Bright, saturated and a little grainy."],
  kodak_kodacolor_100: ["#e08a00", "Everyday daylight film with fine grain and warm colour."],
  fujifilm_superia_200: ["#3fae6b", "The holiday film of the 2000s. Bright, with strong greens."],
  fujifilm_superia_1600: ["#4a7d1a", "For dark rooms and concerts. Coarse grain, strong contrast."],
  fujifilm_reala_100: ["#3c8f86", "Known for true colour and very fine grain. Discontinued."],
  fujifilm_pro_160s: ["#5fae9f", "Portrait film with soft contrast and smooth skin."],
  fujifilm_pro_160c: ["#1f8a70", "Pro 160S with more contrast and colour."],
  fujifilm_pro_800z: ["#26706c", "Portrait film for low light. Discontinued."],
  cinestill_400d: ["#e0603c", "Soft, warm daylight film with a red glow around bright light."],
  lomography_color_100: ["#d95f8c", "Simple daylight film with calm colour."],
  harman_phoenix_200: ["#e2571e", "Experimental film with hard contrast and strange colour."],
  fujifilm_velvia_100f: ["#8c2f86", "The most accurate Velvia, still very colourful."],
  fujifilm_provia_400x: ["#234f91", "Fast slide film with fine grain. Discontinued."],
  fujifilm_astia_100f: ["#7a9fd0", "The softest Fujifilm slide film, made for portraits."],
  fujifilm_sensia_100: ["#3f86b8", "The affordable slide film for travel. Discontinued."],
  kodak_ektachrome_100: ["#1c86c7", "Clean slide film with cool blue skies."],
  kodak_kodachrome_25: ["#a8740c", "The slowest Kodachrome, with the finest grain."],
  kodak_kodachrome_200: ["#b5651d", "Fast Kodachrome for news and sport, with more grain."],
  kodak_kodachrome_64: ["#c98a12", "The slide film of old magazines. Rich reds, dense shadows."],
  fujifilm_velvia_100: ["#a3216e", "A little calmer than Velvia 50, with strong reds."],
  kodak_tri_x_400: [
    "#3a3a3a",
    "The classic of news and street photography. Gritty, with deep blacks.",
  ],
  kodak_tmax_100: ["#8f8f8f", "Very fine grain and smooth grays."],
  kodak_tmax_400: ["#6a6a6a", "As fast as Tri-X, with finer grain."],
  ilford_hp5_plus: ["#555555", "Flexible and forgiving, with soft grays and visible grain."],
  ilford_fp4_plus: ["#7c7c7c", "Fine grain and rich middle tones."],
  ilford_delta_3200: ["#262626", "For very little light. Large, rough grain."],
  fujifilm_acros_100_ii: ["#9d9d9d", "Extremely fine grain and clean, bright tones."],
  foma_fomapan_100: ["#86807a", "Made in Czechia. An older look, with clear contrast."],
  foma_fomapan_400: ["#5f5a55", "Made in Czechia. Strong grain and contrast, lighter reds."],
  kodak_doublex: ["#454b52", "Cinema film since 1959, used for many black and white films."],
  kodak_vision3_50d: ["#d6a13a", "Cinema film for bright daylight. Very fine grain."],
  kodak_vision3_250d: ["#c4762c", "Cinema film for daylight."],
  kodak_vision3_200t: ["#4f7fa8", "Cinema film for studio light."],
  kodak_vision3_500t: ["#33608c", "Cinema film for dim light. What many night scenes are shot on."],
  kodak_verita_200d: ["#a88a4a", "Daylight cinema film with a gentle, older look."],
  fujifilm_eterna_250d: [
    "#5b9a8b",
    "Fujifilm's cinema film for daylight. Soft and slightly green.",
  ],
  fujifilm_eterna_500: [
    "#3e7c86",
    "Fujifilm's cinema film for dim light. Low contrast, calm colour.",
  ],
  fujifilm_eterna_vivid_500: ["#8a4f9e", "Eterna with stronger contrast and colour."],
};

const POPULAR = [
  "kodak_portra_400",
  "kodak_gold_200",
  "fujifilm_c200",
  "fujifilm_velvia_50",
  "fujifilm_provia_100f",
  "kodak_ektar_100",
  "cinestill_800t",
  "fujifilm_xtra_400",
  "fujifilm_pro_400h",
  "kodak_kodachrome_64",
  "kodak_tri_x_400",
  "ilford_hp5_plus",
];
const NAMES: Record<string, string> = {
  cinestill_800t: "CineStill 800T",
  foma_fomapan_100: "Fomapan 100",
  foma_fomapan_400: "Fomapan 400",
  fujifilm_acros_100_ii: "Acros 100 II",
  fujifilm_reala_100: "Reala 100",
  fujifilm_xtra_400: "Superia X-TRA 400",
  ilford_delta_3200: "Delta 3200",
  kodak_doublex: "Double-X 5222",
  kodak_portra_800_push1: "Portra 800, push 1",
  kodak_portra_800_push2: "Portra 800, push 2",
  kodak_ultramax_400: "UltraMax 400",
};

function groupOf(film: FilmInfo): FilmCard["group"] {
  if (film.mono) {
    return "Black and white";
  }

  if (film.use === "cine") {
    return "Cinema";
  }

  return film.type === "positive" ? "Slide" : "Colour negative";
}

export const FILM_CARDS: FilmCard[] = FILMS.map((film) => {
  const [brand, ...rest] = film.name.split(" ");
  const name = NAMES[film.id] ?? rest.join(" ");
  const [color, about] = DETAILS[film.id] ?? ["#808080", ""];

  return {
    id: film.id,
    name,
    fullName: name.startsWith(brand!) ? name : `${brand} ${name}`,
    color,
    about,
    group: groupOf(film),
  };
});

const byId = new Map(FILM_CARDS.map((card) => [card.id, card]));

export function filmCard(id: string): FilmCard {
  return byId.get(id) ?? FILM_CARDS[0]!;
}

export function filmsIn(group: FilmGroup): FilmCard[] {
  return group === "Popular"
    ? POPULAR.map(filmCard)
    : FILM_CARDS.filter((card) => card.group === group);
}
