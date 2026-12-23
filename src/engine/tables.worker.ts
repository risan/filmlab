import { serve } from "../worker-client";
import { buildTables } from "./film-model";
import { loadCore, loadFilm } from "./load";
import type { Settings } from "./settings";

serve<{ settings: Settings; size: number }>(async ({ settings, size }) => {
  const [film, core] = await Promise.all([loadFilm(settings.film), loadCore()]);
  const tables = buildTables(film, core, settings, size);

  return { result: tables, transfer: [tables.lut.buffer, tables.curves.buffer] };
});
