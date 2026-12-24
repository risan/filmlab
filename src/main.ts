import "@fontsource-variable/archivo/wdth.css";
import { createApp } from "vue";
import { startErrorReports } from "./errors";
import { workOffline } from "./offline";
import App from "./ui/App.vue";
import "./ui/style.css";
import { countVisits } from "./visits";

startErrorReports(location.origin, __RELEASE__);
countVisits(location.origin);
createApp(App).mount("#app");
// After everything that the first picture needs.
window.addEventListener("load", () => void workOffline());
