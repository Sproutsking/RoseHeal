import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const scopes = new Set(["doctor", "lab", "pharmacy", "admin"]);
const clients = new Map();
const sharedStorageKey = "carelink-auth";

function migrateLegacySession(scope) {
  try {
    if (!window.localStorage.getItem(sharedStorageKey)) {
      const legacyScopes = [scope, ...[...scopes].filter((candidate) => candidate !== scope)];
      const legacySession = legacyScopes
        .map((legacyScope) => window.localStorage.getItem(`carelink-${legacyScope}-auth`))
        .find(Boolean);
      if (legacySession) window.localStorage.setItem(sharedStorageKey, legacySession);
    }
    for (const legacyScope of scopes) {
      window.localStorage.removeItem(`carelink-${legacyScope}-auth`);
    }
  } catch (error) {
    console.warn("Could not migrate the existing portal sign-in session:", error);
  }
}

export function getSupabaseClient(scope) {
  if (!url || !publishableKey || !scopes.has(scope)) return null;
  if (!clients.has(scope)) {
    migrateLegacySession(scope);
    clients.set(scope, createClient(url, publishableKey, {
      global: { headers: { "X-Client-Info": `roseheal-portal/${scope}` } },
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        storageKey: sharedStorageKey,
      },
    }));
  }
  return clients.get(scope);
}
