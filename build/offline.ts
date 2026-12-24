import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { runnerImport, type Plugin } from "vite";

/** What the app cannot open or develop a photo without, next to the page itself. */
const startWith = (film: string) => [
  /^\/assets\/(index|tables\.worker)-/,
  new RegExp(`^/stocks/\\w+/(core|${film})\\.bin$`),
];
/** How it looks, also on the home screen. */
const LOOKS = [
  /^\/assets\/archivo-latin-wdth-/,
  /^\/(manifest\.webmanifest|icon\.svg|icon-192\.png)$/,
];
/** The pages about the films only open with internet. */
const REST = [/^\/(assets\/(?!film-pages-)|stocks\/|samples\/)/];

const isIn = (list: RegExp[]) => (path: string) => list.some((pattern) => pattern.test(path));

/** Writes the names of all files into the page, for public/sw.js and src/offline.ts. */
export function offline(): Plugin {
  let directory = "";

  return {
    name: "offline",
    apply: "build",
    configResolved(config) {
      directory = config.build.outDir;
    },
    async writeBundle() {
      const { module } = await runnerImport<typeof import("../src/engine/settings")>(
        "./src/engine/settings.ts",
      );
      const files = readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && !entry.name.endsWith(".map"))
        .map((entry) => relative(directory, join(entry.parentPath, entry.name)))
        // Windows writes paths with backslashes.
        .map((path) => `/${path.replaceAll("\\", "/")}`)
        .toSorted();
      const start = files.filter(isIn(startWith(module.DEFAULTS.film)));
      const looks = files.filter(isIn(LOOKS));
      const rest = files.filter(
        (path) => isIn(REST)(path) && !start.includes(path) && !looks.includes(path),
      );

      if (start.length < 5 || looks.length < 4) {
        this.error(`The app cannot open offline with only ${[...start, ...looks].join(", ")}`);
      }

      const page = join(directory, "index.html");
      const hash = createHash("sha256");

      for (const path of ["/index.html", ...start, ...looks, ...rest]) {
        hash.update(path).update(readFileSync(join(directory, path)));
      }

      const list = { version: hash.digest("hex").slice(0, 12), start, looks, rest };
      const html = readFileSync(page, "utf8");

      if (!html.includes("</body>")) {
        this.error("There is no place for the list of files in index.html");
      }

      const script = `<script type="application/json" id="files">${JSON.stringify(list)}</script>`;
      writeFileSync(
        page,
        html.replace("</body>", () => `${script}\n  </body>`),
      );
    },
  };
}
