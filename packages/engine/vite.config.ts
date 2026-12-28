import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import manifest from "../../src/engine/data/manifest.json" with { type: "json" };
import { licenses, onlyListedPackages } from "../../vite.config";

/** The package takes every file in the folder, so nothing may be missing, or left over from another version. */
export function checkStocks(folder: string): void {
  const versions = readdirSync(folder);

  if (versions.join() !== manifest.version) {
    throw new Error(`Expected only ${manifest.version} in ${folder}, found ${versions.join(", ")}`);
  }

  for (const name of ["core", ...manifest.films.map(({ id }) => id)]) {
    if (!existsSync(`${folder}/${manifest.version}/${name}.bin`)) {
      throw new Error(`The data of ${name} is missing in ${folder}`);
    }
  }
}

/** The site keeps film data at a fixed address. In a package, bundlers have to find it. */
function bundledStocks(): Plugin {
  return {
    name: "bundled-stocks",
    enforce: "pre",
    buildStart: () => checkStocks("public/stocks"),
    resolveId: (source) =>
      source === "./stock-url" ? resolve("packages/engine/stock-url.ts") : undefined,
  };
}

/** Bundlers only follow a worker whose address is written in the plain form, which Vite wraps once more. */
function plainWorkers(): Plugin {
  return {
    name: "plain-workers",
    generateBundle(_, bundle) {
      const entry = bundle["index.js"]!;
      let count = 0;

      if (entry.type === "chunk") {
        entry.code = entry.code.replaceAll(
          /new URL\(new URL\(([`"'])([^`"']+)\1,\s*import\.meta\.url\)\.href,\s*([`"'])\3\s*\+\s*import\.meta\.url\)/g,
          (_match, _quote, path: string) => {
            count++;

            return `new URL("./${path}",import.meta.url)`;
          },
        );
      }

      if (count !== 3) {
        this.error(`Found ${count} of 3 workers. Has Vite changed how it writes them?`);
      }
    },
  };
}

export default defineConfig({
  // Addresses follow from the place of each file, wherever the package ends up.
  base: "./",
  publicDir: false,
  plugins: [
    bundledStocks(),
    plainWorkers(),
    onlyListedPackages(),
    licenses("https://github.com/risan/filmlab", [
      "Vue",
      "PagePatrol error reports",
      "Archivo font",
      "Cally calendar, with Atomico inside",
    ]),
  ],
  worker: { format: "es", plugins: () => [bundledStocks(), onlyListedPackages()] },
  build: {
    target: "es2023",
    outDir: "packages/engine/dist",
    emptyOutDir: true,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 2200,
    modulePreload: false,
    rolldownOptions: {
      input: "packages/engine/index.ts",
      preserveEntrySignatures: "strict",
      output: { entryFileNames: "index.js" },
    },
  },
});
