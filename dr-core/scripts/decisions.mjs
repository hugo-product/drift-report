#!/usr/bin/env node
// dr decisions: the Decision ledger CLI (.dr/decisions.json).
// It only records what it is given; it never invents a decision.
//
//   decisions.mjs open [--kind k] [--zone z] [--focus text] [--deferred]     counts only
//                      [--list]                    one line per Finding
//                      [--full] [--limit n]        everything about each (large: narrow it first)
//   decisions.mjs set <findingId> <optionKey> [--note "text"]
//   decisions.mjs set-many <file.json>          [{ findingId, choice, note }]
//   decisions.mjs import <answers.json>         what the decision board saved: { policies, answers }
//   decisions.mjs policy list                   the kinds a Policy can settle, with counts
//   decisions.mjs policy set <kind> <optionKey | ask | unset> [--min-confidence n]
//                                                  ask: show each one as a card; unset: no Policy
//   decisions.mjs apply-policies                settle what the Policies cover
//   decisions.mjs applied <findingId> [--lot id]
//   decisions.mjs defer <findingId> --note "who or what is awaited"
//   decisions.mjs reopen <findingId>
//   decisions.mjs status
// Every sub-command accepts --run <id> (default: the latest run).
import fs from "node:fs";
import path from "node:path";
import {
  DR_DIR, projectRoot, loadSettings, resolveRun, readJson, writeJson, writeText,
  loadFindings, mdTable, countBy, argValue, familyIndex, inFocus, statusOfFinding, classOf, policyOf, policyCovers, underRule, out,
} from "./lib.mjs";

const root = projectRoot();
const argv = process.argv.slice(2);
const VALUE_FLAGS = new Set(["--run", "--kind", "--zone", "--focus", "--limit", "--note", "--lot", "--min-confidence"]);
const SETTINGS_FILE = path.join(root, DR_DIR, "settings.json");
const defaults = readJson(new URL("../defaults.json", import.meta.url), {});
const LEDGER_FILE = path.join(root, DR_DIR, "decisions.json");
const LOTS_FILE = path.join(root, DR_DIR, "plan", "lots.json");

function stop(message) {
  process.stderr.write(`dr decisions: ${message}\n`);
  process.exit(1);
}

function positionals() {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (VALUE_FLAGS.has(argv[i])) i += 1;
    else if (!argv[i].startsWith("--")) out.push(argv[i]);
  }
  return out;
}

function today() {
  const now = new Date();
  const pad = (number) => String(number).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function loadLedger() {
  if (!fs.existsSync(LEDGER_FILE)) return { version: 1, decisions: {} };
  let ledger;
  try {
    ledger = readJson(LEDGER_FILE);
  } catch (error) {
    stop(`${DR_DIR}/decisions.json cannot be read (${error.message}). Fix or remove it; nothing was changed.`);
  }
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) stop(`${DR_DIR}/decisions.json is not a Decision ledger. Nothing was changed.`);
  ledger.version ??= 1;
  ledger.decisions ??= {};
  return ledger;
}

function saveLedger(ledger) {
  const sorted = {};
  for (const id of Object.keys(ledger.decisions).sort()) sorted[id] = ledger.decisions[id];
  writeJson(LEDGER_FILE, { version: ledger.version ?? 1, decisions: sorted });
}

const print = (data) => out(data, 40);
const offersChoice = (finding) => (finding.options ?? []).length >= 2;
const isClosed = (entry) => entry?.status === "settled" || entry?.status === "applied";
const byReach = (a, b) =>
  (b.reach?.screens ?? 0) - (a.reach?.screens ?? 0) || (b.reach?.uses ?? 0) - (a.reach?.uses ?? 0) || a.id.localeCompare(b.id);

function runFindings() {
  const run = resolveRun(argv, root);
  const findings = loadFindings(run.dir);
  return { run, findings, byId: new Map(findings.map((finding) => [finding.id, finding])) };
}

// Returns the ledger entry for one request, or an error sentence.
function buildEntry(request, context, previous) {
  const { findingId, choice, note, by } = request ?? {};
  if (typeof findingId !== "string" || !findingId) return { error: "a finding id is missing." };
  if (typeof choice !== "string" || !choice) return { error: `${findingId}: the chosen option is missing.` };
  const finding = context.byId.get(findingId);
  if (!finding) return { error: `${findingId}: no such Finding in run ${context.run.id}.` };
  const keys = (finding.options ?? []).map((option) => option.key);
  if (!keys.length) return { error: `${findingId}: this Finding is information only, it offers no choice.` };
  if (!keys.includes(choice)) return { error: `${findingId}: "${choice}" is not one of its options (${keys.join(", ")}).` };
  if (note !== undefined && note !== null && typeof note !== "string") return { error: `${findingId}: the note must be text.` };
  return {
    entry: {
      findingId,
      kind: finding.kind,
      title: finding.title,
      subject: finding.subject ?? [],
      status: "settled",
      choice,
      note: note ?? (previous?.status === "deferred" ? null : previous?.note) ?? null,
      by: by ?? "owner", // "owner", or "policy:<kind>" when a Policy of the owner settled it
      decidedAt: today(),
      run: context.run.id,
      lot: null,
      appliedAt: null,
    },
  };
}

// ---- Sub-commands ----------------------------------------------------------

function commandOpen() {
  const context = runFindings();
  const ledger = loadLedger();
  const kind = argValue("--kind", argv);
  const zone = argValue("--zone", argv);
  const limitText = argValue("--limit", argv);
  const limit = limitText === undefined ? Infinity : Number(limitText);
  if (!(limit > 0)) stop(`--limit needs a number above 0, got "${limitText}".`);

  // A deferred Decision waits on someone: it is not asked again until it is reopened
  // or settled, and --deferred lists those instead of the open ones.
  const focus = argValue("--focus", argv);
  if (argv.includes("--focus") && !focus) stop("--focus needs a Zone, a Family, a component name or part of a path.");
  const wantDeferred = argv.includes("--deferred");
  const isDeferred = (finding) => ledger.decisions[finding.id]?.status === "deferred";
  let scope = null;
  if (focus) {
    const graph = readJson(path.join(context.run.dir, "graph.json"));
    scope = { nodesById: new Map(graph.nodes.map((node) => [node.id, node])), families: familyIndex(context.run.dir, graph, loadSettings(root)) };
  }
  const statusOf = (finding) => statusOfFinding(finding, ledger.decisions);
  const candidates = context.findings
    .filter((finding) => ["open", "deferred"].includes(statusOf(finding)))
    .filter((finding) => (kind ? finding.kind === kind : true))
    .filter((finding) => (zone ? finding.zone === zone : true))
    .filter((finding) => (scope ? inFocus(finding, focus, scope) : true));
  const deferredCount = candidates.filter(isDeferred).length;
  const open = candidates.filter((finding) => isDeferred(finding) === wantDeferred);
  const head = wantDeferred
    ? { run: context.run.id, deferred: open.length }
    : { run: context.run.id, open: open.length, deferred: deferredCount, folded: context.findings.filter((finding) => statusOf(finding) === "folded").length };
  const settings = loadSettings(root);
  const byClass = Object.fromEntries(countBy(open, classOf));
  const byKind = countBy(open, (finding) => finding.kind).map(([groupKind, count]) => ({
    kind: groupKind, count, class: classOf(open.find((finding) => finding.kind === groupKind)), policy: policyOf(groupKind, settings)?.choice ?? null,
  }));

  // One line per Finding: enough to name it and to record an answer.
  if (argv.includes("--list")) {
    const rows = open.sort(byReach).slice(0, limit).map((finding) =>
      [finding.id, `${finding.reach?.screens ?? 0}s/${finding.reach?.uses ?? 0}u`, (finding.options ?? []).map((option) => option.key).join("|"), finding.recommendation ? `rec:${finding.recommendation}` : "", finding.title].filter(Boolean).join("  "));
    process.stdout.write(`${[JSON.stringify({ ...head, byClass }), ...rows].join("\n")}\n`);
    return;
  }
  // Everything about each Finding. Large: narrow it with --focus, --kind or --limit first.
  if (argv.includes("--full")) {
    const groups = countBy(open, (finding) => finding.kind)
      .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
      .map(([groupKind, count]) => ({
        kind: groupKind,
        count,
        findings: open
          .filter((finding) => finding.kind === groupKind)
          .sort(byReach)
          .slice(0, limit)
          .map((finding) => ({
            id: finding.id,
            title: finding.title,
            subject: finding.subject,
            zone: finding.zone,
            reach: finding.reach,
            effort: finding.effort,
            confidence: finding.confidence,
            options: finding.options,
            recommendation: finding.recommendation,
            judgement: finding.judgement,
            evidence: (finding.evidence ?? []).slice(0, 3),
            ...(wantDeferred ? { waitingOn: ledger.decisions[finding.id]?.note ?? null, deferredAt: ledger.decisions[finding.id]?.decidedAt ?? null } : {}),
          })),
      }));
    process.stdout.write(`${JSON.stringify({ ...head, groups })}\n`);
    return;
  }
  print({ ...head, byClass, byKind });
}

function commandSet(requests, single) {
  const context = runFindings();
  const ledger = loadLedger();
  if (!requests.length) stop("nothing to record.");
  const seen = new Set();
  const errors = [];
  const entries = [];
  for (const request of requests) {
    const result = buildEntry(request, context, ledger.decisions[request?.findingId]);
    if (result.error) errors.push(result.error);
    else if (seen.has(result.entry.findingId)) errors.push(`${result.entry.findingId}: listed twice.`);
    else {
      seen.add(result.entry.findingId);
      entries.push(result.entry);
    }
  }
  if (errors.length) {
    stop(`${single ? "" : `${errors.length} of ${requests.length} entries are not valid. `}Nothing was recorded.\n${errors.map((error) => `  - ${error}`).join("\n")}`);
  }
  for (const entry of entries) ledger.decisions[entry.findingId] = entry;
  saveLedger(ledger);
  return { recorded: entries.length, run: context.run.id, byChoice: Object.fromEntries(countBy(entries, (entry) => entry.choice)) };
}

// ---- Policies ------------------------------------------------------------------

// A Policy is the owner's Decision for a whole kind of Finding: "every component the
// app uses gets a story". It is written in the Project settings, and applied here to
// every open Finding of the kind that is sure enough. What it settles is recorded as
// settled by the Policy, so it can be told apart and one Finding can be pulled out.
function policyRows(context, ledger, settings) {
  const open = context.findings.filter((finding) => statusOfFinding(finding, ledger.decisions) === "open");
  const kinds = new Map();
  for (const finding of open) {
    if (!underRule(finding, settings)) continue;
    if (!kinds.has(finding.kind)) kinds.set(finding.kind, []);
    kinds.get(finding.kind).push(finding);
  }
  const suggestions = defaults.policySuggestions ?? {};
  return [...kinds.entries()].map(([kind, list]) => {
    const policy = policyOf(kind, settings);
    const suggestion = suggestions[kind] ?? null;
    const optionCounts = new Map();
    const labels = new Map();
    for (const finding of list) for (const option of finding.options ?? []) {
      optionCounts.set(option.key, (optionCounts.get(option.key) ?? 0) + 1);
      if (!labels.has(option.key)) labels.set(option.key, option.label);
    }
    const covered = policy ? list.filter((finding) => policyCovers(finding, settings, ledger.decisions)).length : 0;
    return {
      kind, open: list.length,
      options: [...optionCounts.keys()],
      labels: Object.fromEntries(labels),
      suggested: suggestion,
      policy: policy?.choice ?? null,
      minConfidence: policy?.minConfidence ?? suggestion?.minConfidence ?? 0,
      wouldSettle: covered,
      leftToAsk: policy ? list.length - covered : list.length,
    };
  }).sort((a, b) => b.open - a.open || a.kind.localeCompare(b.kind));
}

function commandPolicy(sub, kind, choice) {
  const settings = loadSettings(root);
  if (sub === "list" || !sub) {
    const context = runFindings();
    const rows = policyRows(context, loadLedger(), settings);
    process.stdout.write(`${JSON.stringify({ run: context.run.id, kinds: rows.map(({ labels, ...row }) => row), labels: Object.fromEntries(rows.flatMap((row) => Object.entries(row.labels).map(([key, label]) => [`${row.kind}:${key}`, label.replace(/"[^"]*"|`[^`]*`/g, "…")]))) })}\n`);
    return;
  }
  if (sub !== "set" || !kind || !choice) stop("usage: decisions.mjs policy list | policy set <kind> <optionKey | ask | unset> [--min-confidence n]");
  const minText = argValue("--min-confidence", argv);
  const min = minText === undefined ? undefined : Number(minText);
  if (min !== undefined && !(min >= 0 && min <= 1)) stop(`--min-confidence needs a number from 0 to 1, got "${minText}".`);
  setPolicies({ [kind]: min === undefined ? choice : { choice, minConfidence: min } });
  print({ kind, policy: choice === "unset" ? null : choice, ...(min === undefined ? {} : { minConfidence: min }) });
}

// Writes Policies into the Project settings. "ask" means "show me each one": the kind
// is asked Finding by Finding, as cards. "unset" removes the Policy of a kind.
function setPolicies(changes) {
  const settings = loadSettings(root);
  const suggestions = defaults.policySuggestions ?? {};
  const policies = { ...(settings.policies ?? {}) };
  for (const [kind, value] of Object.entries(changes ?? {})) {
    const choice = typeof value === "string" ? value : value?.choice;
    if (typeof choice !== "string" || !choice) stop(`${kind}: a Policy needs an option key, or "ask".`);
    if (choice === "unset") {
      delete policies[kind];
      continue;
    }
    if (choice === "ask") {
      policies[kind] = "ask";
      continue;
    }
    const min = typeof value === "object" && value.minConfidence !== undefined ? Number(value.minConfidence) : suggestions[kind]?.minConfidence ?? 0;
    policies[kind] = min ? { choice, minConfidence: min } : choice;
  }
  writeJson(SETTINGS_FILE, { ...settings, policies });
  return Object.keys(changes ?? {}).length;
}

function applyPolicies() {
  const context = runFindings();
  const ledger = loadLedger();
  const settings = loadSettings(root);
  const requests = [];
  const left = new Map();
  for (const finding of context.findings) {
    if (statusOfFinding(finding, ledger.decisions) !== "open") continue;
    const policy = policyOf(finding.kind, settings);
    if (!policy || policy.choice === "ask" || !underRule(finding, settings)) continue;
    // Not covered: pulled out by hand (reopened), not sure enough, or one that always needs the owner's eye.
    if (policyCovers(finding, settings, ledger.decisions)) requests.push({ findingId: finding.id, choice: policy.choice, by: `policy:${finding.kind}` });
    else left.set(finding.kind, (left.get(finding.kind) ?? 0) + 1);
  }
  const done = requests.length ? commandSet(requests, false) : { recorded: 0, run: context.run.id, byChoice: {} };
  return { settledByPolicy: done.recorded, byKind: Object.fromEntries(countBy(requests, (request) => request.by.slice(7))), leftAsCards: Object.fromEntries(left) };
}

// What the decision board saved: { run, policies: { kind: optionKey | "ask" }, answers: [{ findingId, choice, note }] }.
// A choice of "defer" needs a note (who or what is awaited). Nothing is recorded if one entry is not valid.
function commandImport(file) {
  if (!file) stop("usage: decisions.mjs import <answers.json>");
  let saved;
  try {
    saved = readJson(path.resolve(root, file));
  } catch (error) {
    stop(`${file} cannot be read as JSON (${error.message}). Nothing was recorded.`);
  }
  const answers = Array.isArray(saved) ? saved : saved?.answers ?? [];
  if (!Array.isArray(answers)) stop(`${file}: "answers" must be a list of { findingId, choice, note }. Nothing was recorded.`);
  const context = runFindings();
  const stale = saved?.run && saved.run !== context.run.id ? `The board was made on run ${saved.run}; the latest run is ${context.run.id}. Answers are matched by Finding id.` : null;
  const settle = answers.filter((answer) => answer?.choice && answer.choice !== "defer");
  const defer = answers.filter((answer) => answer?.choice === "defer");
  const missingNote = defer.filter((answer) => !answer.note);
  if (missingNote.length) stop(`${missingNote.length} deferred answer(s) have no note saying who or what is awaited (${missingNote.map((answer) => answer.findingId).slice(0, 5).join(", ")}). Nothing was recorded.`);
  const unknown = defer.filter((answer) => !context.byId.has(answer.findingId));
  if (unknown.length) stop(`${unknown.map((answer) => answer.findingId).slice(0, 5).join(", ")}: no such Finding in run ${context.run.id}. Nothing was recorded.`);
  const policies = saved?.policies && typeof saved.policies === "object" ? saved.policies : {};
  // The answers first: they are checked as a whole, and nothing is written when one is wrong.
  const recorded = settle.length ? commandSet(settle.map(({ findingId, choice, note }) => ({ findingId, choice, note: note || undefined })), false) : { recorded: 0, byChoice: {} };
  for (const answer of defer) deferOne(answer.findingId, answer.note);
  const policiesSet = Object.keys(policies).length ? setPolicies(policies) : 0;
  const applied = applyPolicies();
  const after = runFindings();
  const ledger = loadLedger();
  print({
    run: context.run.id, ...(stale ? { note: stale } : {}),
    policiesSet, settledByOwner: recorded.recorded, byChoice: recorded.byChoice, deferred: defer.length,
    settledByPolicy: applied.settledByPolicy, byPolicyKind: applied.byKind, leftAsCards: applied.leftAsCards,
    stillOpen: after.findings.filter((finding) => statusOfFinding(finding, ledger.decisions) === "open").length,
  });
}

function commandApplied(findingId) {
  if (!findingId) stop("usage: decisions.mjs applied <findingId> [--lot id]");
  const ledger = loadLedger();
  const entry = ledger.decisions[findingId];
  if (!entry) stop(`${findingId}: no Decision in the ledger. Settle it first with "set".`);
  if (entry.status === "open") stop(`${findingId}: this Decision is open. Settle it first with "set".`);
  const lot = argValue("--lot", argv);
  if (argv.includes("--lot") && !lot) stop("--lot needs a Lot id.");
  if (lot) {
    const lots = readJson(LOTS_FILE, { lots: [] }).lots ?? [];
    if (lots.length && !lots.some((item) => item.id === lot)) stop(`${lot}: no such Lot in ${DR_DIR}/plan/lots.json.`);
  }
  entry.status = "applied";
  entry.appliedAt = today();
  if (lot) entry.lot = lot;
  saveLedger(ledger);
  print({ findingId, status: entry.status, choice: entry.choice, lot: entry.lot ?? null, appliedAt: entry.appliedAt });
}

// Deferred: the owner cannot answer yet (a designer, a product owner or a measurement
// is awaited). The note says who or what; the Finding is not asked again meanwhile.
function deferOne(findingId, note) {
  const context = runFindings();
  const ledger = loadLedger();
  const finding = context.byId.get(findingId);
  const previous = ledger.decisions[findingId];
  if (!finding && !previous) stop(`${findingId}: no such Finding in run ${context.run.id}.`);
  if (finding && !offersChoice(finding)) stop(`${findingId}: this Finding is information only, it offers no choice.`);
  if (previous?.status === "applied") stop(`${findingId}: this Decision is applied. Reopen it first if it must be asked again.`);
  ledger.decisions[findingId] = {
    findingId,
    kind: finding?.kind ?? previous.kind,
    title: finding?.title ?? previous.title,
    subject: finding?.subject ?? previous.subject ?? [],
    status: "deferred",
    choice: null,
    note,
    by: "owner",
    decidedAt: today(),
    run: context.run.id,
    lot: null,
    appliedAt: null,
  };
  saveLedger(ledger);
}
function commandDefer(findingId) {
  const note = argValue("--note", argv);
  if (!findingId || !note) stop('usage: decisions.mjs defer <findingId> --note "who or what is awaited"');
  deferOne(findingId, note);
  print({ findingId, status: "deferred", waitingOn: note });
}

function commandReopen(findingId) {
  if (!findingId) stop("usage: decisions.mjs reopen <findingId>");
  const ledger = loadLedger();
  const entry = ledger.decisions[findingId];
  if (!entry) stop(`${findingId}: no Decision in the ledger, so it is already open.`);
  entry.status = "open";
  entry.choice = null;
  entry.lot = null;
  entry.appliedAt = null;
  saveLedger(ledger);
  print({ findingId, status: entry.status });
}

function commandStatus() {
  const context = runFindings();
  const ledger = loadLedger();
  loadSettings(root);
  const entries = Object.values(ledger.decisions);
  const deferred = entries.filter((entry) => entry.status === "deferred");
  const deferredIds = new Set(deferred.map((entry) => entry.findingId));
  const open = context.findings.filter((finding) => statusOfFinding(finding, ledger.decisions) === "open");
  const folded = context.findings.filter((finding) => statusOfFinding(finding, ledger.decisions) === "folded");
  const byPolicy = entries.filter((entry) => String(entry.by ?? "").startsWith("policy:") && isClosed(entry));
  const settled = entries.filter((entry) => entry.status === "settled");
  const applied = entries.filter((entry) => entry.status === "applied");
  const notInRun = entries.filter((entry) => isClosed(entry) && !context.byId.has(entry.findingId));

  const kinds = new Map();
  const bump = (kind, status) => {
    if (!kinds.has(kind)) kinds.set(kind, { kind, open: 0, deferred: 0, settled: 0, applied: 0 });
    kinds.get(kind)[status] += 1;
  };
  for (const finding of open) bump(finding.kind, "open");
  for (const entry of deferred) bump(entry.kind, "deferred");
  for (const entry of settled) bump(entry.kind, "settled");
  for (const entry of applied) bump(entry.kind, "applied");
  const byKind = [...kinds.values()].sort((a, b) => a.kind.localeCompare(b.kind));

  const sortEntries = (list) => [...list].sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title) || a.findingId.localeCompare(b.findingId));
  const flag = (entry) => (context.byId.has(entry.findingId) ? "" : " (not in this run)");
  const lines = [
    "# Decisions",
    "",
    `Run ${context.run.id}. The Decision ledger is \`${DR_DIR}/decisions.json\`; it lasts across Runs.`,
    "",
    `- Open: **${open.length}**`,
    `- Held by a larger question (a Family's consolidation): **${folded.length}**`,
    `- Waiting on someone: **${deferred.length}**`,
    `- Settled, not applied yet: **${settled.length}** (${settled.filter((entry) => entry.choice === "keep").length} of them "keep", nothing to rework)`,
    `- Applied: **${applied.length}**`,
    `- Settled by a Policy rather than one by one: **${byPolicy.length}** (${countBy(byPolicy, (entry) => entry.by.slice(7)).map(([kind, n]) => `${n} ${kind}`).join(", ") || "none"})`,
    "",
    "## Open, per kind",
    "",
    open.length
      ? mdTable(["Kind", "Open", "Largest reach (screens)"], countBy(open, (finding) => finding.kind)
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
        .map(([kind, count]) => [kind, count, Math.max(...open.filter((finding) => finding.kind === kind).map((finding) => finding.reach?.screens ?? 0))]))
      : "No open Decision in this run.",
    "",
    "## Waiting on someone",
    "",
    deferred.length
      ? `These cannot be answered by the owner alone. Each note says who or what is awaited; the list can be sent as it is.\n\n${mdTable(["Question", "Kind", "Waiting on", "Since", "Id"], sortEntries(deferred).map((entry) => [`${entry.title}${flag(entry)}`, entry.kind, entry.note ?? "", entry.decidedAt, entry.findingId]))}`
      : "Nothing is waiting on anyone.",
    "",
    "## Settled",
    "",
    settled.length
      ? mdTable(["Finding", "Kind", "Choice", "Note", "Date", "Id"], sortEntries(settled).map((entry) => [`${entry.title}${flag(entry)}`, entry.kind, entry.choice, entry.note ?? "", entry.decidedAt, entry.findingId]))
      : "Nothing settled yet.",
    "",
    "## Applied",
    "",
    applied.length
      ? mdTable(["Finding", "Kind", "Choice", "Note", "Settled", "Applied", "Lot", "Id"], sortEntries(applied).map((entry) => [`${entry.title}${flag(entry)}`, entry.kind, entry.choice, entry.note ?? "", entry.decidedAt, entry.appliedAt ?? "", entry.lot ?? "", entry.findingId]))
      : "Nothing applied yet.",
    "",
  ];
  if (notInRun.length) {
    lines.push(`${notInRun.length} recorded Decision${notInRun.length === 1 ? " has" : "s have"} no Finding in this run: the rework may be done, or the Finding's report was not produced in this run.`, "");
  }
  const report = path.join(context.run.dir, "reports", "decisions.md");
  writeText(report, lines.join("\n"));
  print({
    run: context.run.id,
    counts: { open: open.length, folded: folded.length, deferred: deferred.length, settled: settled.length, applied: applied.length, settledByPolicy: byPolicy.length },
    byKind,
    notInRun: notInRun.map((entry) => entry.findingId).sort(),
    report: path.relative(root, report),
  });
}

// ---- Dispatch --------------------------------------------------------------

const [command, ...rest] = positionals();
switch (command) {
  case "open":
    commandOpen();
    break;
  case "set": {
    if (rest.length < 2) stop('usage: decisions.mjs set <findingId> <optionKey> [--note "text"]');
    if (argv.includes("--note") && argValue("--note", argv) === undefined) stop("--note needs a text.");
    print(commandSet([{ findingId: rest[0], choice: rest[1], note: argValue("--note", argv) }], true));
    break;
  }
  case "set-many": {
    if (!rest[0]) stop("usage: decisions.mjs set-many <file.json>");
    let requests;
    try {
      requests = readJson(path.resolve(root, rest[0]));
    } catch (error) {
      stop(`${rest[0]} cannot be read as JSON (${error.message}). Nothing was recorded.`);
    }
    if (!Array.isArray(requests)) stop(`${rest[0]} must hold a JSON array of { findingId, choice, note }. Nothing was recorded.`);
    print(commandSet(requests.map(({ findingId, choice, note }) => ({ findingId, choice, note })), false));
    break;
  }
  case "import":
    commandImport(rest[0]);
    break;
  case "policy":
    commandPolicy(rest[0], rest[1], rest[2]);
    break;
  case "apply-policies":
    print(applyPolicies());
    break;
  case "applied":
    commandApplied(rest[0]);
    break;
  case "defer":
    commandDefer(rest[0]);
    break;
  case "reopen":
    commandReopen(rest[0]);
    break;
  case "status":
    commandStatus();
    break;
  default:
    stop(`${command ? `unknown sub-command "${command}". ` : ""}Use one of: open, set, set-many, import, policy, apply-policies, defer, applied, reopen, status.`);
}
