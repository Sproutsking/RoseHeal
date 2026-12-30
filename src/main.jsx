import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import InstallPrompt from "./components/InstallPrompt.jsx";
import { restoreAuthReturnUrl } from "./lib/authRedirect.js";
import "./styles.css";

navigator.serviceWorker?.register("/sw.js").catch((error) => {
  console.warn("Could not register the RoseHeal offline app shell:", error);
});

const authReturnUrl = restoreAuthReturnUrl(window.location);
if (authReturnUrl) window.history.replaceState(null, "", authReturnUrl);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
    <InstallPrompt />
  </StrictMode>,
);
