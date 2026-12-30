import { existsSync, readFileSync } from "node:fs";
import vue from "@vitejs/plugin-vue";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { filmPages } from "./build/film-pages.ts";
import { offline } from "./build/offline.ts";
import { buildRelease, publishMaps } from "./src/vendor/pagepatrol/upload-maps.mjs";

type Part = [name: string, folder: string, files: string[], inside?: string[]];

/**
 * Everything that ends up in the built site, with the files that hold its licence. The last list names files in
 * licenses/, for code inside the WebAssembly files whose licence does not come with the package.
 */
const PARTS: Part[] = [
  ["Film Lab", ".", ["LICENSE", "public/film-data-license.txt"]],
  ["Vue", "node_modules/vue", ["LICENSE"]],
  ["PagePatrol error reports", "src/vendor/pagepatrol", ["LICENSE"]],
  ["Archivo font", "node_modules/@fontsource-variable/archivo", ["LICENSE"]],
  [
    "LibRaw and its WebAssembly bindings",
    "node_modules/@colorhythm/libraw-wasm",
    ["LICENSE", "LibRaw/COPYRIGHT", "LibRaw/LICENSE.LGPL", "LibRaw/LICENSE.CDDL"],
    ["libraw-parts.txt", "emscripten.txt"],
  ],
  ["Cally calendar, with Atomico inside", "node_modules/cally", ["LICENSE", "../atomico/LICENCE"]],
  ["typed-cstruct", "node_modules/typed-cstruct", ["LICENSE"]],
  [
    "libheif and its WebAssembly bindings",
    "node_modules/libheif-js",
    ["LICENSE", "libheif-wasm/LICENSE"],
    ["libde265.txt", "openjpeg.txt"],
  ],
];

/** Stops the build when it contains a package that is missing above. Workers are built on their own. */
export function onlyListedPackages(): Plugin {
  // The parts of Vue come from one project with one licence.
  const isListed = (name: string) =>
    name.startsWith("@vue/") || PARTS.some(([, folder]) => folder === `node_modules/${name}`);

  return {
    name: "only-listed-packages",
    apply: "build",
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle)) {
        for (const id of file.type === "chunk" ? Object.keys(file.modules) : []) {
          const name = /.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1];

          if (name && !isListed(name)) {
            this.error(`Add the licence of ${name} to PARTS in vite.config.ts`);
          }
        }
      }
    },
  };
}

/** Puts the licences of all parts into the built site, as those licences ask for. */
export function licenses(sourceUrl: string | undefined, without: string[] = []): Plugin {
  return {
    name: "licenses",
    apply: "build",
    generateBundle() {
      const parts = PARTS.filter(([name]) => !without.includes(name));
      const source = parts
        .map(([name, folder, files, inside = []]) => {
          const about = `${folder}/package.json`;
          const { version = "", homepage } = existsSync(about)
            ? JSON.parse(readFileSync(about, "utf8"))
            : {};
          const heading = `${name} ${version}\n${folder === "." ? (sourceUrl ?? "") : (homepage ?? "")}`;

          const paths = [
            ...files.map((file) => `${folder}/${file}`),
            ...inside.map((file) => `licenses/${file}`),
          ];

          return [heading, ...paths.map((path) => readFileSync(path, "utf8"))].join("\n\n");
        })
        .join(`\n\n${"=".repeat(100)}\n\n`);
      this.emitFile({ type: "asset", fileName: "licenses.txt", source });
    },
  };
}

const OWN_SOURCE = "https://github.com/risan/filmlab";

const ownSource = (html: string, sourceUrl = OWN_SOURCE) => html.replaceAll(OWN_SOURCE, sourceUrl);

/** The text for search engines links to the source code as well. A changed copy has to link to its own. */
export function sourceLink(sourceUrl?: string): Plugin {
  return {
    name: "source-link",
    transformIndexHtml: (html) => ownSource(html, sourceUrl),
  };
}

/** Only `main` in Workers Builds uploads the source maps. Every build deletes them, because they are not public. */
function sourceMaps(): Plugin {
  let directory = "";

  return {
    name: "source-maps",
    apply: "build",
    configResolved(config) {
      directory = config.build.outDir;
    },
    // The upload token was made in Ooops!, which PagePatrol replaced, and the build secret keeps that name.
    closeBundle: () =>
      publishMaps(directory, {
        env: { ...process.env, PAGEPATROL_UPLOAD_TOKEN: process.env.OOOPS_UPLOAD_TOKEN },
      }),
  };
}

export default defineConfig(({ mode }) => {
  const sourceUrl = loadEnv(mode, ".", "VITE_").VITE_SOURCE_URL;

  if (mode === "publish" && !sourceUrl) {
    throw new Error(
      "Set VITE_SOURCE_URL to the address of the public source code. The GPL requires that link.",
    );
  }

  return {
    plugins: [
      vue({
        template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith("calendar-") } },
      }),
      sourceLink(sourceUrl),
      onlyListedPackages(),
      licenses(sourceUrl),
      filmPages((html) => ownSource(html, sourceUrl)),
      offline(),
      sourceMaps(),
    ],
    define: { __RELEASE__: JSON.stringify(buildRelease()) },
    build: { target: "es2023", sourcemap: "hidden", chunkSizeWarningLimit: 2200 },
    worker: { format: "es", plugins: () => [onlyListedPackages()] },
    // Used only inside workers, where the development server finds them late and reloads the page.
    optimizeDeps: {
      include: ["@colorhythm/libraw-wasm", "libheif-js/libheif-wasm/libheif-bundle.mjs"],
    },
    test: { include: ["tests/unit/**/*.test.ts"], maxWorkers: 2 },
  };
});
