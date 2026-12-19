import { useEffect, useState } from "react";
import { getInstallApp, getManualInstallPlatform, isStandaloneMode } from "../lib/pwaInstall.js";

const DISMISSAL_KEY = "carelink.install.dismissed_until";
const DISMISSAL_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
const MANUAL_PROMPT_DELAY_MS = 12 * 1000;

function readDismissal(key) {
  try {
    const until = Number(window.localStorage.getItem(key));
    return Number.isFinite(until) ? until : 0;
  } catch (error) {
    console.warn("Could not read the RoseHeal install prompt preference.", error);
    return 0;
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
  const dismissalKey = app ? `${DISMISSAL_KEY}.${app.key}` : `${DISMISSAL_KEY}.public`;
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [installed, setInstalled] = useState(() => isStandaloneMode(
    window.matchMedia?.("(display-mode: standalone)").matches ?? false,
    window.navigator.standalone,
  ));
  const [dismissedUntil, setDismissedUntil] = useState(() => readDismissal(dismissalKey));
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
    setDismissedUntil(app ? readDismissal(dismissalKey) : 0);
  }, [app, dismissalKey]);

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
      try {
        window.localStorage.removeItem(DISMISSAL_KEY);
      } catch (error) {
        console.warn("Could not clear the RoseHeal install prompt preference.", error);
      }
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

  useEffect(() => {
    if (dismissedUntil <= Date.now() || dismissedUntil === Number.MAX_SAFE_INTEGER) return undefined;
    const timer = window.setTimeout(() => setDismissedUntil(0), dismissedUntil - Date.now());
    return () => window.clearTimeout(timer);
  }, [dismissedUntil]);

  function dismissSession() {
    setSessionDismissed(true);
  }

  function neverAskAgain() {
    setSessionDismissed(true);
    setDismissedUntil(Number.MAX_SAFE_INTEGER);
    try {
      window.localStorage.setItem(dismissalKey, String(Number.MAX_SAFE_INTEGER));
    } catch (error) {
      console.warn("Could not save the RoseHeal install preference.", error);
    }
  }

  function dismiss() {
    setSessionDismissed(true);
    const until = Date.now() + DISMISSAL_PERIOD_MS;
    setDismissedUntil(until);
    try {
      window.localStorage.setItem(dismissalKey, String(until));
    } catch (error) {
      console.warn("Could not save the RoseHeal install prompt preference.", error);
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
      } else {
        dismiss();
      }
    } catch (error) {
      console.error("The RoseHeal install prompt could not be opened.", error);
      setDeferredPrompt(null);
      setInstallError("Installation could not start. Try your browser’s Install app option.");
    }
  }

  const shouldShow = app
    && ready
    && !installed
    && !sessionDismissed
    && dismissedUntil <= Date.now()
    && (deferredPrompt || manualPlatform || installError);
  if (!shouldShow) return null;

  const instructions = manualPlatform === "ios"
    ? 'Tap Share, then choose "Add to Home Screen".'
    : 'In Safari, open File, then choose "Add to Dock".';

  return (
    <div className="cl install-prompt-host" data-theme={theme}>
      <aside className="install-prompt" aria-label={`Install ${app.name}`} aria-live="polite">
        <div className="install-prompt-brand">
          <img src="/roseheal-icon-192.png" alt="" width="44" height="44" />
          <div>
            <strong>Install {app.name}</strong>
            <p>{installError || app.description}</p>
          </div>
        </div>
        <button className="install-prompt-close" type="button" onClick={dismissSession} aria-label="Close install prompt for this session">
          <span aria-hidden="true">×</span>
        </button>
        <div className="install-prompt-actions">
          <button className="install-prompt-secondary" type="button" onClick={neverAskAgain}>Never</button>
          <button className="install-prompt-secondary" type="button" onClick={dismiss}>Later</button>
          {deferredPrompt ? (
            <button className="btn sm" type="button" onClick={install}>Install</button>
          ) : manualPlatform ? (
            <button
              className="btn sm line"
              type="button"
              aria-expanded={instructionsOpen}
              aria-controls="install-prompt-instructions"
              onClick={() => setInstructionsOpen((open) => !open)}
            >
              {instructionsOpen ? "Hide steps" : "How to install"}
            </button>
          ) : null}
        </div>
        {manualPlatform && (
          <p
            className="install-prompt-instructions"
            id="install-prompt-instructions"
            hidden={!instructionsOpen}
          >
            {instructions}
          </p>
        )}
      </aside>
    </div>
  );
}
