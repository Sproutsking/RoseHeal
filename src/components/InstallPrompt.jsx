import { useEffect, useState } from "react";
import { getInstallApp, shouldShowInstallPrompt } from "../lib/pwaInstall.js";

const MANUAL_PROMPT_DELAY_MS = 2 * 1000;
const INSTALL_CAMPAIGN_KEY = "carelink.install.reinstall-campaign.20261223";
const INSTALL_LATER_MS = 24 * 60 * 60 * 1000;

function getCampaignSeen(app) {
  if (!app) return false;
  try {
    const key = `${INSTALL_CAMPAIGN_KEY}.${app.key}`;
    if (window.localStorage.getItem(key) === "seen") return true;
    const laterUntil = Number(window.localStorage.getItem(`${key}.later-until`));
    return Number.isFinite(laterUntil) && laterUntil > Date.now();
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
  const [installError, setInstallError] = useState("");
  const [theme, setTheme] = useState(getTheme);
  const [sessionDismissed, setSessionDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);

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

  function remindLater() {
    setSessionDismissed(true);
    try {
      if (app) {
        window.localStorage.setItem(
          `${INSTALL_CAMPAIGN_KEY}.${app.key}.later-until`,
          String(Date.now() + INSTALL_LATER_MS),
        );
      }
    } catch (error) {
      console.warn("Could not save the RoseHeal reminder snooze preference.", error);
    }
  }

  async function install() {
    if (!deferredPrompt) {
      setInstallError("Use your browser’s Install or Add to Home Screen option to install RoseHeal.");
      return;
    }
    const promptEvent = deferredPrompt;
    setInstallError("");
    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      setDeferredPrompt(null);
      if (choice?.outcome === "accepted") {
        dismissSession();
      } else {
        setInstallError("Installation was canceled. You can try again when ready.");
      }
    } catch (error) {
      console.error("The RoseHeal install prompt could not be opened.", error);
      setDeferredPrompt(null);
      setInstallError("The install prompt could not open. Please try again.");
    }
  }

  async function reinstall() {
    setInstallError("");
    if (deferredPrompt) {
      void install();
      return;
    }
    const isInstalledApp = window.matchMedia?.("(display-mode: standalone)").matches
      || window.navigator.standalone === true;
    if (!isInstalledApp) {
      setInstallError("To reinstall, remove RoseHeal from your device, then install it again from your browser.");
      return;
    }
    setUpdating(true);
    try {
      const registration = await navigator.serviceWorker?.getRegistration();
      await registration?.update();
      dismissSession();
      window.location.reload();
    } catch (error) {
      console.error("RoseHeal could not check for an update.", error);
      setInstallError("RoseHeal could not check for an update. Check your connection and try again.");
      setUpdating(false);
    }
  }

  const shouldShow = shouldShowInstallPrompt({ app, ready, sessionDismissed, campaignSeen });
  if (!shouldShow) return null;

  return (
    <div className="cl install-prompt-host" data-theme={theme}>
      <aside className="install-prompt" aria-label={`Install ${app.name}`} aria-live="polite">
        <div className="install-prompt-brand">
          <img src="/roseheal-icon-192.png" alt="" width="44" height="44" />
          <div>
            <strong>Get {app.name} on this device</strong>
            <p role={installError ? "status" : undefined}>{installError || app.description}</p>
          </div>
        </div>
        <div className="install-prompt-actions">
          <button
            className="btn sm install-prompt-install"
            type="button"
            onClick={install}
            disabled={updating}
          >
            Install
          </button>
          <button
            className="btn sm install-prompt-later"
            type="button"
            onClick={remindLater}
            disabled={updating}
          >
            Later
          </button>
          <button
            className="btn sm install-prompt-reinstall"
            type="button"
            onClick={reinstall}
            disabled={updating}
          >
            {updating ? "Updating…" : "Reinstall"}
          </button>
        </div>
      </aside>
    </div>
  );
}
