import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { build, preview } from "vite";
import { fixture } from "./app-page";

const HARNESS = "http://[::1]:5198/tests/e2e/harness.html";

test("the package for npm works in another project, and gives the same picture", async ({
  page,
}) => {
  // Packs exactly what would be published, and installs it by hand, so nothing is downloaded.
  const project = mkdtempSync(join(tmpdir(), "filmlab-package-"));
  const installed = join(project, "node_modules/@risan/filmlab");
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  run("npm", "run", "build:engine");
  const [packed] = JSON.parse(
    run(
      "npm",
      "pack",
      "./packages/engine",
      "--ignore-scripts",
      "--json",
      "--pack-destination",
      project,
    ),
  ) as [{ filename: string; files: { path: string }[] }];
  mkdirSync(installed, { recursive: true });
  run("tar", "-xzf", join(project, packed.filename), "-C", installed, "--strip-components=1");
  const paths = packed.files.map(({ path }) => path);
  expect(paths).toEqual(
    expect.arrayContaining(["README.md", "dist/index.js", "dist/licenses.txt"]),
  );

  mkdirSync(join(project, "public"));
  cpSync(fixture("rotated.jpg"), join(project, "public/rotated.jpg"));
  cpSync(fixture("photo.dng"), join(project, "public/photo.dng"));
  writeFileSync(join(project, "index.html"), '<script type="module" src="/main.js"></script>');
  writeFileSync(
    join(project, "main.js"),
    'import * as filmlab from "@risan/filmlab"; window.filmlab = filmlab;',
  );
  await build({ root: project, logLevel: "error", worker: { format: "es" } });
  const server = await preview({
    root: project,
    logLevel: "error",
    preview: { port: 4199, strictPort: true, host: "::1" },
  });

  try {
    await page.goto("http://[::1]:4199/");
    await page.waitForFunction(() => "filmlab" in window);
    const result = await page.evaluate(async () => {
      const { develop, FILMS } = (
        window as never as { filmlab: typeof import("../../packages/engine/index") }
      ).filmlab;
      const load = async (name: string) =>
        new File([await (await fetch(`/${name}`)).blob()], name, {
          type: name.endsWith("jpg") ? "image/jpeg" : "",
        });
      const bytes = async (blob: Blob) => [...new Uint8Array(await blob.arrayBuffer())];
      const photo = await load("rotated.jpg");
      const dng = await load("photo.dng");
      // At the same time, to show that they wait for each other.
      const [film, raw, unknown] = await Promise.all([
        develop(photo, { film: "fujifilm_velvia_50" }, { format: "png" }),
        develop(dng, {}, { longSide: 64 }),
        develop(photo, { film: "no such film" }).catch((error: Error) => error.message),
      ]);

      return { films: FILMS.length, film: await bytes(film), raw: raw.type, unknown };
    });
    expect(result).toMatchObject({
      films: 53,
      raw: "image/jpeg",
      unknown: "Unknown film: no such film",
    });

    await page.goto(HARNESS);
    await page.waitForFunction(() => "harness" in window);
    const same = await page.evaluate(async () => {
      const file = await window.harness.load("/tests/fixtures/rotated.jpg");
      const blob = await window.harness.render(file, { film: "fujifilm_velvia_50" });

      return [...new Uint8Array(await blob.arrayBuffer())];
    });
    const hash = (bytes: number[]) =>
      createHash("sha256").update(Uint8Array.from(bytes)).digest("hex");
    expect(hash(result.film)).toBe(hash(same));
  } finally {
    await server.close();
    rmSync(project, { recursive: true });
  }
});
