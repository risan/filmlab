import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { build, preview, type PreviewServer } from "vite";
import { fixture } from "./app-page";

const HARNESS = "http://[::1]:5198/tests/e2e/harness.html";

test("the package for npm works in another project, and gives the same picture", async ({
  page,
}) => {
  const project = mkdtempSync(join(tmpdir(), "filmlab-package-"));
  const installed = join(project, "node_modules/@risan/filmlab");
  const run = (command: string, ...args: string[]) =>
    execFileSync(command, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
  let server: PreviewServer | undefined;

  try {
    // Builds and packs exactly what would be published, and installs it by hand, so nothing is downloaded.
    run("npm", "pack", "./packages/engine", "--silent", "--pack-destination", project);
    const [file] = readdirSync(project);
    mkdirSync(installed, { recursive: true });
    run("tar", "-xzf", join(project, file!), "-C", installed, "--strip-components=1");
    expect(readdirSync(installed).toSorted()).toEqual(["README.md", "dist", "package.json"]);
    const { dependencies, peerDependencies } = JSON.parse(
      readFileSync(join(installed, "package.json"), "utf8"),
    );
    expect([dependencies, peerDependencies]).toEqual([undefined, undefined]);
    const text = readFileSync(join(installed, "dist/licenses.txt"), "utf8");

    for (const part of [
      "GNU GENERAL PUBLIC LICENSE",
      "CC BY-SA 4.0",
      "ArtCraft Team and the LightCraft contributors",
      "Thomas Hammoudi",
      "LibRaw LLC",
      "Parts of the Adobe DNG SDK 1.4",
      "typed-cstruct",
      "libheif and its WebAssembly bindings",
    ]) {
      expect(text).toContain(part);
    }

    // The types, for both ways in which TypeScript looks for files.
    writeFileSync(
      join(project, "types.ts"),
      `import { develop, Engine, FILMS, type DevelopOptions, type Settings } from "@risan/filmlab";
      const settings: Partial<Settings> = { film: FILMS[0]!.id, grain: 20 };
      const options: DevelopOptions = { longSide: 2048 };
      export const picture: Promise<Blob> = develop(new Blob(), settings, options);
      export const engine: Engine = new Engine(document.createElement("canvas"));
      // @ts-expect-error There is no such setting.
      void develop(new Blob(), { nonsense: 1 });`,
    );
    writeFileSync(join(project, "package.json"), '{ "type": "module" }');

    for (const [module, resolution] of [
      ["esnext", "bundler"],
      ["nodenext", "nodenext"],
    ] as const) {
      writeFileSync(
        join(project, "tsconfig.json"),
        JSON.stringify({
          compilerOptions: {
            module,
            moduleResolution: resolution,
            target: "es2023",
            lib: ["es2023", "dom", "dom.iterable"],
            types: [],
            strict: true,
            skipLibCheck: false,
            noEmit: true,
          },
          files: ["types.ts"],
        }),
      );
      run("node", "node_modules/typescript/bin/tsc", "-p", project);
    }

    mkdirSync(join(project, "public"));

    for (const name of ["rotated.jpg", "photo.dng", "photo.heic"]) {
      cpSync(fixture(name), join(project, "public", name));
    }

    writeFileSync(join(project, "index.html"), '<script type="module" src="/main.js"></script>');
    writeFileSync(
      join(project, "main.js"),
      'import * as filmlab from "@risan/filmlab"; window.filmlab = filmlab;',
    );
    await build({ root: project, logLevel: "error", worker: { format: "es" } });
    server = await preview({
      root: project,
      logLevel: "error",
      preview: { port: 4199, strictPort: true, host: "::1" },
    });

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
      const iphone = await load("photo.heic");
      // At the same time, to show that they wait for each other.
      const [film, raw, heic, unknown] = await Promise.all([
        develop(photo, { film: "fujifilm_velvia_50" }, { format: "png" }),
        develop(dng, {}, { longSide: 64 }),
        develop(iphone, {}, { longSide: 64 }),
        develop(photo, { film: "no such film" }).catch((error: Error) => error.message),
      ]);

      return {
        films: FILMS.length,
        film: await bytes(film),
        raw: raw.type,
        heic: heic.type,
        unknown,
      };
    });
    expect(result).toMatchObject({
      films: 75,
      raw: "image/jpeg",
      heic: "image/jpeg",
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
    rmSync(project, { recursive: true });
    await server?.close();
  }
});
