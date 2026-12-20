const token = document.querySelector('meta[name="claimlineage-token"]').content;
const state = { workspace: null, snapshots: [], claims: [] };

const element = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "X-ClaimLineage-Token": token, ...(options.headers || {}) },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error?.message || `Request failed with HTTP ${response.status}`);
  return result;
}

function setStatus(message, error = false) {
  const target = element("status");
  target.textContent = message;
  target.classList.toggle("error", error);
}

function short(value, length = 12) {
  return value.length <= length ? value : `${value.slice(0, length)}…`;
}

const dates = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

function dateText(value) {
  return dates.format(new Date(value));
}

const snapshotsById = new Map();

function renderEvidence(evidence) {
  const snapshot = snapshotsById.get(evidence.snapshotId);
  const evidenceBox = document.createElement("div");
  evidenceBox.className = "evidence";
  const inner = document.createElement("div");
  const quote = document.createElement("blockquote");
  quote.textContent = `“${evidence.selector.exact}”`;
  const footer = document.createElement("footer");
  const source = document.createElement("span");
  source.textContent = snapshot?.source.label || "Missing snapshot";
  const digest = document.createElement("span");
  digest.className = "mono";
  digest.textContent = snapshot ? `sha256:${short(snapshot.sha256, 16)}` : "";
  const offsets = document.createElement("span");
  offsets.className = "mono";
  offsets.textContent = `bytes ${evidence.selector.startByte}–${evidence.selector.endByte}`;
  footer.append(source, digest, offsets);
  inner.append(quote, footer);
  evidenceBox.append(inner);
  const { prefix, exact, suffix } = evidence.selector;
  if (prefix || suffix) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Quote in context";
    const passage = document.createElement("p");
    const mark = document.createElement("mark");
    mark.textContent = exact;
    passage.append(prefix, mark, suffix);
    details.append(summary, passage);
    inner.append(details);
  }
  return evidenceBox;
}

function renderClaims() {
  const list = element("claim-list");
  const query = element("claim-filter").value.trim().toLocaleLowerCase();
  list.replaceChildren();
  const matches = (text) => text.toLocaleLowerCase().includes(query);
  const claims = state.claims.filter((claim) =>
    !query || matches(claim.statement) || claim.evidence.some((link) =>
      matches(link.selector.exact) || matches(snapshotsById.get(link.snapshotId)?.source.label || "")));
  element("claim-empty").hidden = state.claims.length !== 0;
  element("no-claims-found").hidden = !state.claims.length || claims.length !== 0;
  for (const claim of claims) {
    const article = document.createElement("article");
    article.className = "claim-card";
    const main = document.createElement("div");
    main.className = "claim-main";
    const meta = document.createElement("div");
    meta.className = "claim-meta";
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = claim.evidence.length === 1 ? "1 quote" : claim.evidence.length + " quotes";
    const created = document.createElement("span");
    created.textContent = dateText(claim.createdAt);
    const id = document.createElement("span");
    id.className = "mono";
    id.textContent = short(claim.id);
    meta.append(badge, created, id);
    const heading = document.createElement("h3");
    heading.textContent = claim.statement;
    main.append(meta, heading);

    article.append(main);
    for (const link of claim.evidence) article.append(renderEvidence(link));
    list.append(article);
  }
}

function renderSources() {
  const list = element("source-list");
  list.replaceChildren();
  element("source-empty").hidden = state.snapshots.length !== 0;
  for (const snapshot of state.snapshots) {
    const article = document.createElement("article");
    article.className = "source-card";
    const type = document.createElement("span");
    type.className = "source-type";
    type.textContent = snapshot.source.type;
    const heading = document.createElement("h3");
    heading.textContent = snapshot.source.label;
    const details = document.createElement("p");
    details.textContent = `${snapshot.mediaType} · ${snapshot.byteLength.toLocaleString()} bytes · ${dateText(snapshot.capturedAt)}`;
    const id = document.createElement("p");
    id.className = "mono";
    id.textContent = snapshot.id;
    const digest = document.createElement("p");
    digest.className = "digest";
    digest.textContent = `sha256:${snapshot.sha256}`;
    article.append(type, heading, details, id, digest);
    if (snapshot.source.finalUrl) {
      const location = document.createElement("p");
      location.textContent = snapshot.source.finalUrl;
      article.append(location);
    }
    list.append(article);
  }
}

function renderSnapshotSelect() {
  const select = element("snapshot-select");
  select.replaceChildren();
  if (!state.snapshots.length) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "Save a snapshot first";
    select.append(option);
    select.disabled = true;
    return;
  }
  select.disabled = false;
  for (const snapshot of state.snapshots) {
    const option = document.createElement("option");
    option.value = snapshot.id;
    option.textContent = `${snapshot.source.label} · ${short(snapshot.id, 8)}`;
    select.append(option);
  }
}

function syncClaimForm() {
  const linking = Boolean(element("claim-select").value);
  element("statement-label").hidden = linking;
  element("statement-input").disabled = linking;
  element("claim-submit").textContent = linking ? "Link quote to claim" : "Create claim lineage";
}

element("claim-select").addEventListener("change", syncClaimForm);

function render() {
  snapshotsById.clear();
  for (const snapshot of state.snapshots) snapshotsById.set(snapshot.id, snapshot);
  const select = element("claim-select");
  const previous = select.value;
  select.replaceChildren(new Option("A new claim", ""));
  for (const claim of state.claims) {
    select.append(new Option(short(claim.statement, 90) + " · " + short(claim.id, 8), claim.id));
  }
  select.value = previous;
  syncClaimForm();
  element("workspace-name").textContent = state.workspace.name;
  element("workspace-id").textContent = state.workspace.id;
  element("snapshot-count").textContent = state.snapshots.length;
  element("claim-count").textContent = state.claims.length;
  renderClaims();
  renderSources();
  renderSnapshotSelect();
}

async function refresh() {
  Object.assign(state, await api("/api/state"));
  render();
}

function openView(name) {
  document.querySelectorAll(".view").forEach((view) => view.classList.toggle("active", view.id === `view-${name}`));
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("active", item.dataset.view === name));
  document.querySelector(`#view-${name} h2`)?.focus?.();
}

async function submitWith(button, action) {
  const label = button.textContent;
  button.disabled = true;
  button.textContent = "Working…";
  setStatus("");
  try {
    await action();
  } catch (error) {
    setStatus(error.message, true);
  } finally {
    button.disabled = false;
    if (button === element("claim-submit")) syncClaimForm();
    else button.textContent = label;
  }
}

document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => openView(button.dataset.view)));
document.querySelectorAll("[data-open-view]").forEach((button) => button.addEventListener("click", () => openView(button.dataset.openView)));
element("claim-filter").addEventListener("input", renderClaims);

for (const [active, inactive, form, otherForm] of [
  [element("file-tab"), element("url-tab"), element("file-form"), element("url-form")],
  [element("url-tab"), element("file-tab"), element("url-form"), element("file-form")],
]) {
  active.addEventListener("click", () => {
    active.classList.add("active");
    active.setAttribute("aria-selected", "true");
    active.tabIndex = 0;
    inactive.classList.remove("active");
    inactive.setAttribute("aria-selected", "false");
    inactive.tabIndex = -1;
    form.hidden = false;
    otherForm.hidden = true;
  });
}

const sourceTabs = [element("file-tab"), element("url-tab")];
sourceTabs.forEach((tab, index) => tab.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
  event.preventDefault();
  const direction = event.key === "ArrowRight" ? 1 : -1;
  const next = sourceTabs[(index + direction + sourceTabs.length) % sourceTabs.length];
  next.click();
  next.focus();
}));

element("file-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const file = element("file-input").files[0];
  if (!file) return;
  await submitWith(event.submitter, async () => {
    const { snapshot } = await api("/api/imports", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream", "X-ClaimLineage-Filename": encodeURIComponent(file.name) },
      body: file,
    });
    event.target.reset();
    await refresh();
    element("snapshot-select").value = snapshot.id;
    setStatus(`Saved immutable snapshot of ${file.name}.`);
  });
});

element("url-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const url = element("url-input").value;
  await submitWith(event.submitter, async () => {
    const { snapshot } = await api("/api/captures", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
    event.target.reset();
    await refresh();
    element("snapshot-select").value = snapshot.id;
    setStatus("Saved immutable web snapshot.");
  });
});

element("claim-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  await submitWith(event.submitter, async () => {
    const claimId = element("claim-select").value;
    const target = claimId ? { claimId } : { statement: element("statement-input").value };
    await api(claimId ? "/api/evidence" : "/api/claims", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...target,
        snapshotId: element("snapshot-select").value,
        quote: element("quote-input").value,
      }),
    });
    event.target.reset();
    element("claim-filter").value = "";
    await refresh();
    openView("claims");
    setStatus(claimId ? "Quote linked to the existing claim." : "Claim created with its first quote.");
  });
});

element("verify-button").addEventListener("click", async (event) => {
  await submitWith(event.currentTarget, async () => {
    const report = await api("/api/verify", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    setStatus(`Workspace intact: ${report.snapshots} snapshot(s), ${report.claims} claim(s), ${report.objects} object(s).`);
  });
});

refresh().catch((error) => setStatus(error.message, true));
