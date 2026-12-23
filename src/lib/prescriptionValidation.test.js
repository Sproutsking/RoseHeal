import assert from "node:assert/strict";
import test from "node:test";
import { canSendPrescription } from "./prescriptionValidation.js";

const completeItem = { drug: "Medicine", dose: "1 tablet", route: "Oral (PO)", frequency: "Once daily (OD)" };

test("allows a prescription attachment to replace structured medication details", () => {
  assert.equal(canSendPrescription({
    patientSelected: true,
    items: [{ drug: "", dose: "", route: "", frequency: "" }],
    attachmentOnly: true,
    attachmentCount: 1,
  }), true);
});

test("requires a patient and an attachment in attachment-only mode", () => {
  const request = {
    patientSelected: true,
    items: [],
    attachmentOnly: true,
    attachmentCount: 0,
  };
  assert.equal(canSendPrescription(request), false);
  assert.equal(canSendPrescription({ ...request, attachmentCount: 1, patientSelected: false }), false);
});

test("requires complete directions when sending a typed prescription", () => {
  assert.equal(canSendPrescription({
    patientSelected: true,
    items: [completeItem],
    attachmentOnly: false,
    attachmentCount: 0,
  }), true);
  assert.equal(canSendPrescription({
    patientSelected: true,
    items: [{ ...completeItem, route: "" }],
    attachmentOnly: false,
    attachmentCount: 0,
  }), false);
});
