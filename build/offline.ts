import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { DEFAULTS } from "../src/engine/settings";

/** What the app cannot open without, next to the page itself. The rest is stored later. */
const SHELL = [
  /^\/assets\/(index|tables\.worker)-/,
  /^\/assets\/archivo-latin-wdth-/,
  new RegExp(`^/stocks/\\w+/(core|${DEFAULTS.film})\\.bin$`),
  /^\/(manifest\.webmanifest|icon\.svg|icon-192\.png)$/,
];
const REST = [/^\/(assets|stocks|samples)\//];

const isIn = (list: RegExp[]) => (path: string) => list.some((pattern) => pattern.test(path));

/** Writes the service worker into the built site, with the names of all files that it stores. */
export function offline(): Plugin {
  let directory = "";

  return {
    name: "offline",
    apply: "build",
    configResolved(config) {
      directory = config.build.outDir;
    },
    writeBundle() {
      const files = readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && !entry.name.endsWith(".map"))
        .map((entry) => join(entry.parentPath, entry.name).slice(directory.length))
        .toSorted();
      const shell = files.filter(isIn(SHELL));
      const rest = files.filter((path) => isIn(REST)(path) && !shell.includes(path));

      if (shell.length < 9) {
        this.error(`The app cannot open offline with only ${shell.join(", ")}`);
      }

      const template = readFileSync("src/service-worker.js", "utf8");
      const version = createHash("sha256").update(template);

      for (const path of ["/index.html", ...shell, ...rest]) {
        version.update(path).update(readFileSync(join(directory, path)));
      }

      const fill = (text: string, name: string, value: string) => {
        if (!text.includes(name)) {
          this.error(`src/service-worker.js has no ${name}`);
        }

        return text.replace(name, value);
      };
      let worker = fill(template, "__VERSION__", version.digest("hex").slice(0, 12));
      worker = fill(worker, '["__SHELL__"]', JSON.stringify(["/", ...shell]));
      worker = fill(worker, '["__REST__"]', JSON.stringify(rest));
      writeFileSync(join(directory, "sw.js"), worker);
    },
  };
}
