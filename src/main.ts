import "@fontsource-variable/archivo/wdth.css";
import { createApp } from "vue";
import { reportError, startErrorReports } from "./errors";
import App from "./ui/App.vue";
import "./ui/style.css";

startErrorReports(location.hostname, __RELEASE__);

const app = createApp(App);

// In production, Vue only prints its errors, so error reports would miss them.
app.config.errorHandler = reportError;
app.mount("#app");
