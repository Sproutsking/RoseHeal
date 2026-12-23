import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { getInstallApp, getManualInstallPlatform, isStandaloneMode, shouldShowInstallPrompt } from "./pwaInstall.js";

test("selects a distinct install app for each portal entry point", () => {
  assert.equal(getInstallApp("/"), null);
  assert.equal(getInstallApp("/doctors").manifest, "/doctor.webmanifest");
  assert.equal(getInstallApp("/partners", "?role=lab").manifest, "/lab.webmanifest");
  assert.equal(getInstallApp("/partners", "?role=pharmacy").manifest, "/pharmacy.webmanifest");
  assert.equal(getInstallApp("/admin").manifest, "/admin.webmanifest");
  assert.equal(getInstallApp("/partners").key, "partner");
});

test("keeps portal app identities stable so reinstalling updates the existing app", () => {
  for (const [filename, identity] of [
    ["doctor.webmanifest", "/doctors"],
    ["lab.webmanifest", "/partners?role=lab"],
    ["pharmacy.webmanifest", "/partners?role=pharmacy"],
    ["admin.webmanifest", "/admin"],
  ]) {
    const manifest = JSON.parse(readFileSync(new URL(`../../public/${filename}`, import.meta.url), "utf8"));
    assert.equal(manifest.id, identity);
    assert.equal(manifest.start_url, identity);
  }
});

test("provides home-screen instructions for iOS browsers, including iPadOS desktop mode", () => {
  assert.equal(getManualInstallPlatform({ userAgent: "Mozilla/5.0 (iPhone) AppleWebKit" }), "ios");
  assert.equal(getManualInstallPlatform({
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit",
    platform: "MacIntel",
    maxTouchPoints: 5,
  }), "ios");
});

test("provides Dock instructions only for Safari on macOS", () => {
  assert.equal(getManualInstallPlatform({ userAgent: "Version/17.0 Safari/605.1.15" }), "safari");
  assert.equal(getManualInstallPlatform({ userAgent: "Chrome/120.0.0.0 Safari/537.36" }), null);
});

test("detects installed standalone mode from either browser signal", () => {
  assert.equal(isStandaloneMode(true, false), true);
  assert.equal(isStandaloneMode(false, true), true);
  assert.equal(isStandaloneMode(false, false), false);
});

test("shows the install campaign to installed users on every supported portal", () => {
  for (const [pathname, search] of [
    ["/doctors", ""],
    ["/partners", "?role=lab"],
    ["/partners", "?role=pharmacy"],
    ["/partners", ""],
    ["/admin", ""],
  ]) {
    assert.equal(shouldShowInstallPrompt({
      app: getInstallApp(pathname, search),
      ready: true,
      sessionDismissed: false,
    }), true);
  }
});

test("does not suppress the campaign based on saved install preferences", () => {
  assert.equal(shouldShowInstallPrompt({
    app: getInstallApp("/admin"),
    ready: true,
    sessionDismissed: false,
    campaignSeen: false,
  }), true);
  assert.equal(shouldShowInstallPrompt({ app: null, ready: true, sessionDismissed: false }), false);
  assert.equal(shouldShowInstallPrompt({ app: getInstallApp("/admin"), ready: false, sessionDismissed: false }), false);
  assert.equal(shouldShowInstallPrompt({ app: getInstallApp("/admin"), ready: true, sessionDismissed: true }), false);
  assert.equal(shouldShowInstallPrompt({ app: getInstallApp("/admin"), ready: true, sessionDismissed: false, campaignSeen: true }), false);
});
