import assert from "node:assert/strict";
import test from "node:test";
import { attachmentErrorMessage, isImageAttachment } from "./attachmentMedia.js";

test("recognizes image MIME types regardless of case or parameters", () => {
  assert.equal(isImageAttachment({ contentType: "Image/JPEG; charset=binary" }), true);
});

test("recognizes legacy image filenames when MIME metadata is missing", () => {
  assert.equal(isImageAttachment({ name: "prescription.JPG" }), true);
});

test("does not treat documents as images", () => {
  assert.equal(isImageAttachment({ name: "prescription.pdf", contentType: "application/pdf" }), false);
});

test("explains that an inaccessible storage object needs to be confirmed or reattached", () => {
  const message = attachmentErrorMessage(new Error("Object not found"));
  assert.match(message, /could not find or access this file/i);
  assert.match(message, /if it is missing, they must reattach the original/i);
});

test("preserves actionable secure-link failures without hiding provider errors", () => {
  assert.equal(attachmentErrorMessage(new Error("Permission denied")), "Permission denied");
  assert.match(attachmentErrorMessage(null), /reload the workspace and try again/i);
});
