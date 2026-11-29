import { partitionStudioDocument } from './studio-document.mjs';

const orderedKinds = new Set(['product', 'category', 'campaign', 'hero', 'home_block', 'article']);
const keyFor = entry => JSON.stringify([entry.kind, entry.key]);
const stableJson = value => {
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
};

function keepPositions(entries, previous) {
  const existing = entries.map((entry, index) => ({ index, row: previous.get(keyFor(entry)) })).filter(item => item.row);
  if (!existing.length) return;
  let lastIndex = -1;
  let lastPosition = existing[0].row.position - 1024 * (existing[0].index + 1);
  for (const { index, row } of existing) {
    const step = Math.floor((row.position - lastPosition) / (index - lastIndex));
    if (step < 1) {
      entries.forEach((entry, position) => { entry.position = position * 1024; });
      return;
    }
    for (let indexOfNew = lastIndex + 1; indexOfNew < index; indexOfNew++) {
      entries[indexOfNew].position = lastPosition + step * (indexOfNew - lastIndex);
    }
    entries[index].position = row.position;
    lastIndex = index;
    lastPosition = row.position;
  }
  for (let index = lastIndex + 1; index < entries.length; index++) entries[index].position = lastPosition + (index - lastIndex) * 1024;
}

export async function changesFromStudioDocument(document, entries) {
  const previous = new Map(entries.map(entry => [keyFor(entry), entry]));
  const desired = await partitionStudioDocument(document);
  for (const [kind, rows] of Map.groupBy(desired, entry => entry.kind)) {
    if (orderedKinds.has(kind)) keepPositions(rows, previous);
  }

  const changed = [];
  for (const target of desired) {
    const key = keyFor(target);
    const old = previous.get(key);
    previous.delete(key);
    if (old && !orderedKinds.has(target.kind)) target.position = old.position;
    if (!old || old.position !== target.position || stableJson(old.content) !== stableJson(target.content)) {
      changed.push({ ...target, expected_revision: old?.revision ?? 0 });
    }
  }
  for (const { kind, key, position, revision } of previous.values()) {
    changed.push({ kind, key, position, expected_revision: revision, content: null });
  }
  return changed;
}
