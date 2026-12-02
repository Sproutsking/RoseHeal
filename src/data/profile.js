const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const AVATAR_TYPES = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
]);

export async function uploadProfileAvatar(client, scope, userId, file) {
  const extension = AVATAR_TYPES.get(file?.type);
  if (!extension) throw new Error("Choose a JPEG, PNG, or WebP image.");
  if (file.size <= 0 || file.size > AVATAR_MAX_BYTES) {
    throw new Error("Profile photos must be smaller than 5 MB.");
  }
  const path = `${scope}/${userId}/avatar.${extension}`;
  const { error } = await client.storage.from("profile-avatars").upload(path, file, {
    contentType: file.type,
    upsert: true,
  });
  if (error) throw error;
  return path;
}

export async function getProfileAvatarUrl(client, path) {
  if (!path) return "";
  const { data, error } = await client.storage.from("profile-avatars").createSignedUrl(path, 3600);
  if (error) throw error;
  return data.signedUrl;
}
