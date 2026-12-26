import { HEIGHT, LEFT, plot, RIGHT, BOTTOM, TOP, WIDTH } from "../chart";
import { filmCharts, type FilmChart } from "../film-charts";
import { DEFAULTS } from "../engine/settings";
import type { FilmData } from "../engine/types";
import {
  FILM_CARDS,
  FILM_COUNT,
  FILM_GROUPS,
  filmPath,
  filmsIn,
  usualOutput,
  type FilmCard,
} from "../films";
import { lookHash } from "../look-link";

/**
 * A page about each film and one with all of them, for people who search for a film. They are plain HTML that
 * build/film-pages.ts writes at build time, so they open at once and work without JavaScript.
 */

const SITE = "https://filmlab.risanb.com";
/** Made by tools/film-pictures.mjs. */
export const SAMPLES = [
  { id: "desert", about: "old wooden cabins in the desert", width: 640, height: 480 },
  { id: "flowers", about: "gerbera flowers in many colours", width: 640, height: 480 },
  { id: "night", about: "a lit glass dome at night", width: 480, height: 640 },
];
const MORE = 6;

const KINDS: Record<FilmCard["group"], { name: string; about: string }> = {
  "Colour negative": {
    name: "Colour negative film",
    about: "Its developed film shows every colour as its opposite, so it is scanned or printed.",
  },
  Slide: {
    name: "Slide film",
    about:
      "The developed film is the picture itself, made to be projected or seen on a light table.",
  },
  Instant: {
    name: "Instant film",
    about: "The print develops by itself in a few minutes, and there is only one of it.",
  },
  "Black and white": {
    name: "Black and white negative film",
    about: "It has one layer that reacts to all colours, and turns them into grays.",
  },
  Cinema: {
    name: "Cinema film",
    about: "It is made for film cameras, and printed on another film for the projector.",
  },
  Digital: {
    name: "Digital camera",
    about: "Not a film. This is how the maker turns the light in the camera into a picture.",
  },
};
/** The speed is part of nearly every name, as its first number with more than one digit. Not of these. */
const SPEEDS: Record<string, string> = {
  ilford_hp5_plus: "ISO 400",
  ilford_fp4_plus: "ISO 125",
  ilford_delta_3200: "ISO 1000, made to be used at 3200",
  fujifilm_reala_ace: "ISO 100",
  ilford_xp2_super: "ISO 400",
  kodak_aerochrome_1443: "ISO 400",
  lomography_lomochrome_metropolis: "ISO 100 to 400",
  lomography_lomochrome_turquoise: "ISO 100 to 400",
  kodak_doublex: "ISO 250 in daylight, 200 in artificial light",
  kodak_portra_800_push1: "ISO 800, developed for 1600",
  kodak_portra_800_push2: "ISO 800, developed for 3200",
  fujifilm_instax_mini: "ISO 800",
  arri_alexa: "ISO 800",
  hasselblad_x2d: "ISO 50 to 25600",
};
const LESS_EXACT = "The data of this film is less exact than that of the others.";
const NOTES: Record<string, string> = {
  cinestill_800t:
    "CineStill publishes no data, so they are built from Kodak Vision3 500T, the film that this one is made from.",
  cinestill_400d: LESS_EXACT,
  lomography_color_100: LESS_EXACT,
  fujifilm_superia_200: LESS_EXACT,
  harman_phoenix_200: LESS_EXACT,
  lomography_lomochrome_metropolis: LESS_EXACT,
  lomography_lomochrome_turquoise: LESS_EXACT,
  fujifilm_instax_mini:
    "Nobody has published how strong its colours are, so that part is an estimate. The curves are from Fujifilm.",
  arri_alexa:
    "The curve and the colours are from ARRI's own papers about the first Alexa, not from ARRI's colour files.",
  hasselblad_x2d:
    "Hasselblad has not published its colours. A photographer, Thomas Hammoudi, measured what Hasselblad's own program Phocus makes of photos from this camera. Strong blue-greens, light blues and some deep blues are less exact here than other colours.",
  kodak_aerochrome_1443:
    "The real film saw infrared light, which plants reflect strongly and a phone does not record. Here it is guessed: what is green counts as a plant, so other green things turn red as well.",
};
const XT4_NOTE =
  "The colours are not from Fujifilm, and Fujifilm did not make or approve this look. JackalCOB, who owns this camera, let it develop thousands of known colours and measured what came out. A phone sees colours a little differently than this camera, so the result is close, not identical.";
const FOR_LAMPS = new Set([
  "cinestill_800t",
  "kodak_vision3_200t",
  "kodak_vision3_500t",
  "fujifilm_eterna_500",
  "fujifilm_eterna_vivid_500",
]);

const tryLink = (film: FilmCard) => `/${lookHash({ ...DEFAULTS, film: film.id })}`;
const picture = (film: FilmCard, name: string) => `/pictures/${film.id}-${name}.webp`;

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };
const escape = (text: string) => text.replaceAll(/[&<>"]/g, (sign) => ESCAPES[sign]!);

export interface Page {
  path: string;
  html: string;
}

function page(
  { path, title, about, image }: { path: string; title: string; about: string; image: string },
  styles: string,
  main: string,
): Page {
  const url = SITE + path;

  return {
    path,
    html: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escape(title)}</title>
    <meta name="description" content="${escape(about)}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Film Lab" />
    <meta property="og:title" content="${escape(title)}" />
    <meta property="og:description" content="${escape(about)}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${SITE}${image}" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" href="/icon.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
    <link rel="stylesheet" href="${styles}" />
    <script type="module" src="/visits.js"></script>
  </head>
  <body>
    <header>
      <a class="home" href="/"><img src="/icon.svg" alt="" width="24" height="24" />Film Lab</a>
      <nav><a href="/films/">All films</a></nav>
    </header>
    <main>
${main}
    </main>
    <footer>
      <p>
        The names of films and their makers belong to their owners. Film Lab is not connected to them. It simulates
        each film from <a href="/film-data-license.txt">open film data</a>, so real film can look different.
      </p>
      <p>
        Made by <a href="https://risanb.com">Risan</a>.
        <a href="https://github.com/risan/filmlab">Source code</a>.
      </p>
    </footer>
  </body>
</html>
`,
  };
}

const card = (film: FilmCard) => `<li>
          <a href="${filmPath(film)}">
            <img src="${picture(film, "small")}" alt="" width="320" height="240" loading="lazy" />
            <span>${escape(film.fullName)}</span>
          </a>
          <p>${escape(film.about)}</p>
        </li>`;

const cards = (films: FilmCard[]) => `<ul class="films">
        ${films.map(card).join("\n        ")}
      </ul>`;

function drawing({ title, about, x, series, xLabel, yLabel, xTicks }: FilmChart): string {
  const { px, py, paths, yTicks } = plot(x, series);
  const rows = yTicks.map(
    (tick) =>
      `<line x1="${LEFT}" x2="${RIGHT}" y1="${py(tick)}" y2="${py(tick)}" /><text x="${LEFT - 5}" y="${py(tick) + 3.5}" text-anchor="end">${tick}</text>`,
  );
  const columns = xTicks.map(
    (tick) =>
      `<text x="${px(tick).toFixed(1)}" y="${BOTTOM + 14}" text-anchor="middle">${tick}</text>`,
  );
  const lines = series.map(({ color }, i) => `<path d="${paths[i]}" style="stroke: ${color}" />`);
  const key = series.map(
    ({ name, color }) => `<span><i style="background: ${color}"></i>${name}</span>`,
  );

  return `<figure>
          <h3>${title}</h3>
          <p>${escape(about)}</p>
          <div class="key">${key.join("")}</div>
          <svg viewBox="0 0 ${WIDTH} ${HEIGHT}" role="img" aria-label="${title}">
            ${rows.join("")}
            ${columns.join("")}
            <text x="${(LEFT + RIGHT) / 2}" y="${HEIGHT - 4}" text-anchor="middle">${xLabel}</text>
            <text x="${LEFT}" y="${TOP - 4}">${yLabel}</text>
            ${lines.join("")}
          </svg>
        </figure>`;
}

function filmPage(film: FilmCard, data: FilmData, styles: string): Page {
  const name = escape(film.fullName);
  const isCamera = data.info.type === "digital";
  const kind = KINDS[film.group];
  const isXt4 = film.id.startsWith("fujifilm_xt4");
  const speed = isXt4
    ? "ISO 160 to 12800"
    : (SPEEDS[film.id] ?? `ISO ${/\d{2,}/.exec(film.name)![0]}`);
  const facts = [
    ["Maker", film.maker],
    ["Kind", kind.name],
    ["Speed", speed],
    ...(data.info.mono || isCamera
      ? []
      : [["Made for", FOR_LAMPS.has(film.id) ? "Artificial light" : "Daylight"]]),
    ...(data.info.type !== "negative" ? [] : [["Shown here as", usualOutput(data.info)]]),
  ];
  const note = isXt4 ? XT4_NOTE : NOTES[film.id];
  const pairs = SAMPLES.map(({ id, about, width, height }, i) => {
    const size = `width="${width}" height="${height}"${i > 0 ? ' loading="lazy"' : ""}`;

    return `<div class="pair">
        <figure>
          <img src="${picture(film, id)}" alt="Photo of ${about}, on ${name}" ${size} />
          <figcaption>${name}</figcaption>
        </figure>
        <figure>
          <img src="/pictures/phone-${id}.webp" alt="The same photo as the phone took it" ${size} />
          <figcaption>Phone photo</figcaption>
        </figure>
      </div>`;
  });
  // There is only one instant film. Slides are the closest to it: what comes out of the camera is the picture.
  const others = filmsIn(film.group === "Instant" ? "Slide" : film.group).filter(
    (other) => other !== film,
  );
  // The same maker first. The order stays the same otherwise.
  const more = [
    ...others.filter(({ maker }) => maker === film.maker),
    ...others.filter(({ maker }) => maker !== film.maker),
  ].slice(0, isCamera ? undefined : MORE);

  return page(
    {
      path: filmPath(film),
      title: `${film.fullName} ${isCamera ? "look" : "film simulation"}, free and online: Film Lab`,
      about: `See what ${film.fullName} does to three phone photos, and try it on your own. ${film.about} Free, in your browser, no upload.`,
      image: picture(film, SAMPLES[0]!.id),
    },
    styles,
    `      <h1>${name}</h1>
      <p class="about">${escape(film.about)}</p>
      <p class="try">
        <a class="button primary" href="${escape(tryLink(film))}">Try it on your photos</a>
        <span>Free, in your browser. No photo is uploaded.</span>
      </p>
      ${pairs.join("\n      ")}
      <section>
        <h2>About this ${isCamera ? "camera" : "film"}</h2>
        <dl>
          ${facts.map(([term, value]) => `<div><dt>${term}</dt><dd>${escape(value!)}</dd></div>`).join("\n          ")}
        </dl>
        <p>${kind.about}</p>
      </section>
      <section>
        <h2>${isCamera ? "Camera" : "Film"} data</h2>
        <p>Film Lab calculates its colours from ${data.info.table ? "a table, and this is its curve for grays" : "these curves"}.${note ? ` ${note}` : ""}</p>
        <div class="charts">
        ${filmCharts(data, { ...DEFAULTS, film: film.id })
          .map(drawing)
          .join("\n        ")}
        </div>
      </section>
      <section>
        <h2>${isCamera ? "More camera looks" : film.group === "Instant" ? "Slide films" : `More ${film.group.toLowerCase()} films`}</h2>
        ${cards(more)}
        <p><a href="/films/">See all films</a></p>
      </section>`,
  );
}

function overview(styles: string): Page {
  const groups = FILM_GROUPS.filter((group) => group !== "Popular" && group !== "Favourites");

  return page(
    {
      path: "/films/",
      title: `${FILM_COUNT} film simulations to try on your photos: Film Lab`,
      about: `The same photo on ${FILM_COUNT} films, from Kodak Portra 400 and Fujifilm Velvia 50 to Ilford HP5 Plus and CineStill 800T. Try each one on your own photos, free in your browser.`,
      image: "/share.jpg",
    },
    styles,
    `      <h1>${FILM_COUNT} films, one photo</h1>
      <p class="about">Compare the films, and open one to see more pictures, its data, and to try it on your own photos.</p>
      ${groups
        .map(
          (group) => `<section>
        <h2>${group}</h2>
        ${cards(filmsIn(group))}
      </section>`,
        )
        .join("\n      ")}`,
  );
}

export const filmPages = (read: (id: string) => FilmData, styles: string): Page[] => [
  overview(styles),
  ...FILM_CARDS.map((film) => filmPage(film, read(film.id), styles)),
];

export const sitemap = (pages: Page[]): string => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${["/", ...pages.map(({ path }) => path)].map((path) => `  <url><loc>${SITE}${path}</loc></url>`).join("\n")}
</urlset>
`;
