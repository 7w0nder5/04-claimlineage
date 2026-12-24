import assert from "node:assert/strict";
import test from "node:test";
import { createTextSelector, verifyTextSelectors } from "../packages/core/src/index.js";

for (const count of [63, 64, 65]) {
  test('verify ' + count + ' bilingual passages across the batch search threshold', () => {
    const quotes = Array.from({ length: count }, (_, index) => "[测点 " + index + " 📈]");
    const block = "通道 A · 采样值 1234\r\n".repeat(720);
    const bytes = Buffer.from("\uFEFF" + quotes.map(quote => block + quote).join("\r\n"));
    const selectors = quotes.map(quote => createTextSelector(bytes, quote));
    const last = selectors.at(-1);
    assert.ok(bytes.length > 1024 * 1024);
    assert.equal(last.endByte, bytes.length);
    assert.equal(last.startByte, bytes.lastIndexOf(Buffer.from(quotes.at(-1))));
    assert.equal(verifyTextSelectors(bytes, selectors), true);

    // The copied text still matches at the recorded offset, but is no longer unique.
    const duplicate = Buffer.concat([bytes, Buffer.from("\r\n" + last.exact)]);
    assert.throws(() => verifyTextSelectors(duplicate, selectors), { code: "QUOTE_AMBIGUOUS" });
    const shifted = { ...last, startByte: last.startByte + 1 };
    assert.throws(() => verifyTextSelectors(bytes, [...selectors.slice(0, -1), shifted]),
      { code: "SELECTOR_MISMATCH" });
  });
}
