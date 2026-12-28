import { TextDecoder } from "node:util";
import { fail } from "./errors.js";
import { isSha256, sha256 } from "./hash.js";

export const SCHEMA_VERSION = 1;
export const MAX_SNAPSHOT_BYTES = 10 * 1024 * 1024;
export const MAX_BUNDLE_BYTES = 64 * 1024 * 1024;
export const MAX_QUOTE_CHARACTERS = 4000;
export const MAX_STATEMENT_CHARACTERS = 2000;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MEDIA_TYPE_PATTERN = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/;
const SELECTOR_KEYS = new Set(["type", "exact", "prefix", "suffix", "startByte", "endByte"]);
const WORKSPACE_KEYS = new Set(["schemaVersion", "id", "name", "createdAt"]);
const FILE_SOURCE_KEYS = new Set(["type", "label", "relativePath"]);
const HTTP_SOURCE_KEYS = new Set(["type", "label", "requestedUrl", "finalUrl", "status"]);
const UPLOAD_SOURCE_KEYS = new Set(["type", "label"]);
const SNAPSHOT_KEYS = new Set(["schemaVersion", "id", "capturedAt", "mediaType", "byteLength", "sha256", "source"]);
const CLAIM_KEYS = new Set(["schemaVersion", "id", "statement", "createdAt", "evidence"]);
const EVIDENCE_KEYS = new Set(["snapshotId", "selector"]);

function plainObject(value, path) {
  if (value === null || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    fail("INVALID_DATA", `${path} must be an object.`);
  }
  return value;
}

function exactKeys(value, allowed, path) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) fail("INVALID_DATA", `${path}.${key} is not a supported field.`);
  }
}

function exceedsCharacterLimit(value, maximum) {
  let length = 0;
  for (const _character of value) {
    length += 1;
    if (length > maximum) return true;
  }
  return false;
}

function nonEmptyString(value, path, maximum = 10_000) {
  if (typeof value !== "string" || value.trim() === "" || exceedsCharacterLimit(value, maximum)) {
    fail("INVALID_DATA", `${path} must be a non-empty string of at most ${maximum} characters.`);
  }
  return value;
}

function timestamp(value, path) {
  if (typeof value !== "string" || Number.isNaN(Date.parse(value)) || new Date(value).toISOString() !== value) {
    fail("INVALID_DATA", `${path} must be an ISO 8601 UTC timestamp.`);
  }
  return value;
}

function uuid(value, path) {
  if (typeof value !== "string" || !UUID_PATTERN.test(value)) fail("INVALID_DATA", `${path} must be a UUID.`);
  return value;
}

function integer(value, path, minimum = 0, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    fail("INVALID_DATA", `${path} must be an integer from ${minimum} through ${maximum}.`);
  }
  return value;
}

export function decodeUtf8(bytes, label = "snapshot") {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("INVALID_UTF8", `${label} is not valid UTF-8 text.`);
  }
}

function contextBefore(text, index, count = 32) {
  // Each Unicode code point takes at most two UTF-16 code units.
  const window = text.slice(Math.max(0, index - 2 * count), index);
  return [...window].slice(-count).join("");
}

function contextAfter(text, index, count = 32) {
  const window = text.slice(index, index + 2 * count);
  return [...window].slice(0, count).join("");
}

function byteOrderMarkLength(bytes) {
  return bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
}

export function createTextSelector(bytes, exact) {
  nonEmptyString(exact, "quote", MAX_QUOTE_CHARACTERS);
  return selectQuote(bytes, decodeUtf8(bytes), exact);
}

function selectQuote(bytes, text, exact) {
  const start = text.indexOf(exact);
  if (start === -1) fail("QUOTE_NOT_FOUND", "The exact quote does not occur in the snapshot.");
  if (text.indexOf(exact, start + 1) !== -1) {
    fail("QUOTE_AMBIGUOUS", "The exact quote occurs more than once; include more surrounding text.");
  }
  const startByte = byteOrderMarkLength(bytes) + Buffer.byteLength(text.slice(0, start), "utf8");
  return {
    type: "TextQuoteSelector",
    exact,
    prefix: contextBefore(text, start),
    suffix: contextAfter(text, start + exact.length),
    startByte,
    endByte: startByte + Buffer.byteLength(exact, "utf8"),
  };
}

export function validateTextSelector(value, path = "selector") {
  const selector = plainObject(value, path);
  exactKeys(selector, SELECTOR_KEYS, path);
  if (selector.type !== "TextQuoteSelector") fail("INVALID_DATA", `${path}.type must equal TextQuoteSelector.`);
  nonEmptyString(selector.exact, `${path}.exact`, MAX_QUOTE_CHARACTERS);
  if (typeof selector.prefix !== "string" || exceedsCharacterLimit(selector.prefix, 32)) fail("INVALID_DATA", `${path}.prefix is invalid.`);
  if (typeof selector.suffix !== "string" || exceedsCharacterLimit(selector.suffix, 32)) fail("INVALID_DATA", `${path}.suffix is invalid.`);
  integer(selector.startByte, `${path}.startByte`);
  integer(selector.endByte, `${path}.endByte`, selector.startByte + 1);
  return selector;
}

export function verifyTextSelector(bytes, selector) {
  return verifyTextSelectors(bytes, [selector]);
}

export function verifyTextSelectors(bytes, selectors) {
  const checks = [...selectors].map((selector) => ({ selector }));
  if (checks.length === 0) return true;
  const text = decodeUtf8(bytes);
  const patterns = new Map();
  for (const check of checks) {
    try {
      validateSelectedBytes(bytes, check.selector);
      if (!patterns.has(check.selector.exact)) patterns.set(check.selector.exact, patterns.size);
    } catch (error) {
      check.error = error;
    }
  }
  const occurrences = findQuoteOccurrences(text, patterns);
  const starts = new Set(occurrences.map((matches) => matches[0]).filter((start) => start !== undefined));
  const offsets = utf8Offsets(text, starts);
  for (const check of checks) {
    if (check.error) throw check.error;
    verifyQuote(bytes, text, check.selector, occurrences[patterns.get(check.selector.exact)], offsets);
  }
  return true;
}

function validateSelectedBytes(bytes, selector) {
  validateTextSelector(selector);
  if (selector.endByte > bytes.length) fail("SELECTOR_MISMATCH", "Evidence byte offsets exceed the snapshot size.");
  // An embedded U+FEFF at the start of a quote is part of its text.
  const selected = bytes.subarray(selector.startByte, selector.endByte);
  if (!Buffer.from(selector.exact, "utf8").equals(selected)) fail("SELECTOR_MISMATCH", "Evidence bytes no longer match the exact quote.");
}

function verifyQuote(bytes, text, selector, starts, offsets) {
  if (!starts || starts.length === 0) fail("QUOTE_NOT_FOUND", "The exact quote does not occur in the snapshot.");
  if (starts.length > 1) fail("QUOTE_AMBIGUOUS", "The exact quote occurs more than once; include more surrounding text.");
  const start = starts[0];
  const startByte = byteOrderMarkLength(bytes) + offsets.get(start);
  const rebuilt = {
    type: "TextQuoteSelector",
    exact: selector.exact,
    prefix: contextBefore(text, start),
    suffix: contextAfter(text, start + selector.exact.length),
    startByte,
    endByte: startByte + Buffer.byteLength(selector.exact, "utf8"),
  };
  for (const key of ["prefix", "suffix", "startByte", "endByte"]) {
    if (rebuilt[key] !== selector[key]) fail("SELECTOR_MISMATCH", `Evidence ${key} no longer matches the snapshot.`);
  }
}

function findQuoteOccurrences(text, patterns) {
  const results = Array.from({ length: patterns.size }, () => []);
  if (patterns.size === 0) return results;
  // Native substring search wins for ordinary claims. The automaton pays off
  // when a review attaches many different quotes to the same large snapshot.
  if (patterns.size < 64) {
    for (const [pattern, id] of patterns) {
      const first = text.indexOf(pattern);
      if (first === -1) continue;
      results[id].push(first);
      const second = text.indexOf(pattern, first + 1);
      if (second !== -1) results[id].push(second);
    }
    return results;
  }
  // Each new code unit creates at most one trie node. Bound the working
  // set even when most of a workspace consists of unrelated long quotes.
  const maxUnits = 65536;
  let batch = [];
  let units = 0;
  for (const entry of patterns) {
    if (units + entry[0].length > maxUnits) {
      matchBatch(text, batch, results);
      batch = [];
      units = 0;
    }
    batch.push(entry);
    units += entry[0].length;
  }
  matchBatch(text, batch, results);
  return results;
}

function matchBatch(text, batch, results) {
  const nodes = [];
  const terminals = [];
  function addNode() {
    nodes.push({ transitions: new Map(), failure: 0, first: Infinity, last: -1 });
    return nodes.length - 1;
  }
  addNode();
  for (const [pattern, id] of batch) {
    let state = 0;
    for (let index = 0; index < pattern.length; index += 1) {
      const unit = pattern.charCodeAt(index);
      let next = nodes[state].transitions.get(unit);
      if (next === undefined) {
        next = addNode();
        nodes[state].transitions.set(unit, next);
      }
      state = next;
    }
    terminals.push({ state, id, length: pattern.length });
  }
  const queue = [...nodes[0].transitions.values()];
  for (let head = 0; head < queue.length; head += 1) {
    const node = nodes[queue[head]];
    for (const [unit, child] of node.transitions) {
      let fallback = node.failure;
      while (fallback !== 0 && !nodes[fallback].transitions.has(unit)) fallback = nodes[fallback].failure;
      nodes[child].failure = nodes[fallback].transitions.get(unit) ?? 0;
      queue.push(child);
    }
  }
  let state = 0;
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index);
    while (state !== 0 && !nodes[state].transitions.has(unit)) state = nodes[state].failure;
    state = nodes[state].transitions.get(unit) ?? 0;
    if (state === 0) continue;
    const node = nodes[state];
    if (node.last < 0) node.first = index;
    node.last = index;
  }
  // Each match is also a match for all its suffixes. Propagate endpoints
  // once per node instead of enumerating every suffix at every position.
  for (let i = queue.length - 1; i >= 0; i -= 1) {
    const node = nodes[queue[i]];
    if (node.last < 0 || node.failure === 0) continue;
    const suffix = nodes[node.failure];
    suffix.first = Math.min(suffix.first, node.first);
    suffix.last = Math.max(suffix.last, node.last);
  }
  for (const { state: terminal, id, length } of terminals) {
    const { first, last } = nodes[terminal];
    if (last < 0) continue;
    results[id].push(first - length + 1);
    if (first !== last) results[id].push(last - length + 1);
  }
}

function utf8Offsets(text, requested) {
  const offsets = new Map();
  let previous = 0;
  let bytes = 0;
  for (const index of [...requested].sort((a, b) => a - b)) {
    // Never cut a surrogate pair in two when advancing the byte cursor.
    const unit = text.charCodeAt(index);
    const boundary = unit >= 0xdc00 && unit <= 0xdfff ? index - 1 : index;
    bytes += Buffer.byteLength(text.slice(previous, boundary), "utf8");
    offsets.set(index, bytes + (index === boundary ? 0 : 3));
    previous = boundary;
  }
  return offsets;
}

export function validateWorkspace(value) {
  const workspace = plainObject(value, "workspace");
  exactKeys(workspace, WORKSPACE_KEYS, "workspace");
  if (workspace.schemaVersion !== SCHEMA_VERSION) fail("UNSUPPORTED_SCHEMA", `workspace.schemaVersion must equal ${SCHEMA_VERSION}.`);
  uuid(workspace.id, "workspace.id");
  nonEmptyString(workspace.name, "workspace.name", 120);
  timestamp(workspace.createdAt, "workspace.createdAt");
  return workspace;
}

function validateSource(value, path) {
  const source = plainObject(value, path);
  if (!["file", "upload", "http"].includes(source.type)) fail("INVALID_DATA", `${path}.type is unsupported.`);
  const allowed = source.type === "file"
    ? FILE_SOURCE_KEYS
    : source.type === "http"
      ? HTTP_SOURCE_KEYS
      : UPLOAD_SOURCE_KEYS;
  exactKeys(source, allowed, path);
  nonEmptyString(source.label, `${path}.label`, 500);
  if (source.type === "http") {
    nonEmptyString(source.requestedUrl, `${path}.requestedUrl`, 2048);
    nonEmptyString(source.finalUrl, `${path}.finalUrl`, 2048);
    integer(source.status, `${path}.status`, 200, 299);
  }
  if (source.type === "file" && source.relativePath !== undefined) {
    nonEmptyString(source.relativePath, `${path}.relativePath`, 1024);
  }
  return source;
}

export function validateSnapshot(value, path = "snapshot") {
  const snapshot = plainObject(value, path);
  exactKeys(snapshot, SNAPSHOT_KEYS, path);
  if (snapshot.schemaVersion !== SCHEMA_VERSION) fail("UNSUPPORTED_SCHEMA", `${path}.schemaVersion must equal ${SCHEMA_VERSION}.`);
  uuid(snapshot.id, `${path}.id`);
  timestamp(snapshot.capturedAt, `${path}.capturedAt`);
  if (typeof snapshot.mediaType !== "string" || !MEDIA_TYPE_PATTERN.test(snapshot.mediaType)) fail("INVALID_DATA", `${path}.mediaType is invalid.`);
  integer(snapshot.byteLength, `${path}.byteLength`, 0, MAX_SNAPSHOT_BYTES);
  if (!isSha256(snapshot.sha256)) fail("INVALID_DATA", `${path}.sha256 is invalid.`);
  validateSource(snapshot.source, `${path}.source`);
  return snapshot;
}

export function validateClaim(value, path = "claim") {
  const claim = plainObject(value, path);
  exactKeys(claim, CLAIM_KEYS, path);
  if (claim.schemaVersion !== SCHEMA_VERSION) fail("UNSUPPORTED_SCHEMA", `${path}.schemaVersion must equal ${SCHEMA_VERSION}.`);
  uuid(claim.id, `${path}.id`);
  nonEmptyString(claim.statement, `${path}.statement`, MAX_STATEMENT_CHARACTERS);
  timestamp(claim.createdAt, `${path}.createdAt`);
  if (!Array.isArray(claim.evidence) || claim.evidence.length === 0 || claim.evidence.length > 100) {
    fail("INVALID_DATA", `${path}.evidence must contain from 1 through 100 links.`);
  }
  claim.evidence.forEach((link, index) => {
    plainObject(link, `${path}.evidence[${index}]`);
    exactKeys(link, EVIDENCE_KEYS, `${path}.evidence[${index}]`);
    uuid(link.snapshotId, `${path}.evidence[${index}].snapshotId`);
    validateTextSelector(link.selector, `${path}.evidence[${index}].selector`);
  });
  return claim;
}

// A verified object can back several captures, each with its own recorded size.
export function validateSnapshotLength(snapshot, bytes) {
  if (bytes.length !== snapshot.byteLength) fail("OBJECT_SIZE_MISMATCH", `Snapshot ${snapshot.id} has an unexpected byte length.`);
}

export function validateSnapshotBytes(snapshot, bytes) {
  validateSnapshot(snapshot);
  validateSnapshotLength(snapshot, bytes);
  if (sha256(bytes) !== snapshot.sha256) fail("OBJECT_HASH_MISMATCH", `Snapshot ${snapshot.id} failed SHA-256 verification.`);
  return true;
}

export function validateCollections(snapshots, claims) {
  if (!Array.isArray(snapshots)) fail("INVALID_DATA", "snapshots must be an array.");
  if (!Array.isArray(claims)) fail("INVALID_DATA", "claims must be an array.");
  const snapshotIds = new Set();
  snapshots.forEach((item, index) => {
    validateSnapshot(item, `snapshots[${index}]`);
    if (snapshotIds.has(item.id)) fail("DUPLICATE_ID", `Duplicate snapshot id ${item.id}.`);
    snapshotIds.add(item.id);
  });
  const claimIds = new Set();
  claims.forEach((item, index) => {
    validateClaim(item, `claims[${index}]`);
    if (claimIds.has(item.id)) fail("DUPLICATE_ID", `Duplicate claim id ${item.id}.`);
    claimIds.add(item.id);
    for (const evidence of item.evidence) {
      if (!snapshotIds.has(evidence.snapshotId)) {
        fail("MISSING_SNAPSHOT", `Claim ${item.id} refers to missing snapshot ${evidence.snapshotId}.`);
      }
    }
  });
  return true;
}
