const memorySeen = new Map();
const memoryOnly = new Set();
const storagePrefix = "roseheal.workflow-seen.v1.";

function seenKey(scope) {
  return `${storagePrefix}${encodeURIComponent(scope)}`;
}

function marker(record) {
  return `${record.status}:${record.id}`;
}

function readSeen(key, storage) {
  if (memoryOnly.has(key)) return memorySeen.get(key) || new Set();
  if (!storage) {
    memoryOnly.add(key);
    return memorySeen.get(key) || new Set();
  }
  try {
    const raw = storage.getItem(key);
    if (raw === null) return memorySeen.get(key) || new Set();
    const values = JSON.parse(raw);
    if (!Array.isArray(values) || values.some((value) => typeof value !== "string")) {
      throw new Error("Saved workflow badge read state is invalid.");
    }
    const result = new Set(values);
    memorySeen.set(key, result);
    return result;
  } catch (error) {
    console.error("Could not read workflow badge state:", error);
    return memorySeen.get(key) || new Set();
  }
}

function writeSeen(key, seen, storage) {
  memorySeen.set(key, seen);
  if (!storage) {
    memoryOnly.add(key);
    return;
  }
  try {
    storage.setItem(key, JSON.stringify([...seen]));
  } catch (error) {
    memoryOnly.add(key);
    console.error("Could not save workflow badge state:", error);
  }
}

function getStorage() {
  try {
    return globalThis.localStorage || null;
  } catch (error) {
    console.error("Could not access workflow badge storage:", error);
    return null;
  }
}

export function countUnseenWorkflowRecords(records, scope, statuses, storage = getStorage()) {
  const statusSet = new Set(statuses);
  const matching = records.filter((record) => statusSet.has(record.status));
  if (!scope) return matching.length;
  const key = seenKey(scope);
  const seen = readSeen(key, storage);
  return matching.filter((record) => !seen.has(marker(record))).length;
}

export function markWorkflowRecordsSeen(records, scope, statuses, storage = getStorage()) {
  if (!scope) return false;
  const key = seenKey(scope);
  const validMarkers = new Set(records.map(marker));
  const previousSeen = readSeen(key, storage);
  const seen = new Set([...previousSeen].filter((value) => validMarkers.has(value)));
  for (const record of records) {
    if (statuses.includes(record.status)) seen.add(marker(record));
  }
  const changed = seen.size !== previousSeen.size || [...seen].some((value) => !previousSeen.has(value));
  if (changed) writeSeen(key, seen, storage);
  return changed;
}
