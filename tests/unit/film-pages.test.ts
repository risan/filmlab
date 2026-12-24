import { existsSync, readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { SAMPLES, filmPages, sitemap } from "../../src/film-pages/pages";
import { FILM_CARDS, filmPath } from "../../src/films";
import { readLook } from "../../src/look-link";
import { films } from "./simulate";

const pages = filmPages((id) => films.get(id)!, "/styles.css");
const texts = (pattern: RegExp) => pages.map(({ html }) => pattern.exec(html)![1]!);

it("has a page about each film, with a title and a text of its own", () => {
  expect(pages).toHaveLength(FILM_CARDS.length + 1);
  expect(new Set(pages.map(({ path }) => path)).size).toBe(pages.length);

  for (const { path } of pages) {
    expect(path).toMatch(/^\/films\/([a-z0-9]+(-[a-z0-9]+)*\/)?$/);
  }

  for (const list of [texts(/<title>(.+)<\/title>/), texts(/name="description" content="(.+)"/)]) {
    expect(new Set(list).size).toBe(pages.length);
  }

  // Search engines cut off what is longer.
  expect(Math.max(...texts(/<title>(.+)<\/title>/).map((title) => title.length))).toBeLessThan(80);
});

it("has every picture that the pages show, and no other", () => {
  const used = new Set(
    pages.flatMap(({ html }) =>
      [...html.matchAll(/src="(\/pictures\/[^"]+)"/g)].map(([, src]) => src!),
    ),
  );
  expect(used.size).toBe(FILM_CARDS.length * (SAMPLES.length + 1) + SAMPLES.length);
  expect([...used].filter((src) => !existsSync(`public${src}`))).toEqual([]);
  expect(readdirSync("public/pictures")).toHaveLength(used.size);
});

it("compares every film with the phone photos", () => {
  for (const film of FILM_CARDS) {
    const { html } = pages.find(({ path }) => path === filmPath(film))!;
    const pairs = html.split('<div class="pair">').slice(1);
    expect(
      pairs.map((pair) =>
        [...pair.matchAll(/src="\/pictures\/([^"]+)\.webp"/g)].map(([, name]) => name).slice(0, 2),
      ),
      film.id,
    ).toEqual(SAMPLES.map(({ id }) => [`${film.id}-${id}`, `phone-${id}`]));
  }
});

it("shows the real speed of every film", () => {
  const speeds = new Map(
    FILM_CARDS.map((film) => {
      const { html } = pages.find(({ path }) => path === filmPath(film))!;

      return [film.name, Number(/<dt>Speed<\/dt><dd>ISO (\d+)/.exec(html)![1])];
    }),
  );
  const usual = [25, 50, 64, 100, 125, 160, 200, 250, 400, 500, 800, 1000, 1600];
  expect([...speeds].filter(([, speed]) => !usual.includes(speed))).toEqual([]);
  // The names with another number in them.
  expect([...speeds].filter(([name]) => /vision3|double|fp4|hp5|delta/i.test(name))).toEqual(
    expect.arrayContaining([
      [expect.stringContaining("50D"), 50],
      [expect.stringContaining("200T"), 200],
      [expect.stringContaining("250D"), 250],
      [expect.stringContaining("500T"), 500],
      [expect.stringContaining("Double-X"), 250],
      [expect.stringContaining("FP4"), 125],
      [expect.stringContaining("HP5"), 400],
      [expect.stringContaining("Delta"), 1000],
    ]),
  );
});

it("links to pages that exist, and opens the right film in the app", () => {
  const known = new Set(["/", "/film-data-license.txt", ...pages.map(({ path }) => path)]);

  for (const { path, html } of pages) {
    const links = [...html.matchAll(/<a [^>]*href="(\/[^"]*)"/g)].map(([, href]) => href!);
    const looks = links.filter((href) => href.startsWith("/#"));
    expect(
      links.filter((href) => !looks.includes(href) && !known.has(href)),
      path,
    ).toEqual([]);
    const film = FILM_CARDS.find((card) => filmPath(card) === path);
    expect(looks.map((href) => readLook(href.slice(1).replaceAll("&amp;", "&")))).toMatchObject(
      film ? [{ settings: { film: film.id } }] : [],
    );
    expect(html, path).not.toMatch(/undefined|NaN|\[object/);
  }
});

it("lists all pages for search engines", () => {
  const listed = [...sitemap(pages).matchAll(/<loc>https:\/\/filmlab\.risanb\.com(.+)<\/loc>/g)];
  expect(listed.map(([, path]) => path)).toEqual(["/", ...pages.map(({ path }) => path)]);
});
