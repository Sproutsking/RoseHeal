const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const AVATAR_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

async function optimizeProfileAvatar(file) {
  if (typeof document === "undefined" || typeof URL === "undefined") return file;
  const sourceUrl = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("The profile photo could not be read."));
      element.src = sourceUrl;
    });
    const maxSize = 768;
    const scale = Math.min(1, maxSize / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d", { alpha: false });
    if (!context) throw new Error("The profile photo could not be processed.");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/webp", 0.92));
    if (!blob) throw new Error("The profile photo could not be optimized.");
    return new File([blob], "avatar.webp", { type: "image/webp" });
  } finally {
    URL.revokeObjectURL(sourceUrl);
  }
}

export async function uploadProfileAvatar(client, scope, userId, file) {
  const extension = AVATAR_TYPES.get(file?.type);
  if (!extension) throw new Error("Choose a JPEG, PNG, or WebP image.");
  if (file.size <= 0 || file.size > AVATAR_MAX_BYTES) {
    throw new Error("Profile photos must be smaller than 5 MB.");
  }
  const optimized = await optimizeProfileAvatar(file);
  const path = `${scope}/${userId}/avatar.${optimized.type === "image/webp" ? "webp" : extension}`;
  const { error } = await client.storage.from("profile-avatars").upload(path, optimized, {
    contentType: optimized.type,
    upsert: true,
  });
  if (error) throw error;
  return path;
}

export async function getProfileAvatarUrl(client, path) {
  if (!path) return "";
  const { data, error } = await client.storage.from("profile-avatars").createSignedUrl(path, 3600, {
    transform: { width: 512, height: 512, resize: "cover", quality: 92 },
  });
  if (error) throw error;
  return data.signedUrl;
}
