const RETURN_PATH_KEY = "carelink.auth.return_path";
const RETURN_PATH_TTL_MS = 30 * 60 * 1000;
const ALLOWED_RETURN_PATHS = new Set([
  "/doctors",
  "/partners?role=lab",
  "/partners?role=pharmacy",
  "/admin",
]);
const DOCTOR_REFERRAL_PATH = /^\/doctors\?ref=[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const AUTH_QUERY_KEYS = ["code", "error", "error_description", "error_code", "token_hash", "type"];

function isAllowedReturnPath(path) {
  return ALLOWED_RETURN_PATHS.has(path) || DOCTOR_REFERRAL_PATH.test(path);
}

export function authReturnPathForRole(role, referralCode = null) {
  if (role === "doctor") {
    return DOCTOR_REFERRAL_PATH.test(`/doctors?ref=${referralCode}`)
      ? `/doctors?ref=${referralCode}`
      : "/doctors";
  }
  if (role === "lab" || role === "pharmacy") return `/partners?role=${role}`;
  if (role === "admin") return "/admin";
  throw new Error("Cannot determine the RoseHeal sign-in return path.");
}

export function rememberAuthReturnPath(path, storage = window.localStorage, now = Date.now()) {
  if (!isAllowedReturnPath(path)) throw new Error("The requested RoseHeal sign-in return path is invalid.");
  storage.setItem(RETURN_PATH_KEY, JSON.stringify({ path, expiresAt: now + RETURN_PATH_TTL_MS }));
}

export function clearAuthReturnPath(storage = window.localStorage) {
  storage.removeItem(RETURN_PATH_KEY);
}

export function restoreAuthReturnUrl(location, storage = window.localStorage, now = Date.now()) {
  if (location.pathname !== "/") return null;

  const hash = new URLSearchParams(location.hash.startsWith("#") ? location.hash.slice(1) : location.hash);
  const query = new URLSearchParams(location.search);
  const hasAuthResponse = hash.has("access_token")
    || hash.has("refresh_token")
    || hash.has("error")
    || query.has("code")
    || query.has("error");
  if (!hasAuthResponse) return null;

  const saved = storage.getItem(RETURN_PATH_KEY);
  if (!saved) return null;
  let destination;
  try {
    destination = JSON.parse(saved);
  } catch {
    storage.removeItem(RETURN_PATH_KEY);
    return null;
  }
  if (!destination
    || typeof destination !== "object"
    || !isAllowedReturnPath(destination.path)
    || !Number.isFinite(destination.expiresAt)
    || destination.expiresAt < now) {
    storage.removeItem(RETURN_PATH_KEY);
    return null;
  }

  const target = new URL(destination.path, location.origin);
  for (const key of AUTH_QUERY_KEYS) {
    if (!target.searchParams.has(key) && query.has(key)) {
      target.searchParams.set(key, query.get(key));
    }
  }
  return `${target.pathname}${target.search}${location.hash}`;
}
