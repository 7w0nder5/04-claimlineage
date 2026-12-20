import assert from "node:assert/strict";
import test from "node:test";
import {
  ClaimLineageError,
  canonicalJson,
  createTextSelector,
  decodeUtf8,
  sha256,
  validateCollections,
  validateWorkspace,
  verifyTextSelector,
  verifyTextSelectors,
} from "../packages/core/src/index.js";

test("canonical JSON sorts every object and ends with one newline", () => {
  assert.equal(canonicalJson({ z: 1, a: { y: true, b: null } }), '{\n  "a": {\n    "b": null,\n    "y": true\n  },\n  "z": 1\n}\n');
});

test("canonical JSON rejects unsupported and unstable values", () => {
  for (const value of [NaN, Infinity, undefined, new Date()]) {
    assert.throws(() => canonicalJson(value), ClaimLineageError);
  }
  assert.throws(() => canonicalJson({ missing: undefined }), /must not be undefined/);
});

test("canonical JSON preserves a literal prototype-named key as data", () => {
  const value = JSON.parse('{"__proto__":"kept","a":1}');
  assert.equal(canonicalJson(value), '{\n  "__proto__": "kept",\n  "a": 1\n}\n');
});

test("SHA-256 is stable for bytes", () => {
  assert.equal(sha256(Buffer.from("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("UTF-8 decoder rejects malformed bytes", () => {
  assert.throws(() => decodeUtf8(Buffer.from([0xc3, 0x28])), /not valid UTF-8/);
});

test("workspace character limits count Unicode code points without splitting pairs", () => {
  const workspace = {
    schemaVersion: 1,
    id: "00000000-0000-4000-8000-000000000001",
    name: "😀".repeat(120),
    createdAt: "2026-01-02T03:04:05.000Z",
  };
  assert.equal(validateWorkspace(workspace), workspace);
  assert.throws(
    () => validateWorkspace({ ...workspace, name: `${workspace.name}😀` }),
    /at most 120 characters/,
  );
});

test("text selector records UTF-8 byte offsets, context, and BOM", () => {
  const bytes = Buffer.from("\ufeffalpha 猫 beta", "utf8");
  const selector = createTextSelector(bytes, "猫");
  assert.deepEqual(selector, {
    type: "TextQuoteSelector",
    exact: "猫",
    prefix: "alpha ",
    suffix: " beta",
    startByte: 9,
    endByte: 12,
  });
  assert.equal(verifyTextSelector(bytes, selector), true);
});

test("long mixed Unicode context keeps exactly 32 code points on each side", () => {
  const before = "文😀".repeat(20000) + "a";
  const after = "b" + "😀文".repeat(20000);
  const bytes = Buffer.from(before + "target" + after);
  const quote = createTextSelector(bytes, "target");
  assert.equal(quote.prefix, [...before].slice(-32).join(""));
  assert.equal(quote.suffix, [...after].slice(0, 32).join(""));
  assert.equal(verifyTextSelector(bytes, quote), true);
});

test("an embedded U+FEFF belongs to the quote when verifying selected bytes", () => {
  const bytes = Buffer.from("one\\ufefftwo");
  const quote = createTextSelector(bytes, "\\ufefftwo");
  assert.equal(quote.startByte, 3);
  assert.equal(verifyTextSelector(bytes, quote), true);
});

test("text selector rejects absent and repeated quotes", () => {
  assert.throws(() => createTextSelector(Buffer.from("one two"), "three"), /does not occur/);
  assert.throws(() => createTextSelector(Buffer.from("same same"), "same"), /more than once/);
});

test("text selector verification detects offset and context changes", () => {
  const bytes = Buffer.from("before exact after");
  const selector = createTextSelector(bytes, "exact");
  assert.throws(() => verifyTextSelector(bytes, { ...selector, startByte: 0 }), /no longer match|no longer matches/);
  assert.throws(() => verifyTextSelector(bytes, { ...selector, prefix: "wrong" }), /prefix no longer matches/);
});

test("batch selector verification preserves Unicode offsets without repeated full-text searches", () => {
  const distinct = Array.from({ length: 62 }, (_, index) => `[quote-${String(index).padStart(2, "0")}]`);
  const quotes = [...distinct, "tail", "longtail"];
  const text = `\ufeff${"prefix\ud83d\ude00".repeat(1000)} ${[...distinct, "longtail"].join(` ${"middle\u732b".repeat(20)} `)} omega`;
  const bytes = Buffer.from(text, "utf8");
  const selectors = quotes.map((exact) => createTextSelector(bytes, exact));
  const originalIndexOf = String.prototype.indexOf;
  let searches = 0;
  String.prototype.indexOf = function (...arguments_) {
    searches += 1;
    return originalIndexOf.apply(this, arguments_);
  };
  try {
    assert.equal(verifyTextSelectors(bytes, selectors), true);
  } finally {
    String.prototype.indexOf = originalIndexOf;
  }
  assert.equal(searches, 0);
});

test("overlapping suffix matches in a batch remain ambiguous", () => {
  const quotes = Array.from({ length: 63 }, (_, i) => "a".repeat(i + 1));
  const bytes = Buffer.from("a".repeat(50000) + " end");
  const unique = createTextSelector(bytes, "end");
  const selectors = quotes.map((exact) => ({
    ...unique, exact, startByte: 0, endByte: exact.length,
  }));
  assert.throws(() => verifyTextSelectors(bytes, [unique, ...selectors]), { code: "QUOTE_AMBIGUOUS" });
});

test("long quotes spanning several batches preserve offset order and reject a late duplicate", () => {
  const quotes = Array.from({ length: 70 }, (_, i) => "[" + i + "]猫😀" + "x".repeat(1010));
  const text = "\ufeff" + quotes.join("😀") + ".".repeat(32);
  const bytes = Buffer.from(text);
  const selectors = quotes.map((quote) => createTextSelector(bytes, quote)).reverse();
  assert.equal(verifyTextSelectors(bytes, selectors), true);
  assert.throws(() => verifyTextSelectors(Buffer.from(text + quotes[0]), selectors), { code: "QUOTE_AMBIGUOUS" });
});

test("batch selector verification still rejects ambiguity and tampering", () => {
  const unique = Buffer.from("before target after", "utf8");
  const selector = createTextSelector(unique, "target");
  assert.throws(
    () => verifyTextSelectors(Buffer.from("before target after target", "utf8"), [selector]),
    /more than once/,
  );
  assert.throws(
    () => verifyTextSelectors(unique, [{ ...selector, suffix: "wrong" }]),
    /suffix no longer matches/,
  );
});

test("collection validation rejects missing references and duplicate ids", () => {
  const snapshot = {
    schemaVersion: 1,
    id: "00000000-0000-4000-8000-000000000001",
    capturedAt: "2026-01-02T03:04:05.000Z",
    mediaType: "text/plain",
    byteLength: 1,
    sha256: sha256(Buffer.from("x")),
    source: { type: "upload", label: "x.txt" },
  };
  assert.throws(() => validateCollections([snapshot, snapshot], []), /Duplicate snapshot id/);
  const claim = {
    schemaVersion: 1,
    id: "00000000-0000-4000-8000-000000000002",
    statement: "A statement",
    createdAt: "2026-01-02T03:04:05.000Z",
    evidence: [{
      snapshotId: "00000000-0000-4000-8000-000000000099",
      selector: createTextSelector(Buffer.from("x"), "x"),
    }],
  };
  assert.throws(() => validateCollections([snapshot], [claim]), /refers to missing snapshot/);
});

test("record validation rejects undocumented fields", () => {
  const snapshot = {
    schemaVersion: 1,
    id: "00000000-0000-4000-8000-000000000001",
    capturedAt: "2026-01-02T03:04:05.000Z",
    mediaType: "text/plain",
    byteLength: 1,
    sha256: sha256(Buffer.from("x")),
    source: { type: "upload", label: "x.txt", localPath: "secret" },
  };
  assert.throws(() => validateCollections([snapshot], []), /localPath is not a supported field/);
});
