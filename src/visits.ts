import { ORIGIN } from "./errors";

declare global {
  /** Set by the script of PagePatrol, which is only on the live site and can be blocked. */
  var pagePatrol: { click?: (name: string) => void } | undefined;
}

const SCRIPT = "https://patrol.risanb.com/script.js";

/** PagePatrol, the site owner's own analytics, counts visits without cookies, and only on the live site. */
export function countVisits(origin?: string): void {
  if (origin !== ORIGIN) {
    return;
  }

  const script = document.createElement("script");
  script.src = SCRIPT;
  script.dataset.site = new URL(ORIGIN).hostname;
  document.head.append(script);
}

/** Counts that something was done, and nothing about the photo. A click on a named button counts by itself. */
export function countClick(name: "Add photos" | "Save photo"): void {
  globalThis.pagePatrol?.click?.(name);
}
