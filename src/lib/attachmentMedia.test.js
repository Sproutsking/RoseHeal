import assert from "node:assert/strict";
import test from "node:test";
import { isImageAttachment } from "./attachmentMedia.js";

test("recognizes image MIME types regardless of case or parameters", () => {
  assert.equal(isImageAttachment({ contentType: "Image/JPEG; charset=binary" }), true);
});

test("recognizes legacy image filenames when MIME metadata is missing", () => {
  assert.equal(isImageAttachment({ name: "prescription.JPG" }), true);
});

test("does not treat documents as images", () => {
  assert.equal(isImageAttachment({ name: "prescription.pdf", contentType: "application/pdf" }), false);
});
