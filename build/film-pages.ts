import { readFileSync } from "node:fs";
import { runnerImport, type Plugin } from "vite";

const STYLES = "src/film-pages/film-pages.css";

/** Vite reads the app code, because Node cannot follow its imports. */
const load = async <T>(path: string) => (await runnerImport<T>(path)).module;

async function build(styles: string) {
  const [{ filmPages, sitemap }, { filmInfo, parseFilm, STOCK_VERSION }] = await Promise.all([
    load<typeof import("../src/film-pages/pages")>("./src/film-pages/pages.ts"),
    load<typeof import("../src/engine/stocks")>("./src/engine/stocks.ts"),
  ]);
  const read = (id: string) => {
    const file = readFileSync(`public/stocks/${STOCK_VERSION}/${id}.bin`);

    return parseFilm(filmInfo(id), new Uint8Array(file).buffer);
  };
  const pages = filmPages(read, styles);

  return { pages, sitemap: sitemap(pages) };
}

/** Writes the pages in src/film-pages and the sitemap into the built site, and shows them during development. */
export function filmPages(finish: (html: string) => string): Plugin {
  return {
    name: "film-pages",
    config: () => ({ build: { rollupOptions: { input: ["index.html", STYLES] } } }),
    async generateBundle(_, bundle) {
      const styles = Object.keys(bundle).find((name) => /^assets\/film-pages-.*\.css$/.test(name));

      if (!styles) {
        this.error("The film pages have no stylesheet");
      }

      const { pages, sitemap } = await build(`/${styles}`);

      for (const { path, html } of pages) {
        this.emitFile({
          type: "asset",
          fileName: `${path.slice(1)}index.html`,
          source: finish(html),
        });
      }

      this.emitFile({ type: "asset", fileName: "sitemap.xml", source: sitemap });
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const path = request.url?.split("?")[0] ?? "";

        if (!path.startsWith("/films") && path !== "/sitemap.xml") {
          next();

          return;
        }

        try {
          const { pages, sitemap } = await build(`/${STYLES}?direct`);
          const found = pages.find((page) => page.path === path);

          if (found) {
            response.setHeader("Content-Type", "text/html");
            response.end(finish(found.html));
          } else if (path === "/sitemap.xml") {
            response.setHeader("Content-Type", "application/xml");
            response.end(sitemap);
          } else {
            next();
          }
        } catch (error) {
          // Without this, a typing mistake in a page stops the whole server.
          next(error);
        }
      });
    },
  };
}
