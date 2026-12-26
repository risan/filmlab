import { papersFor, usualPaper } from "./engine/film-model";
import { AUTO_PAPER } from "./engine/settings";
import { FILMS, LAB_SCAN } from "./engine/stocks";
import type { FilmInfo } from "./engine/types";

export const FILM_GROUPS = [
  "Popular",
  "Favourites",
  "Colour negative",
  "Slide",
  "Instant",
  "Black and white",
  "Cinema",
  "Digital",
] as const;

export type FilmGroup = (typeof FILM_GROUPS)[number];

export const MAKERS = [
  "Kodak",
  "Fujifilm",
  "Ilford",
  "CineStill",
  "Foma",
  "Lomography",
  "Harman",
  "Agfa",
  "Konica",
  "ARRI",
  "Hasselblad",
] as const;

export type Maker = (typeof MAKERS)[number];

/** What the picker shows about a film. */
export interface FilmCard {
  id: string;
  /** Short name for small spaces. */
  name: string;
  fullName: string;
  maker: Maker;
  about: string;
  group: Exclude<FilmGroup, "Popular" | "Favourites">;
}

const ABOUT: Record<string, string> = {
  kodak_portra_400: "Soft contrast and warm, natural skin. Handles bright light very well.",
  kodak_gold_200: "Golden warmth, the classic holiday film.",
  fujifilm_c200: "Cool greens and clean light, an everyday Fujifilm look.",
  fujifilm_velvia_50: "Slide film with intense colour and deep shadows. Made for landscapes.",
  fujifilm_provia_100f: "Slide film with neutral, accurate colour.",
  kodak_ektar_100: "Vivid colour and the finest grain of any colour negative film.",
  cinestill_800t: "Cinema film for artificial light. Red glow around lamps.",
  fujifilm_xtra_400: "Fujifilm Superia. Punchy, with fresh greens and visible grain.",
  fujifilm_pro_400h: "Pale, airy colour. A wedding favourite, now discontinued.",
  kodak_portra_160: "Portra 400 with finer grain and calmer colour.",
  kodak_portra_800: "Portra for low light, with stronger grain.",
  kodak_portra_800_push1: "Portra 800 developed one stop longer: more contrast and colour.",
  kodak_portra_800_push2: "Portra 800 developed two stops longer: bold and grainy.",
  kodak_portra_400nc: "The calm Portra of 1998 to 2010. NC stands for natural colour.",
  kodak_portra_400vc: "The lively sister of 400NC. VC stands for vivid colour.",
  kodak_ultramax_400: "Bright, saturated and a little grainy.",
  kodak_kodacolor_100: "Everyday daylight film with fine grain and warm colour.",
  fujifilm_superia_200: "The holiday film of the 2000s. Bright, with strong greens.",
  fujifilm_superia_1600: "For dark rooms and concerts. Coarse grain, strong contrast.",
  fujifilm_reala_100: "Known for true colour and very fine grain. Discontinued.",
  fujifilm_pro_160s: "Portrait film with soft contrast and smooth skin.",
  fujifilm_pro_160c: "Pro 160S with more contrast and colour.",
  fujifilm_pro_800z: "Portrait film for low light. Discontinued.",
  cinestill_400d: "Soft, warm daylight film with a red glow around bright light.",
  lomography_color_100: "Simple daylight film with calm colour.",
  fujifilm_reala_ace: "Reala as sold in Japan. Clear colour with more contrast.",
  fujifilm_pro_160ns:
    "The last version of Pro 160S, sold only in Japan. Natural and a little warmer.",
  agfa_portrait_xps_160: "Portrait film of the 1990s from Germany. Gentle and slightly warm.",
  konica_professional_160: "Portrait film from Japan with soft, warm colour. Discontinued.",
  lomography_lomochrome_metropolis: "Washed-out colour, like an old street photo.",
  lomography_lomochrome_turquoise: "Swaps colours: blue skies turn orange, warm things turn blue.",
  harman_phoenix_200: "Experimental film with hard contrast and strange colour.",
  fujifilm_velvia_100f: "The most accurate Velvia, still very colourful.",
  fujifilm_provia_400x: "Fast slide film with fine grain. Discontinued.",
  fujifilm_astia_100f: "The softest Fujifilm slide film, made for portraits.",
  fujifilm_sensia_100: "The affordable slide film for travel. Discontinued.",
  kodak_ektachrome_100: "Clean slide film with cool blue skies.",
  kodak_kodachrome_25: "The slowest Kodachrome, with the finest grain.",
  kodak_kodachrome_200: "Fast Kodachrome for news and sport, with more grain.",
  kodak_kodachrome_64: "The slide film of old magazines. Rich reds, dense shadows.",
  agfa_agfachrome_100: "Slide film from Germany. Earthy, with deep reds and golden light.",
  kodak_aerochrome_1443:
    "Infrared film for photos from planes. Green plants turn red and pink, skies deep blue.",
  fujifilm_velvia_100: "Very strong colour, with deep reds and blue skies.",
  kodak_tri_x_400: "The classic of news and street photography. Gritty, with deep blacks.",
  kodak_tmax_100: "Very fine grain and smooth grays.",
  kodak_tmax_400: "As fast as Tri-X, with finer grain.",
  ilford_hp5_plus: "Flexible and forgiving, with soft grays and visible grain.",
  ilford_fp4_plus: "Fine grain and rich middle tones.",
  ilford_delta_3200: "For very little light. Large, rough grain.",
  ilford_delta_100: "Modern film with fine grain and clear contrast.",
  ilford_xp2_super: "Black and white film that any colour lab can develop. Smooth, light tones.",
  fujifilm_acros_100_ii: "Extremely fine grain and clean, bright tones.",
  foma_fomapan_100: "Made in Czechia. An older look, with clear contrast.",
  foma_fomapan_400: "Made in Czechia. Strong grain and contrast, lighter reds.",
  kodak_doublex: "Cinema film since 1959, used for many black and white films.",
  kodak_vision3_50d: "Cinema film for bright daylight. Very fine grain.",
  kodak_vision3_250d: "Cinema film for daylight.",
  kodak_vision3_200t: "Cinema film for studio light.",
  kodak_vision3_500t: "Cinema film for dim light. What many night scenes are shot on.",
  kodak_verita_200d: "Daylight cinema film with a gentle, older look.",
  fujifilm_eterna_250d: "Fujifilm's cinema film for daylight. Soft and slightly green.",
  fujifilm_eterna_500: "Fujifilm's cinema film for dim light. Low contrast, calm colour.",
  fujifilm_eterna_vivid_500: "Eterna with stronger contrast and colour.",
  fujifilm_instax_mini: "Instant prints: high contrast, soft detail and slightly purple blacks.",
  arri_alexa:
    "The digital camera of many films and series. Soft highlights, calm colour, no grain.",
  hasselblad_x2d: "The large digital camera from Sweden. Clean, natural colour, no grain.",
  fujifilm_xt4_standard: "Like Provia on the Fujifilm X-T4 camera. Balanced, for everything.",
  fujifilm_xt4_vivid: "Like Velvia on the Fujifilm X-T4 camera. Strong colour, deep shadows.",
  fujifilm_xt4_soft: "Like Astia on the Fujifilm X-T4 camera. Fresh colour, gentle on skin.",
  fujifilm_xt4_muted:
    "Like Classic Chrome on the Fujifilm X-T4 camera. Calm colour, clear contrast.",
  fujifilm_xt4_strong_portrait:
    "Like PRO Neg. Hi on the Fujifilm X-T4 camera. Quiet colour, with some contrast.",
  fujifilm_xt4_portrait: "Like PRO Neg. Std on the Fujifilm X-T4 camera. The quietest for people.",
  fujifilm_xt4_cinema: "Like Eterna on the Fujifilm X-T4 camera. Pale colour, light shadows.",
  fujifilm_xt4_snapshot:
    "Like Classic Neg. on the Fujifilm X-T4 camera. Cool shadows, warm lights, strong contrast.",
  fujifilm_xt4_bleach_bypass:
    "Like Eterna Bleach Bypass on the Fujifilm X-T4 camera. Little colour, hard contrast.",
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
  "fujifilm_instax_mini",
  "arri_alexa",
  "hasselblad_x2d",
];
const NAMES: Record<string, string> = {
  cinestill_800t: "CineStill 800T",
  foma_fomapan_100: "Fomapan 100",
  foma_fomapan_400: "Fomapan 400",
  fujifilm_acros_100_ii: "Acros 100 II",
  fujifilm_reala_100: "Reala 100",
  fujifilm_xtra_400: "Superia X-TRA 400",
  ilford_delta_3200: "Delta 3200",
  konica_professional_160: "Professional 160",
  kodak_aerochrome_1443: "Aerochrome",
  kodak_doublex: "Double-X 5222",
  kodak_portra_800_push1: "Portra 800, push 1",
  kodak_portra_800_push2: "Portra 800, push 2",
  kodak_ultramax_400: "UltraMax 400",
};

function groupOf(film: FilmInfo): FilmCard["group"] {
  if (film.type === "digital") {
    return "Digital";
  }

  if (film.mono) {
    return "Black and white";
  }

  if (film.use === "cine") {
    return "Cinema";
  }

  if (film.use === "instant") {
    return "Instant";
  }

  return film.type === "positive" ? "Slide" : "Colour negative";
}

/** How many there are. Digital cameras have a card too. */
export const FILM_COUNT = FILMS.filter((film) => film.type !== "digital").length;

export const FILM_CARDS: FilmCard[] = FILMS.map((film) => {
  const [brand, ...rest] = film.name.split(" ");
  const name = NAMES[film.id] ?? rest.join(" ");

  return {
    id: film.id,
    name,
    fullName: name.startsWith(brand!) ? name : `${brand} ${name}`,
    maker: MAKERS.find((maker) => brand!.startsWith(maker))!,
    about: ABOUT[film.id] ?? "",
    group: groupOf(film),
  };
});

/** The page about a film, for people who search for it. See src/film-pages. */
export const filmPath = (film: FilmCard): string =>
  `/films/${film.fullName.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}/`;

const byId = new Map(FILM_CARDS.map((card) => [card.id, card]));

export function filmCard(id: string): FilmCard {
  return byId.get(id) ?? FILM_CARDS[0]!;
}

export function filmsIn(group: FilmGroup, favourites: string[] = []): FilmCard[] {
  if (group === "Popular" || group === "Favourites") {
    return (group === "Popular" ? POPULAR : favourites).map(filmCard);
  }

  return FILM_CARDS.filter((card) => card.group === group);
}

/** The films of a group, maker by maker. The popular ones and favourites stay together in their own order. */
export function filmsByMaker(
  group: FilmGroup,
  favourites: string[] = [],
): { maker?: Maker; films: FilmCard[] }[] {
  const films = filmsIn(group, favourites);

  if (group === "Popular" || group === "Favourites") {
    return [{ films }];
  }

  return MAKERS.map((maker) => ({
    maker,
    films: films.filter((card) => card.maker === maker),
  })).filter((section) => section.films.length > 0);
}

/** The sizes of film, from small to large. */
export const FORMAT_CHOICES = [
  { value: "super16", name: "Super 16", detail: "12.5 mm wide", group: "Cinema" },
  { value: "half", name: "Half frame", detail: "24 mm wide", group: "35mm film" },
  { value: "35mm", name: "35mm", detail: "36 mm wide, as in most cameras", group: "35mm film" },
  { value: "645", name: "6×4.5", detail: "56 mm wide", group: "Medium format (120)" },
  { value: "67", name: "6×7", detail: "70 mm wide", group: "Medium format (120)" },
  { value: "4x5", name: "4×5", detail: "120 mm wide, the finest detail", group: "Sheet film" },
];

const paperName = (name: string) => name.replace("Kodak Professional ", "Kodak ");

/** What labs do with this film when nobody asks for anything else. */
export function usualOutput(film: FilmInfo): string {
  const usual = usualPaper(film);

  return usual === LAB_SCAN
    ? "Lab scan"
    : paperName(papersFor(film).find(({ id }) => id === usual)!.name);
}

/** The ways to make a picture from this film: scanned, or printed on a paper that fits it. */
export function outputChoices(film: FilmInfo) {
  const papers = papersFor(film).map(({ id, name, light }) => ({
    value: id,
    name: paperName(name),
    // Cinema prints are made for the warm light of a projector.
    group: light === "K75P" ? "Cinema print film" : "Photo paper",
    maker: MAKERS.find((maker) => name.startsWith(maker))!,
  }));
  const scan = { value: LAB_SCAN, name: "Lab scan", detail: "As photo labs do it today" };

  return [
    { value: AUTO_PAPER, name: "Usual for this film", detail: usualOutput(film) },
    { ...scan, group: "Scan" },
    // Neighbours share a heading.
    ...papers.toSorted((a, b) => b.group.localeCompare(a.group)),
  ];
}
