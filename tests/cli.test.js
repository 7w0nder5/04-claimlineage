import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { main, VERSION } from "../packages/cli/src/cli.js";
import { loadWorkspace } from "../packages/storage/src/workspace.js";
import { importUpload } from "../packages/capture/src/file.js";
import { memoryIo, temporaryDirectory } from "./helpers.js";

async function run(args) {
  const io = memoryIo();
  const code = await main(args, io);
  return { code, ...io.read() };
}

test("CLI help, version, unknown command, and invalid options are stable", async () => {
  assert.match((await run([])).stdout, /Usage:/);
  assert.equal((await run(["--version"])).stdout, `${VERSION}\n`);
  const unknown = await run(["unknown"]);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /UNKNOWN_COMMAND/);
  const duplicate = await run(["list", "--format", "json", "--format", "text"]);
  assert.equal(duplicate.code, 2);
  assert.match(duplicate.stderr, /DUPLICATE_OPTION/);
});

test("CLI executable starts correctly from Unicode and fragment-like paths", async (t) => {
  const root = path.join(await temporaryDirectory(t), "资料 #1");
  const cli = fileURLToPath(new URL("../packages/cli/src/cli.js", import.meta.url));
  const result = spawnSync(process.execPath, [cli, "init", root, "--name", "Unicode workspace"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Initialized ClaimLineage workspace/);
  assert.equal((await loadWorkspace(root)).workspace.name, "Unicode workspace");
});

test("CLI completes init, import, claim, verify, drift, export, verify, and import", async (t) => {
  const parent = await temporaryDirectory(t);
  const root = path.join(parent, "work #1");
  const source = path.join(parent, "source file.txt");
  await writeFile(source, "Exact evidence appears here.\n");
  assert.equal((await run(["init", root, "--name", "CLI workspace"])).code, 0);
  assert.equal((await run(["import", source, "--workspace", root])).code, 0);
  const state = await loadWorkspace(root);
  const snapshotId = state.snapshots[0].id;
  assert.equal((await run([
    "claim", "add",
    "--workspace", root,
    "--statement", "Evidence exists.",
    "--snapshot", snapshotId,
    "--quote", "Exact evidence",
  ])).code, 0);
  const listed = await run(["list", "--workspace", root, "--format", "json"]);
  const [claim] = JSON.parse(listed.stdout).claims;
  const link = ["claim", "link", claim.id, "--workspace", root, "--snapshot", snapshotId, "--quote", "appears here."];
  assert.equal((await run(link)).code, 0);
  assert.match((await run(link)).stderr, /DUPLICATE_EVIDENCE/);
  assert.equal((await run([...link.slice(0, -1), "absent"])).code, 2);
  assert.deepEqual((await loadWorkspace(root)).claims[0].evidence.map((e) => e.selector.exact),
    ["Exact evidence", "appears here."]);
  assert.equal((await run(["verify", "--workspace", root])).code, 0);
  assert.match((await run(["check", snapshotId, "--workspace", root])).stdout, /unchanged/);
  await writeFile(source, "Changed source.\n");
  assert.equal((await run(["check", snapshotId, "--workspace", root])).code, 1);
  await rm(source);
  assert.equal((await run(["check", snapshotId, "--workspace", root])).code, 3);

  const bundle = path.join(parent, "evidence.clb");
  const restored = path.join(parent, "restored");
  assert.equal((await run(["bundle", "export", bundle, "--workspace", root])).code, 0);
  assert.equal((await run(["bundle", "verify", bundle, "--format", "json"])).code, 0);
  assert.equal((await run(["bundle", "import", bundle, restored])).code, 0);
  assert.deepEqual(
    JSON.parse(await readFile(path.join(root, ".claimlineage", "claims.json"), "utf8")),
    JSON.parse(await readFile(path.join(restored, ".claimlineage", "claims.json"), "utf8")),
  );
});

test("CLI check uses code 3 when a snapshot source type cannot be checked", async (t) => {
  const root = await temporaryDirectory(t);
  await run(["init", root]);
  const snapshot = await importUpload(root, { bytes: Buffer.from("upload"), name: "upload.txt" });
  const result = await run(["check", snapshot.id, "--workspace", root]);
  assert.equal(result.code, 3);
  assert.match(result.stdout, /unsupported/);
});

test("human-readable CLI output escapes stored control characters", async (t) => {
  const parent = await temporaryDirectory(t);
  const root = path.join(parent, "workspace");
  const source = path.join(parent, "source.txt");
  await writeFile(source, "exact quote");
  await run(["init", root, "--name", "name\u001b\nline"]);
  await run(["import", source, "--workspace", root]);
  const snapshot = (await loadWorkspace(root)).snapshots[0];
  await run([
    "claim", "add", "--workspace", root,
    "--statement", "row\r\nnext\tcell\u001b",
    "--snapshot", snapshot.id,
    "--quote", "exact quote",
  ]);
  const text = (await run(["list", "--workspace", root])).stdout;
  assert.equal(text.includes("\u001b"), false);
  assert.equal(text.includes("\r"), false);
  assert.equal(text.includes("\t"), false);
  assert.match(text, /name\\u001b\\nline/);
  assert.match(text, /row\\r\\nnext\\tcell\\u001b/);
  const json = JSON.parse((await run(["list", "--workspace", root, "--format", "json"])).stdout);
  assert.equal(json.workspace.name, "name\u001b\nline");
  assert.equal(json.claims[0].statement, "row\r\nnext\tcell\u001b");
});

test("CLI returns code 2 for malformed claim and absent workspace", async (t) => {
  const root = await temporaryDirectory(t);
  const absent = await run(["verify", "--workspace", path.join(root, "absent")]);
  assert.equal(absent.code, 2);
  assert.match(absent.stderr, /MISSING_WORKSPACE/);
  const malformed = await run(["claim", "remove"]);
  assert.equal(malformed.code, 2);
  assert.match(malformed.stderr, /INVALID_ARGUMENT/);
});

test("CLI rejects --workspace where the command has explicit paths", async (t) => {
  const parent = await temporaryDirectory(t);
  const destination = path.join(parent, "destination");
  const cases = [
    ["init", destination, "--workspace", parent],
    ["bundle", "verify", path.join(parent, "absent.clb"), "--workspace", parent],
    ["bundle", "import", path.join(parent, "absent.clb"), destination, "--workspace", parent],
  ];

  for (const arguments_ of cases) {
    const result = await run(arguments_);
    assert.equal(result.code, 2);
    assert.match(result.stderr, /Unknown option --workspace\. \[UNKNOWN_OPTION\]/);
  }
  await assert.rejects(readFile(path.join(destination, ".claimlineage", "workspace.json")), { code: "ENOENT" });
});
