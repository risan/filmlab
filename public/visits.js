// Counts the visits of the film pages, only on the live site, like src/visits.ts does in the app. A file, because the
// Content-Security-Policy allows no script inside the page.
if (location.origin === "https://filmlab.risanb.com") {
  const script = document.createElement("script");
  script.src = "https://patrol.risanb.com/script.js";
  script.dataset.site = location.hostname;
  document.head.append(script);
}
