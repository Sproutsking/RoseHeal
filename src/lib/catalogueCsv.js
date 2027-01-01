function parseRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let quoteClosed = false;
  const input = String(text).replace(/^\uFEFF/, "");

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
        quoteClosed = true;
      } else {
        field += character;
      }
    } else if (quoteClosed) {
      if (character === ",") {
        row.push(field.trim());
        field = "";
        quoteClosed = false;
      } else if (character === "\n" || character === "\r") {
        if (character === "\r" && input[index + 1] === "\n") index += 1;
        row.push(field.trim());
        if (row.some(Boolean)) rows.push(row);
        row = [];
        field = "";
        quoteClosed = false;
      } else if (!/\s/.test(character)) {
        throw new Error("The CSV has unexpected text after a quoted field.");
      }
    } else if (character === '"' && field.trim() === "") {
      field = "";
      quoted = true;
    } else if (character === '"') {
      throw new Error("The CSV has a quote inside an unquoted field.");
    } else if (character === ",") {
      row.push(field.trim());
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += character;
    }
  }

  if (quoted) throw new Error("The CSV has an unclosed quoted field.");
  row.push(field.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function findColumn(headings, accepted, label) {
  const matches = headings.flatMap((heading, index) => accepted.includes(heading) ? [index] : []);
  if (matches.length > 1) throw new Error(`The CSV has more than one ${label} column.`);
  return matches[0] ?? -1;
}

function priceValue(value, rowNumber) {
  const normalized = value.replace(/(?:₦|NGN|\s)/gi, "");
  if (!normalized) return null;
  const hasCommas = normalized.includes(",");
  const validNumber = hasCommas
    ? /^\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?$/.test(normalized)
    : /^\d+(?:\.\d{1,2})?$/.test(normalized);
  if (!validNumber) {
    throw new Error(`Row ${rowNumber}: price must be a non-negative number.`);
  }
  const price = Number(normalized.replace(/,/g, ""));
  if (!Number.isSafeInteger(price)) {
    throw new Error(`Row ${rowNumber}: price must be a whole number of naira.`);
  }
  return price;
}

function optionalHoursValue(value, rowNumber) {
  if (!value) return null;
  if (!/^\d+$/.test(value)) {
    throw new Error(`Row ${rowNumber}: turnaround hours must be a positive whole number.`);
  }
  const hours = Number(value);
  if (!Number.isSafeInteger(hours) || hours < 1) {
    throw new Error(`Row ${rowNumber}: turnaround hours must be a positive whole number.`);
  }
  return hours;
}

export function normalizeCatalogueName(value) {
  return String(value || "").trim().replace(/\s+/g, " ").toLowerCase();
}

function medicineKey(drug, strength) {
  return `${normalizeCatalogueName(drug)}\u0000${normalizeCatalogueName(strength)}`;
}

function assertUniqueImportItems(items, keyOf, label) {
  const seen = new Set();
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) {
      throw new Error(`The CSV contains duplicate ${label} entries. Remove duplicates before importing.`);
    }
    seen.add(key);
  }
}

function existingByKey(rows, keyOf, label) {
  const indexed = new Map();
  for (const row of rows) {
    const key = keyOf(row);
    indexed.set(key, [...(indexed.get(key) || []), row]);
  }
  for (const matches of indexed.values()) {
    if (matches.length > 1) {
      throw new Error(`More than one existing ${label} matches this CSV. Resolve the duplicate catalogue entries before importing.`);
    }
  }
  return indexed;
}

export function parseMedicineCsv(text) {
  const rows = parseRows(text);
  if (!rows.length) throw new Error("The CSV has no medicine rows.");

  const headings = rows[0].map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const drugColumn = findColumn(headings, ["drug", "medicine", "medicinename", "drugname"], "medicine name");
  const hasHeadings = drugColumn >= 0;
  const columns = hasHeadings
    ? {
      drug: drugColumn,
      strength: findColumn(headings, ["strength"], "strength"),
      price: findColumn(headings, ["price", "pricengn", "unitprice"], "price"),
    }
    : { drug: 0, strength: 1, price: 2 };
  const dataRows = hasHeadings ? rows.slice(1) : rows;
  if (dataRows.length > 5000) throw new Error("Import up to 5,000 medicine entries at a time.");

  const items = dataRows.map((row, index) => {
    const rowNumber = index + (hasHeadings ? 2 : 1);
    const drug = (row[columns.drug] || "").trim();
    const strength = columns.strength >= 0 ? (row[columns.strength] || "").trim() : "";
    const price = columns.price >= 0 ? priceValue(row[columns.price] || "", rowNumber) : null;
    if (!drug) throw new Error(`Row ${rowNumber}: medicine name is required.`);
    if (drug.length > 160 || strength.length > 100) {
      throw new Error(`Row ${rowNumber}: medicine name or strength is too long.`);
    }
    return { drug, strength, price };
  });

  if (!items.length) throw new Error("The CSV has no medicine rows.");
  assertUniqueImportItems(items, (item) => medicineKey(item.drug, item.strength), "medicine");
  return items;
}

export function parseLabCatalogueCsv(text) {
  const rows = parseRows(text);
  if (!rows.length) throw new Error("The CSV has no laboratory test rows.");

  const headings = rows[0].map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const testColumn = findColumn(headings, ["test", "testname", "labtest", "investigation"], "test name");
  const hasHeadings = testColumn >= 0;
  const columns = hasHeadings
    ? {
      test: testColumn,
      price: findColumn(headings, ["price", "pricengn", "unitprice"], "price"),
      hours: findColumn(headings, ["hours", "turnaround", "turnaroundhours"], "turnaround hours"),
    }
    : { test: 0, price: 1, hours: 2 };
  const dataRows = hasHeadings ? rows.slice(1) : rows;
  if (dataRows.length > 5000) throw new Error("Import up to 5,000 laboratory tests at a time.");

  const items = dataRows.map((row, index) => {
    const rowNumber = index + (hasHeadings ? 2 : 1);
    const test = (row[columns.test] || "").trim();
    const price = columns.price >= 0 ? priceValue(row[columns.price] || "", rowNumber) : null;
    const hours = columns.hours >= 0 ? optionalHoursValue(row[columns.hours] || "", rowNumber) : null;
    if (!test) throw new Error(`Row ${rowNumber}: test name is required.`);
    if (test.length > 200) throw new Error(`Row ${rowNumber}: test name is too long.`);
    return { test, price, hours };
  });

  if (!items.length) throw new Error("The CSV has no laboratory test rows.");
  assertUniqueImportItems(items, (item) => normalizeCatalogueName(item.test), "laboratory test");
  return items;
}

export function prepareMedicineImport(items, existingStock) {
  const existing = existingByKey(existingStock, (item) => medicineKey(item.drug, item.strength), "medicine");
  return items.map((item) => {
    const matches = existing.get(medicineKey(item.drug, item.strength)) || [];
    const match = matches[0];
    return {
      drug: match?.drug || item.drug.trim(),
      strength: match?.strength || item.strength.trim(),
      price: item.price ?? match?.price ?? 0,
      disposition: match ? "update" : "add",
    };
  });
}

export function prepareLabCatalogueImport(items, existingCatalogue) {
  const existing = existingByKey(existingCatalogue, (item) => normalizeCatalogueName(item.test), "laboratory test");
  return items.map((item) => {
    const match = (existing.get(normalizeCatalogueName(item.test)) || [])[0];
    return {
      test: match?.test || item.test.trim(),
      price: item.price ?? match?.price ?? 0,
      hours: item.hours === null ? (match ? match.hrs ?? null : 1) : item.hours,
      disposition: match ? "update" : "add",
    };
  });
}
