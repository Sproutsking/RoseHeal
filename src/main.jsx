import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import InstallPrompt from "./components/InstallPrompt.jsx";
import { restoreAuthReturnUrl } from "./lib/authRedirect.js";
import "./styles.css";

const authReturnUrl = restoreAuthReturnUrl(window.location);
if (authReturnUrl) window.history.replaceState(null, "", authReturnUrl);

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <App />
    <InstallPrompt />
  </StrictMode>,
);
