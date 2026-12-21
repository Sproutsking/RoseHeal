function parseRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  const input = text.replace(/^\uFEFF/, "");

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character === '"' && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (character === '"') {
        quoted = false;
      } else {
        field += character;
      }
    } else if (character === '"' && field.length === 0) {
      quoted = true;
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

function priceValue(value, rowNumber) {
  const normalized = value.replace(/(?:₦|NGN|,|\s)/gi, "");
  if (!normalized) return 0;
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) {
    throw new Error(`Row ${rowNumber}: price must be a non-negative number.`);
  }
  const price = Number(normalized);
  if (!Number.isSafeInteger(price)) {
    throw new Error(`Row ${rowNumber}: price must be a whole number of naira.`);
  }
  return price;
}

export function parseMedicineCsv(text) {
  const rows = parseRows(text);
  if (!rows.length) throw new Error("The CSV has no medicine rows.");

  const headings = rows[0].map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const drugColumn = headings.findIndex((value) => ["drug", "medicine", "medicinename", "drugname"].includes(value));
  const hasHeadings = drugColumn >= 0;
  const columns = hasHeadings
    ? {
      drug: drugColumn,
      strength: headings.findIndex((value) => value === "strength"),
      price: headings.findIndex((value) => ["price", "pricengn", "unitprice"].includes(value)),
    }
    : { drug: 0, strength: 1, price: 2 };
  const dataRows = hasHeadings ? rows.slice(1) : rows;
  const items = new Map();

  dataRows.forEach((row, index) => {
    const rowNumber = index + (hasHeadings ? 2 : 1);
    const drug = (row[columns.drug] || "").trim();
    const strength = columns.strength >= 0 ? (row[columns.strength] || "").trim() : "";
    const price = columns.price >= 0 ? priceValue(row[columns.price] || "", rowNumber) : 0;
    if (!drug) throw new Error(`Row ${rowNumber}: medicine name is required.`);
    if (drug.length > 160 || strength.length > 100) {
      throw new Error(`Row ${rowNumber}: medicine name or strength is too long.`);
    }
    const key = `${drug.toLocaleLowerCase()}\u0000${strength.toLocaleLowerCase()}`;
    items.set(key, { drug, strength, price });
  });

  if (!items.size) throw new Error("The CSV has no medicine rows.");
  return [...items.values()];
}
