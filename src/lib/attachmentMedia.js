const IMAGE_NAME = /\.(?:jpe?g|png|webp)$/i;

export function isImageAttachment(attachment = {}) {
  const contentType = String(attachment.file?.type || attachment.contentType || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  return contentType.startsWith("image/") || IMAGE_NAME.test(attachment.name || "");
}

export function attachmentErrorMessage(error) {
  const message = typeof error?.message === "string" ? error.message : "";
  if (/object not found/i.test(message)) {
    return "RoseHeal could not find or access this file in secure storage. Ask the sender to confirm it is still stored; if it is missing, they must reattach the original.";
  }
  return message || "RoseHeal could not refresh the secure file link. Reload the workspace and try again.";
}
