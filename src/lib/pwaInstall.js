const INSTALL_APPS = {
  public: {
    key: "public",
    name: "RoseHeal",
    description: "Keep RoseHeal close at hand on this device.",
    manifest: "/site.webmanifest",
  },
  doctor: {
    key: "doctor",
    name: "RoseHeal Doctor",
    description: "Open your doctor workspace from your home screen.",
    manifest: "/doctor.webmanifest",
  },
  lab: {
    key: "lab",
    name: "RoseHeal Lab",
    description: "Open your laboratory workspace from your home screen.",
    manifest: "/lab.webmanifest",
  },
  pharmacy: {
    key: "pharmacy",
    name: "RoseHeal Pharmacy",
    description: "Open your pharmacy workspace from your home screen.",
    manifest: "/pharmacy.webmanifest",
  },
  admin: {
    key: "admin",
    name: "RoseHeal Admin",
    description: "Open the administration workspace from your home screen.",
    manifest: "/admin.webmanifest",
  },
  partner: {
    key: "partner",
    name: "RoseHeal Partners",
    description: "Open the partner portal from your home screen.",
    manifest: "/partner.webmanifest",
  },
};

export function getInstallApp(pathname = "/", search = "") {
  const path = pathname.replace(/\/+$/, "") || "/";
  const role = new URLSearchParams(search).get("role");

  if (path === "/doctors") return INSTALL_APPS.doctor;
  if (path === "/admin") return INSTALL_APPS.admin;
  if (path === "/partners" && role === "lab") return INSTALL_APPS.lab;
  if (path === "/partners" && role === "pharmacy") return INSTALL_APPS.pharmacy;
  if (path === "/partners") return INSTALL_APPS.partner;
  return null;
}

export function getManualInstallPlatform({
  userAgent = "",
  platform = "",
  maxTouchPoints = 0,
} = {}) {
  const isIOS = /iphone|ipad|ipod/i.test(userAgent)
    || (platform === "MacIntel" && maxTouchPoints > 1);
  if (isIOS) return "ios";

  const isSafari = /Safari/i.test(userAgent)
    && !/Chrome|Chromium|CriOS|Edg|OPR|Firefox|FxiOS|SamsungBrowser/i.test(userAgent);
  return isSafari ? "safari" : null;
}

export function isStandaloneMode(displayModeMatches, navigatorStandalone) {
  return displayModeMatches || navigatorStandalone === true;
}

export function shouldShowInstallPrompt({ app, ready, sessionDismissed, campaignSeen }) {
  return Boolean(app && ready && !sessionDismissed && !campaignSeen);
}
