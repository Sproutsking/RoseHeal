import assert from "node:assert/strict";
import test from "node:test";
import {
  authReturnPathForRole,
  rememberAuthReturnPath,
  restoreAuthReturnUrl,
} from "./authRedirect.js";

function createStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.get(key) ?? null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); },
  };
}

test("maps each account role to its portal callback route", () => {
  assert.equal(authReturnPathForRole("doctor"), "/doctors");
  assert.equal(authReturnPathForRole("doctor", "123e4567-e89b-12d3-a456-426614174000"), "/doctors?ref=123e4567-e89b-12d3-a456-426614174000");
  assert.equal(authReturnPathForRole("doctor", "https://example.com"), "/doctors");
  assert.equal(authReturnPathForRole("lab"), "/partners?role=lab");
  assert.equal(authReturnPathForRole("pharmacy"), "/partners?role=pharmacy");
  assert.equal(authReturnPathForRole("admin"), "/admin");
  assert.throws(() => authReturnPathForRole("unknown"), /Cannot determine/);
});

test("restores a root auth callback to the remembered portal and preserves its token fragment", () => {
  const storage = createStorage();
  rememberAuthReturnPath("/doctors", storage, 1000);

  assert.equal(restoreAuthReturnUrl({
    origin: "https://albanydemo.vercel.app",
    pathname: "/",
    search: "",
    hash: "#access_token=example&token_type=bearer",
  }, storage, 2000), "/doctors#access_token=example&token_type=bearer");
});

test("restores an OAuth callback while preserving the authorization code", () => {
  const storage = createStorage();
  rememberAuthReturnPath("/partners?role=lab", storage, 1000);

  assert.equal(restoreAuthReturnUrl({
    origin: "https://albanydemo.vercel.app",
    pathname: "/",
    search: "?code=example-code",
    hash: "",
  }, storage, 2000), "/partners?role=lab&code=example-code");
});

test("preserves an invited doctor's referral code through the OAuth callback", () => {
  const storage = createStorage();
  const returnPath = authReturnPathForRole("doctor", "123e4567-e89b-12d3-a456-426614174000");
  rememberAuthReturnPath(returnPath, storage, 1000);

  assert.equal(restoreAuthReturnUrl({
    origin: "https://albanydemo.vercel.app",
    pathname: "/",
    search: "?code=example-code",
    hash: "",
  }, storage, 2000), "/doctors?ref=123e4567-e89b-12d3-a456-426614174000&code=example-code");
});

test("does not restore unrelated visits or expired return routes", () => {
  const storage = createStorage();
  rememberAuthReturnPath("/admin", storage, 1000);

  assert.equal(restoreAuthReturnUrl({
    origin: "https://albanydemo.vercel.app",
    pathname: "/",
    search: "",
    hash: "",
  }, storage, 2000), null);
  assert.equal(restoreAuthReturnUrl({
    origin: "https://albanydemo.vercel.app",
    pathname: "/",
    search: "",
    hash: "#access_token=example",
  }, storage, 1000 + 30 * 60 * 1000 + 1), null);
});
