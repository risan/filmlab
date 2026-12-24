import "@fontsource-variable/archivo/wdth.css";
import { createApp } from "vue";
import { startErrorReports } from "./errors";
import App from "./ui/App.vue";
import "./ui/style.css";

startErrorReports(location.origin, __RELEASE__);
createApp(App).mount("#app");
