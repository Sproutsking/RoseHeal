const IMAGE_NAME = /\.(?:jpe?g|png|webp)$/i;

export function isImageAttachment(attachment = {}) {
  const contentType = String(attachment.file?.type || attachment.contentType || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  return contentType.startsWith("image/") || IMAGE_NAME.test(attachment.name || "");
}
