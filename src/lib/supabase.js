import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const scopes = new Set(["doctor", "lab", "pharmacy", "admin"]);
const clients = new Map();

export function getSupabaseClient(scope) {
  if (!url || !publishableKey || !scopes.has(scope)) return null;
  if (!clients.has(scope)) {
    clients.set(scope, createClient(url, publishableKey, {
      auth: {
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true,
        storageKey: `carelink-${scope}-auth`,
      },
    }));
  }
  return clients.get(scope);
}
