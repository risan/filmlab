// Tells PagePatrol about a broken link, only on the live site (src/visits.ts counts the visits). A file, because the
// Content-Security-Policy allows no script inside the page.
if (location.origin === "https://filmlab.risanb.com") {
  const script = document.createElement("script");
  script.src = "https://patrol.risanb.com/script.js";
  script.dataset.site = location.hostname;
  script.dataset.auto = "false";
  script.dataset.missing = "";
  document.head.append(script);
}
