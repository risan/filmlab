import { init, type Client } from "./vendor/pagepatrol/index.js";

export const ORIGIN = "https://filmlab.risanb.com";
const ENDPOINT = "https://patrol.risanb.com/api/ingest";
// Public: it can only send errors.
const KEY = "6086d6e6be08b47e9a6c9b5951043113";

/**
 * Errors go to PagePatrol, the site owner's own error tracker, and only from the live site. Only the build that is
 * published there has a release: the tests also open the live address, with a build of this computer. `redact`
 * removes quoted text, links and the fields of objects, which can hold the name of a file. Vue and the engine only print
 * many errors, so the console is captured too.
 */
export function startErrorReports(origin?: string, release?: string): Client | null {
  if (origin !== ORIGIN || !release) {
    return null;
  }

  return init({
    endpoint: ENDPOINT,
    key: KEY,
    release,
    environment: "production",
    redact: true,
    captureConsole: true,
  });
}
