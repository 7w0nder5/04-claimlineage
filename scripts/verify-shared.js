// Measure verification only. Each capture has its own ID and shares one object.
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { canonicalJson } from "../packages/core/src/index.js";
import { addSnapshot, initWorkspace, loadWorkspace, verifyWorkspace } from "../packages/storage/src/workspace.js";

const root = await mkdtemp(path.join(tmpdir(), "claimlineage-shared-"));
try {
  await initWorkspace(root);
  const snapshot = await addSnapshot(root, {
    bytes: Buffer.alloc(4 * 1024 * 1024, 0x78),
    mediaType: "text/plain",
    source: { type: "upload", label: "archive.txt" },
  });
  const { place } = await loadWorkspace(root);
  const snapshots = Array.from({ length: 128 }, (_, index) => ({
    ...snapshot,
    id: "00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0"),
  }));
  await writeFile(place.snapshots, canonicalJson(snapshots));
  await verifyWorkspace(root);
  const times = [];
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    const report = await verifyWorkspace(root);
    times.push(performance.now() - start);
    assert.equal(report.valid, true);
    assert.equal(report.objects, 1);
    assert.equal(report.snapshots, snapshots.length);
  }
  times.sort((a, b) => a - b);
  console.log({ node: process.version, bytes: snapshot.byteLength, snapshots: snapshots.length, medianMs: times[2] });
} finally {
  await rm(root, { recursive: true, force: true });
}
