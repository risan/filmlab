import { globSync, readFileSync, writeFileSync } from "node:fs";

/** Some TypeScript projects only find files whose names are complete. The source leaves out the endings. */
for (const path of globSync("packages/engine/dist/types/**/*.d.ts")) {
  const text = readFileSync(path, "utf8");
  writeFileSync(path, text.replaceAll(/(from |import\()"(\.[^"]+)"/g, '$1"$2.js"'));
}
