import { useEffect, useState } from "react";
import { getInstallApp, getManualInstallPlatform, isStandaloneMode, shouldShowInstallPrompt } from "../lib/pwaInstall.js";

const MANUAL_PROMPT_DELAY_MS = 2 * 1000;
const REFRESH_CAMPAIGN_KEY = "carelink.install.refresh-campaign.20261223";

function getCampaignSeen(app) {
  if (!app) return false;
  try {
    return window.localStorage.getItem(`${REFRESH_CAMPAIGN_KEY}.${app.key}`) === "seen";
  } catch (error) {
    console.warn("Could not read the RoseHeal refresh campaign preference.", error);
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
  const [installed, setInstalled] = useState(() => isStandaloneMode(
    window.matchMedia?.("(display-mode: standalone)").matches ?? false,
    window.navigator.standalone,
  ));
  const [ready, setReady] = useState(false);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [installError, setInstallError] = useState("");
  const [theme, setTheme] = useState(getTheme);
  const [sessionDismissed, setSessionDismissed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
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
      setInstalled(true);
      setDeferredPrompt(null);
    };
    const mediaQuery = window.matchMedia?.("(display-mode: standalone)");
    const handleDisplayModeChange = () => {
      setInstalled(isStandaloneMode(mediaQuery?.matches ?? false, window.navigator.standalone));
    };
    const handleThemeChange = (event) => {
      if (event.detail === "light" || event.detail === "dark") setTheme(event.detail);
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("appinstalled", handleInstalled);
    window.addEventListener("roseheal:theme-change", handleThemeChange);
    mediaQuery?.addEventListener?.("change", handleDisplayModeChange);
    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("appinstalled", handleInstalled);
      window.removeEventListener("roseheal:theme-change", handleThemeChange);
      mediaQuery?.removeEventListener?.("change", handleDisplayModeChange);
    };
  }, [app]);

  function dismissSession() {
    setSessionDismissed(true);
    setCampaignSeen(true);
    try {
      if (app) window.localStorage.setItem(`${REFRESH_CAMPAIGN_KEY}.${app.key}`, "seen");
    } catch (error) {
      console.warn("Could not save the RoseHeal refresh campaign preference.", error);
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
        setInstalled(true);
        dismissSession();
      } else {
        setInstallError("Installation was canceled. You can try again from the install button.");
      }
    } catch (error) {
      console.error("The RoseHeal install prompt could not be opened.", error);
      setDeferredPrompt(null);
      setInstallError("Installation could not start. Try your browser’s Install app option.");
    }
  }

  async function refreshApp() {
    setRefreshing(true);
    setInstallError("");
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      await registration?.update();
      dismissSession();
      window.location.reload();
    } catch (error) {
      console.error("The RoseHeal app could not be refreshed.", error);
      setInstallError("RoseHeal could not check for an update. Check your connection and refresh the page.");
      setRefreshing(false);
    }
  }

  const shouldShow = shouldShowInstallPrompt({ app, ready, sessionDismissed, campaignSeen });
  if (!shouldShow) return null;

  const instructions = manualPlatform === "ios"
    ? "To install or replace RoseHeal, open Safari’s Share menu and choose Add to Home Screen. Remove an older RoseHeal icon first if you want to reinstall."
    : manualPlatform === "safari"
      ? "To install or replace RoseHeal, open Safari’s File menu and choose Add to Dock. Remove an older RoseHeal app first if you want to reinstall."
      : "Open your browser menu and choose Install app or Add to Home screen. If RoseHeal is already installed, remove the existing app in your device settings first; websites cannot uninstall it for you.";

  return (
    <div className="cl install-prompt-host" data-theme={theme}>
      <aside className="install-prompt" aria-label={`Refresh or install ${app.name}`} aria-live="polite">
        <div className="install-prompt-brand">
          <img src="/roseheal-icon-192.png" alt="" width="44" height="44" />
          <div>
            <strong>{installed ? `Refresh ${app.name}` : `Install or refresh ${app.name}`}</strong>
            <p>{installError || `${app.description} Refresh to load the latest release; installed copies update in place.`}</p>
          </div>
        </div>
        <button className="install-prompt-close" type="button" onClick={dismissSession} aria-label="Close this install reminder">
          <span aria-hidden="true">×</span>
        </button>
        <div className="install-prompt-actions">
          <button className="btn sm" type="button" onClick={refreshApp} disabled={refreshing}>{refreshing ? "Checking…" : "Refresh app"}</button>
          {deferredPrompt && <button className="btn sm line" type="button" onClick={install}>Install</button>}
          <button
            className="install-prompt-secondary"
            type="button"
            aria-expanded={instructionsOpen}
            aria-controls="install-prompt-instructions"
            onClick={() => setInstructionsOpen((open) => !open)}
          >
            {instructionsOpen ? "Hide steps" : "Install / reinstall steps"}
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
