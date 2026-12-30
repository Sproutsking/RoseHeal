const DB_NAME = "roseheal-workspace-cache";
const STORE_NAME = "workspaces";
const KEY_NAME = "roseheal.cache-key";
const AUTH_KEY = "carelink-auth";
const CORE_CACHE_PREFIX = "roseheal.core-cache.";

function base64ToBytes(value) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}

function bytesToBase64(bytes) {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary);
}

async function getCacheKey() {
  let raw = localStorage.getItem(KEY_NAME);
  if (!raw) {
    raw = bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));
    localStorage.setItem(KEY_NAME, raw);
  }
  return crypto.subtle.importKey("raw", base64ToBytes(raw), "AES-GCM", false, ["encrypt", "decrypt"]);
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function databaseRequest(mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const request = operation(store);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    transaction.oncomplete = () => database.close();
  });
}

export function readCachedAuthSession() {
  try {
    const session = JSON.parse(localStorage.getItem(AUTH_KEY) || "null");
    const user = session?.user;
    if (!user?.id || !session?.access_token || !session?.expires_at) return null;
    if (session.expires_at * 1000 <= Date.now()) return null;
    return session;
  } catch {
    return null;
  }
}

export function readCachedProfile(userId, role) {
  try {
    return JSON.parse(localStorage.getItem(`roseheal.profile-cache.${userId}.${role}`) || "null");
  } catch {
    return null;
  }
}

export function getCoreSectionGroup(role, sec) {
    if (role === "doctor") {
      if (["home", "cases", "rx", "patients"].includes(sec)) return "doctor-core";
      if (sec === "msgs") return "msgs";
      return "other";
    }
    if (role === "lab") {
      if (["home", "queue", "verify", "results"].includes(sec)) return "lab-orders";
      if (sec === "tests") return "lab-tests";
      if (sec === "msgs") return "msgs";
      return "other";
    }
    if (role === "pharmacy") {
      if (["home", "incoming", "done"].includes(sec)) return "pharmacy-rx";
      if (sec === "stock") return "stock";
      if (sec === "msgs") return "msgs";
      return "other";
    }
    return "other";
}

export function readCoreSectionCache(userId, role, sec) {
    try {
      const group = getCoreSectionGroup(role, sec);
      return JSON.parse(localStorage.getItem(`${CORE_CACHE_PREFIX}${userId}.${role}.${group}`) || "null");
    } catch {
      return null;
    }
}

export function writeCoreSectionCache(userId, role, sec, partial) {
    try {
      const group = getCoreSectionGroup(role, sec);
      const key = `${CORE_CACHE_PREFIX}${userId}.${role}.${group}`;
      const current = JSON.parse(localStorage.getItem(key) || "{}");
      localStorage.setItem(key, JSON.stringify({ ...current, ...partial }));
    } catch (error) {
      console.warn("Could not cache this RoseHeal core workspace section:", error);
    }
}

export function clearCoreSectionCache(userId, role) {
    try {
      const prefix = `${CORE_CACHE_PREFIX}${userId}.${role}.`;
      Object.keys(localStorage).forEach((key) => {
        if (key.startsWith(prefix)) localStorage.removeItem(key);
      });
    } catch (error) {
      console.warn("Could not clear this RoseHeal core workspace cache:", error);
  }
}

export function writeCachedProfile(userId, role, profile) {
  try {
    localStorage.setItem(`roseheal.profile-cache.${userId}.${role}`, JSON.stringify(profile));
  } catch (error) {
    console.warn("Could not cache this RoseHeal profile:", error);
  }
}

export function readCachedAdminContext(userId) {
  try {
    return JSON.parse(localStorage.getItem(`roseheal.admin-cache.${userId}`) || "null");
  } catch {
    return null;
  }
}

export function writeCachedAdminContext(userId, context) {
  try {
    localStorage.setItem(`roseheal.admin-cache.${userId}`, JSON.stringify(context));
  } catch (error) {
    console.warn("Could not cache this RoseHeal administrator context:", error);
  }
}

export async function readCachedWorkspace(userId, role) {
  try {
    const stored = await databaseRequest("readonly", (store) => store.get(`${userId}:${role}`));
    if (!stored?.iv || !stored?.data) return null;
    const key = await getCacheKey();
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64ToBytes(stored.iv) },
      key,
      base64ToBytes(stored.data),
    );
    return JSON.parse(new TextDecoder().decode(decrypted));
  } catch (error) {
    console.warn("Could not read the encrypted RoseHeal workspace cache:", error);
    return null;
  }
}

export async function writeCachedWorkspace(userId, role, workspace) {
  try {
    const key = await getCacheKey();
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(JSON.stringify(workspace)),
    );
    await databaseRequest("readwrite", (store) => store.put({
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(encrypted)),
    }, `${userId}:${role}`));
  } catch (error) {
    console.warn("Could not encrypt this RoseHeal workspace cache:", error);
  }
}
