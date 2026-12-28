# ClaimLineage · Verify the source behind a quotation

A reviewer opens a citation and finds the page has changed. Which passage supported the original claim? ClaimLineage saves the source, records the quote and its exact UTF-8 byte range, and exports a `.clb` file that the reviewer can verify offline. A successful check confirms the saved evidence is intact. Assessing the claim still takes human judgment.

[简体中文](README.zh-CN.md)

When a daily capture stays unchanged, verification hashes its stored bytes once and checks every capture's length and quotations. Distinct objects are processed in sequence. Run `node scripts/verify-shared.js` to time five checks of 128 captures sharing one 4 MiB object. Export counts metadata and base64 expansion before reading objects so an oversized archive fails before allocation.

[Check large snapshots](tests/batch.test.js) with `node --test tests/batch.test.js`. The same UTF-8 checks run on 63, 64 and 65 quotations across the switch to batch search. Each case verifies the last byte range, duplicates the final passage and shifts its offset by one byte in a separate check.

## Try it in two minutes

Node.js 20 or newer is the only requirement. There are no runtime dependencies and no install step.

```sh
node packages/cli/src/cli.js init demo --name "Demo investigation"
node packages/cli/src/cli.js import examples/source.txt --workspace demo
node packages/cli/src/cli.js list --workspace demo
```

Copy the snapshot ID printed by `list`, then create a claim using an exact, unique quote:

```sh
node packages/cli/src/cli.js claim add --workspace demo --snapshot <snapshot-id> --statement "An archive preserves the evidence for a claim." --quote "Archived sources preserve the exact evidence used by a claim."
node packages/cli/src/cli.js verify --workspace demo
node packages/cli/src/cli.js bundle export demo.clb --workspace demo
node packages/cli/src/cli.js bundle verify demo.clb
```

For the local web interface:

```sh
node packages/cli/src/cli.js serve --workspace demo
```

Open the printed loopback URL. The server binds only to `127.0.0.1`, creates a fresh session token, and sends no analytics, cookies, or remote assets.

## Check the quote offsets

Use the first sentence as the quote, then export a bundle for a second reader. A multibyte character before the quote shifts the byte range by more than one byte. Check the recorded offsets against the saved snapshot.

[Source](examples/source.txt) · [Evidence model](packages/core/src/model.js) · [Bundle format](packages/export/src/bundle.js) · [Verification tests](tests/bundle.test.js)

## Core workflow

1. **Initialize a workspace.** ClaimLineage creates a `.claimlineage` directory with versioned JSON metadata and a content-addressed object store.
2. **Save a source.** Import a local UTF-8 file, upload one through the local interface, or explicitly capture one public HTTP or HTTPS resource.
3. **Connect a claim.** The selected quote must occur exactly once. ClaimLineage stores the quote, context, and exact UTF-8 byte offsets.
4. **Verify.** The verifier recalculates every SHA-256 digest and replays every quote selector against the stored bytes. For 64 or more distinct quotes on one snapshot, each batch shares one scan. The index uses at most 65,537 nodes per batch. Overlapping occurrences still count as separate matches.
5. **Check drift.** Local sources can be compared with the saved snapshot without changing it.
6. **Export.** A canonical `.clb` file includes public metadata and the referenced objects. Absolute local paths are excluded.

## Commands

| Command | Result |
| --- | --- |
| `init <directory> [--name <name>]` | Create a new workspace without overwriting one |
| `import <file> [--workspace <directory>]` | Copy one local file into immutable storage |
| `capture <url> [--workspace <directory>]` | Capture one public HTTP or HTTPS resource |
| `claim add ...` | Start a claim with one exact quote |
| `claim link <claim-id> --snapshot <id> --quote <text>` | Attach a second passage or another source to that claim |
| `list [--format text\|json]` | Show workspace contents |
| `verify [--format text\|json]` | Verify every object and evidence selector |
| `check <snapshot-id>` | Compare a source with its saved snapshot |
| `bundle export <file>` | Write a deterministic evidence bundle |
| `bundle verify <file>` | Verify a bundle without importing it |
| `bundle import <file> <directory>` | Restore a verified bundle into a new workspace |
| `serve [--port <number>]` | Start the loopback-only web interface |

Exit code `0` means success or a source was confirmed unchanged, `1` means a checked source changed, `2` means the request or data was invalid, and `3` means a source could not be checked. See [CLI reference](docs/CLI.md) for the exact forms.

Options are accepted only on the command forms that list them. In particular, `init`, `bundle verify`, and `bundle import` use their explicit path arguments and reject `--workspace` instead of silently ignoring it.

## Integrity and network boundaries

- Snapshots are immutable and addressed by lowercase SHA-256.
- Metadata writes use a workspace lock, a recovery journal, temporary files, file sync, and atomic rename. Bundle import builds and verifies a staging workspace before publishing it.
- Existing workspaces and bundle output files are never overwritten.
- Every redirect target is validated and resolved again. If any returned IP address is private, loopback, link-local, reserved, documentation-only, or multicast, capture stops.
- HTTPS-to-HTTP redirects, redirect loops, URL credentials, compressed responses, responses over 10 MiB, and more than five distinct redirects are rejected.
- Bundles are limited to 64 MiB and reject absent, corrupt, malformed, or unreferenced objects.
- Workspace metadata and object paths reject symbolic links.
- The web API requires both a per-process token and the exact loopback host; write requests also require the exact origin.
- Web JSON request bodies use strict UTF-8 decoding and are limited to 64 KiB.

These controls prove content integrity within the stated model. They do not prove authorship, authenticity, factual accuracy, or safety. Read the [security model](docs/spec/security.md) before using ClaimLineage in a sensitive workflow.

## Data format

The workspace format and `.clb` bundle format are documented, versioned, deterministic, and designed for independent verification:

- [Data model](docs/spec/data-model.md)
- [Bundle format](docs/BUNDLE_FORMAT.md)
- [Local-first storage decision](docs/adr/0001-local-first-files.md)

## Development

```sh
npm test
npm run check
npm run test:coverage
npm run test:coverage:gate
```

The suite covers canonical JSON, UTF-8 and byte-order marks, exact quote selection, duplicate and missing references, object tampering, transaction recovery, source drift, deterministic round trips, verification work limits, network address policy, redirect safety, size and encoding limits, CLI exit codes, web security boundaries, and Unicode or space-containing paths. CI runs on Linux, Windows, and macOS with Node.js 20 and 24; Node.js 24 also enforces 90% line, 75% branch, and 85% function coverage.

## Project status

Version `0.1.0` is a complete, intentionally narrow foundation. The stable storage and bundle contracts come before collaboration, browser extensions, PDF extraction, OCR, or automated claim evaluation. Planned work and its acceptance gates live in [the roadmap](docs/ROADMAP.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md). Any format change needs a compatibility decision, documentation, and tests. Dependencies require a written reason.

## License

[MIT](LICENSE)


---

[Project index](https://github.com/7w0nder5)　·　[CI runs](https://github.com/7w0nder5/04-claimlineage/actions)
