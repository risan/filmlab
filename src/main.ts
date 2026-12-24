import "@fontsource-variable/archivo/wdth.css";
import { createApp } from "vue";
import { startErrorReports } from "./errors";
import App from "./ui/App.vue";
import "./ui/style.css";
import { countVisits } from "./visits";

startErrorReports(location.origin, __RELEASE__);
countVisits(location.origin);
createApp(App).mount("#app");
