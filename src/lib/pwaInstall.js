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
