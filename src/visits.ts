import { ORIGIN } from "./errors";

const SCRIPT = "https://stats.risanb.com/script.js";

/** Pagepulse, the site owner's own analytics, counts visits without cookies, and only on the live site. */
export function countVisits(origin?: string): void {
  if (origin !== ORIGIN) {
    return;
  }

  const script = document.createElement("script");
  script.src = SCRIPT;
  script.dataset.site = new URL(ORIGIN).hostname;
  document.head.append(script);
}
