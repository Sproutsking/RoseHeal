import assert from "node:assert/strict";
import test from "node:test";
import {
  parseLabCatalogueCsv,
  parseMedicineCsv,
  prepareLabCatalogueImport,
  prepareMedicineImport,
} from "./catalogueCsv.js";

test("parses quoted medicine names, formatted prices, and blank optional prices", () => {
  const items = parseMedicineCsv('\uFEFFMedicine,Strength,Price\n"Vitamin, D","1000 IU","₦5,000"\nAmoxicillin,500 mg,');

  assert.deepEqual(items, [
    { drug: "Vitamin, D", strength: "1000 IU", price: 5000 },
    { drug: "Amoxicillin", strength: "500 mg", price: null },
  ]);
});

test("rejects malformed, duplicate, and invalid medicine rows rather than silently dropping them", () => {
  assert.throws(() => parseMedicineCsv("Medicine,Strength\nAmoxicillin,500 mg\namoxicillin, 500  mg"), /duplicate medicine/i);
  assert.throws(() => parseMedicineCsv('Medicine,Price\n"Amoxicillin,5000'), /unclosed quoted field/i);
  assert.throws(() => parseMedicineCsv("Medicine,Price\nAmoxicillin,250.50"), /whole number of naira/i);
  assert.throws(() => parseMedicineCsv("Medicine,Price\nAmoxicillin,not-a-price"), /price must be/i);
});

test("prepares exact medicine matches without changing availability or quantity", () => {
  const items = parseMedicineCsv("Medicine,Strength,Price\namoxicillin,500 mg,");
  const prepared = prepareMedicineImport(items, [{
    drug: "Amoxicillin",
    strength: "500  mg",
    price: 4200,
    active: false,
    qty: 1,
  }]);

  assert.deepEqual(prepared, [{
    drug: "Amoxicillin",
    strength: "500  mg",
    price: 4200,
    disposition: "update",
  }]);
  assert.equal(prepareMedicineImport([{ drug: "Amoxil", strength: "", price: null }], [])[0].disposition, "add");
});

test("rejects ambiguous existing medicine matches", () => {
  assert.throws(() => prepareMedicineImport(
    [{ drug: "Drug", strength: "", price: 100 }],
    [{ drug: "Drug", strength: "", price: 100 }, { drug: " drug ", strength: "", price: 200 }],
  ), /more than one existing medicine/i);
});

test("parses laboratory CSV and preserves blank optional settings for existing tests", () => {
  const items = parseLabCatalogueCsv('Test name,Price,Turnaround hours\n"Full blood, count",,24\nMalaria parasite,"₦1,500",');

  assert.deepEqual(items, [
    { test: "Full blood, count", price: null, hours: 24 },
    { test: "Malaria parasite", price: 1500, hours: null },
  ]);

  const prepared = prepareLabCatalogueImport(items.slice(0, 1), [{
    test: "Full blood, count",
    price: 2500,
    hrs: null,
    active: false,
  }]);
  assert.deepEqual(prepared, [{
    test: "Full blood, count",
    price: 2500,
    hours: 24,
    disposition: "update",
  }]);
  assert.deepEqual(prepareLabCatalogueImport(items.slice(1), [{
    test: "Malaria parasite",
    price: 800,
    hrs: 6,
    active: false,
  }]), [{
    test: "Malaria parasite",
    price: 1500,
    hours: 6,
    disposition: "update",
  }]);
});

test("rejects duplicate and invalid laboratory test entries", () => {
  assert.throws(() => parseLabCatalogueCsv("Test name\nCBC\n cbc "), /duplicate laboratory test/i);
  assert.throws(() => parseLabCatalogueCsv("Test,Turnaround hours\nCBC,0"), /positive whole number/i);
  assert.throws(() => parseLabCatalogueCsv("Test,Price\nCBC,not-a-price"), /price must be/i);
});

test("new laboratory entries receive defaults without importing availability", () => {
  assert.deepEqual(
    prepareLabCatalogueImport([{ test: "CBC", price: null, hours: null }], []),
    [{ test: "CBC", price: 0, hours: 1, disposition: "add" }],
  );
});
