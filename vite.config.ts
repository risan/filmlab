import { readFileSync } from "node:fs";
import vue from "@vitejs/plugin-vue";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";

/**
 * Everything that ends up in the built site, with the files that hold its licence. The last list names files in
 * licenses/, for code inside the WebAssembly files whose licence does not come with the package.
 */
const PARTS: [name: string, folder: string, files: string[], inside?: string[]][] = [
  ["Filmsim", ".", ["LICENSE", "public/stocks/LICENSE.txt"]],
  ["Vue", "node_modules/vue", ["LICENSE"]],
  ["Archivo font", "node_modules/@fontsource-variable/archivo", ["LICENSE"]],
  [
    "LibRaw and its WebAssembly bindings",
    "node_modules/@colorhythm/libraw-wasm",
    ["LICENSE", "LibRaw/COPYRIGHT", "LibRaw/LICENSE.LGPL", "LibRaw/LICENSE.CDDL"],
    ["libraw-parts.txt", "emscripten.txt"],
  ],
  [
    "libheif and its WebAssembly bindings",
    "node_modules/libheif-js",
    ["LICENSE", "libheif-wasm/LICENSE"],
    ["libde265.txt", "openjpeg.txt"],
  ],
];

/** Puts the licences of all parts into the built site, as those licences ask for. */
function licenses(sourceUrl: string | undefined): Plugin {
  return {
    name: "licenses",
    apply: "build",
    generateBundle() {
      const source = PARTS.map(([name, folder, files, inside = []]) => {
        const { version, homepage } = JSON.parse(readFileSync(`${folder}/package.json`, "utf8"));
        const heading = `${name} ${version}\n${folder === "." ? (sourceUrl ?? "") : (homepage ?? "")}`;

        const paths = [
          ...files.map((file) => `${folder}/${file}`),
          ...inside.map((file) => `licenses/${file}`),
        ];

        return [heading, ...paths.map((path) => readFileSync(path, "utf8"))].join("\n\n");
      }).join(`\n\n${"=".repeat(100)}\n\n`);
      this.emitFile({ type: "asset", fileName: "licenses.txt", source });
    },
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
    plugins: [vue(), licenses(sourceUrl)],
    build: { target: "es2023", chunkSizeWarningLimit: 2200 },
    worker: { format: "es" },
    // Used only inside workers, where the development server finds them late and reloads the page.
    optimizeDeps: {
      include: ["@colorhythm/libraw-wasm", "libheif-js/libheif-wasm/libheif-bundle.mjs"],
    },
    test: { include: ["tests/unit/**/*.test.ts"], maxWorkers: 2 },
  };
});
