const PAIRING_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SECRET = /^[A-Za-z0-9_-]{40,50}$/;

export function createQrSecret() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return globalThis.btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function hashQrSecret(secret) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function parseQrSignInPayload(raw) {
  let payload;
  try {
    payload = JSON.parse(raw);
  } catch {
    throw new Error("That QR code is not a RoseHeal sign-in request.");
  }
  if (!payload || payload.version !== 1
    || !PAIRING_ID.test(payload.pairing_id || "")
    || !SECRET.test(payload.approval_secret || "")) {
    throw new Error("That QR code is incomplete or invalid.");
  }
  return {
    version: payload.version,
    pairing_id: payload.pairing_id,
    approval_secret: payload.approval_secret,
  };
}

export function getDeviceName(userAgent = globalThis.navigator?.userAgent || "", platform = globalThis.navigator?.userAgentData?.platform || globalThis.navigator?.platform || "") {
  const browser = /Edg\//.test(userAgent) ? "Edge"
    : /Chrome\//.test(userAgent) ? "Chrome"
      : /Firefox\//.test(userAgent) ? "Firefox"
        : /Safari\//.test(userAgent) ? "Safari"
          : "Browser";
  const system = /iPhone|iPad/.test(userAgent) ? "iPhone or iPad"
    : /Android/.test(userAgent) ? "Android"
      : /Mac/.test(platform) || /Mac OS/.test(userAgent) ? "Mac"
        : /Win/.test(platform) || /Windows/.test(userAgent) ? "Windows"
          : /Linux/.test(platform) || /Linux/.test(userAgent) ? "Linux"
            : "device";
  return `${browser} on ${system}`;
}
