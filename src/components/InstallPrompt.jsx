import { useEffect, useState } from "react";
import { getInstallApp, getManualInstallPlatform, shouldShowInstallPrompt } from "../lib/pwaInstall.js";

const MANUAL_PROMPT_DELAY_MS = 2 * 1000;
const INSTALL_CAMPAIGN_KEY = "carelink.install.reinstall-campaign.20261223";

function getCampaignSeen(app) {
  if (!app) return false;
  try {
    return window.localStorage.getItem(`${INSTALL_CAMPAIGN_KEY}.${app.key}`) === "seen";
  } catch (error) {
    console.warn("Could not read the RoseHeal install campaign preference.", error);
    return false;
  }
}

function getTheme() {
  try {
    const path = window.location.pathname.replace(/\/+$/, "") || "/";
    const saved = path === "/"
      ? window.localStorage.getItem("carelink.public.theme")
      : window.localStorage.getItem("carelink.theme") || window.localStorage.getItem("carelink.admin.theme");
    return path === "/" ? (saved === "light" ? "light" : "dark") : (saved === "dark" ? "dark" : "light");
  } catch {
    return "light";
  }
}

export default function InstallPrompt() {
  const [app, setApp] = useState(() => getInstallApp(window.location.pathname, window.location.search));
  const [campaignSeen, setCampaignSeen] = useState(() => getCampaignSeen(getInstallApp(window.location.pathname, window.location.search)));
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [ready, setReady] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [installError, setInstallError] = useState("");
  const [theme, setTheme] = useState(getTheme);
  const [sessionDismissed, setSessionDismissed] = useState(false);
  const manualPlatform = getManualInstallPlatform({
    userAgent: window.navigator.userAgent,
    platform: window.navigator.platform,
    maxTouchPoints: window.navigator.maxTouchPoints,
  });

  useEffect(() => {
    const handleLocationChange = () => {
      setApp(getInstallApp(window.location.pathname, window.location.search));
    };
    window.addEventListener("popstate", handleLocationChange);
    return () => window.removeEventListener("popstate", handleLocationChange);
  }, []);

  useEffect(() => {
    setDeferredPrompt(null);
    setSessionDismissed(false);
    setInstructionsOpen(false);
    setInstallError("");
    setCampaignSeen(getCampaignSeen(app));
  }, [app]);

  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), MANUAL_PROMPT_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const handleBeforeInstallPrompt = (event) => {
      if (!app) return;
      event.preventDefault();
      setDeferredPrompt(event);
      setReady(true);
    };
    const handleInstalled = () => {
      setDeferredPrompt(null);
      dismissSession();
    };
    const handleThemeChange = (event) => {
      if (event.detail === "light" || event.detail === "dark") setTheme(event.detail);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);
    window.addEventListener("roseheal:theme-change", handleThemeChange);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleInstalled);
      window.removeEventListener("roseheal:theme-change", handleThemeChange);
    };
  }, [app]);

  function dismissSession() {
    setSessionDismissed(true);
    setCampaignSeen(true);
    try {
      if (app) window.localStorage.setItem(`${INSTALL_CAMPAIGN_KEY}.${app.key}`, "seen");
    } catch (error) {
      console.warn("Could not save the RoseHeal install campaign preference.", error);
    }
  }

  async function install() {
    if (!deferredPrompt) return;
    const promptEvent = deferredPrompt;
    setInstallError("");
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      setDeferredPrompt(null);
      if (choice?.outcome === "accepted") {
        dismissSession();
      } else {
        setInstallError("Installation was canceled. Remove the existing app first if you are replacing it.");
      }
    } catch (error) {
      console.error("The RoseHeal install prompt could not be opened.", error);
      setDeferredPrompt(null);
      setInstallError("The install prompt could not open. Follow the reinstall steps, then use your browser’s Install app option.");
    }
  }

  function installOrShowReplacementSteps() {
    setInstallError("");
    if (deferredPrompt) {
      void install();
      return;
    }
    setInstructionsOpen((open) => !open);
  }

  const shouldShow = shouldShowInstallPrompt({ app, ready, sessionDismissed, campaignSeen });
  if (!shouldShow) return null;

  const instructions = manualPlatform === "ios"
    ? "To replace an existing install, remove the RoseHeal web app from your Home Screen first. Then open this page in Safari, tap Share, and choose Add to Home Screen."
    : manualPlatform === "safari"
      ? "To replace an existing install, remove the RoseHeal web app from Applications or the Dock first. Then open this page in Safari and choose File → Add to Dock."
      : "To replace an existing install, remove RoseHeal from your device’s app settings first. Then open this page in your browser and choose Install app or Add to Home screen. Websites cannot uninstall an app for you.";

  return (
    <div className="cl install-prompt-host" data-theme={theme}>
      <aside className="install-prompt" aria-label={`Install or reinstall ${app.name}`} aria-live="polite">
        <div className="install-prompt-brand">
          <img src="/roseheal-icon-192.png" alt="" width="44" height="44" />
          <div>
            <strong>Install / reinstall {app.name}</strong>
            <p>{installError || `${app.description} Existing installs update in place; remove the old copy before reinstalling.`}</p>
          </div>
        </div>
        <button className="install-prompt-close" type="button" onClick={dismissSession} aria-label="Close this install reminder">
          <span aria-hidden="true">×</span>
        </button>
        <div className="install-prompt-actions">
          <button
            className="btn sm"
            type="button"
            aria-expanded={deferredPrompt ? undefined : instructionsOpen}
            aria-controls={deferredPrompt ? undefined : "install-prompt-instructions"}
            onClick={installOrShowReplacementSteps}
          >
            {deferredPrompt ? "Install / reinstall" : instructionsOpen ? "Hide reinstall steps" : "Install / reinstall"}
          </button>
        </div>
        <p
          className="install-prompt-instructions"
          id="install-prompt-instructions"
          hidden={!instructionsOpen}
        >
          {instructions}
        </p>
      </aside>
    </div>
  );
}
