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
