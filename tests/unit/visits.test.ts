import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { ORIGIN } from "../../src/errors";
import { countVisits } from "../../src/visits";

afterEach(() => {
  vi.unstubAllGlobals();
});

function added(origin?: string): unknown[] {
  const scripts: unknown[] = [];
  vi.stubGlobal("document", {
    createElement: () => ({ dataset: {} }),
    head: { append: (script: unknown) => scripts.push(script) },
  });
  countVisits(origin);

  return scripts;
}

it("counts no visits outside the live site", () => {
  for (const origin of [undefined, "http://localhost:5173", `${ORIGIN}:8443`]) {
    expect(added(origin)).toEqual([]);
  }
});

it("counts the visits of the live site", () => {
  expect(added(ORIGIN)).toEqual([
    { src: "https://patrol.risanb.com/script.js", dataset: { site: "filmlab.risanb.com" } },
  ]);
});

it("tells PagePatrol which site sends the time on the page", () => {
  // With no-referrer, Firefox and Safari leave the site out of a beacon, and PagePatrol refuses it.
  expect(readFileSync("public/_headers", "utf8")).toMatch(/^ {2}Referrer-Policy: strict-origin$/m);
});
