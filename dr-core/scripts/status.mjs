#!/usr/bin/env node
// dr status: where a project stands, and the one next step that makes sense.
// Reads only; writes nothing. Works before dr-init and before the first run.
//
//   status.mjs
import fs from "node:fs";
import path from "node:path";
import {
  DR_DIR, projectRoot, listRuns, runsDir, readJson, git, dirtyState, changedBetween,
  matchesAny, offersChoice, isJudged, statusOfFinding, classOf, policyOf, policyCovers, underRule, out,
} from "./lib.mjs";

const root = projectRoot();
const print = (data) => out(data, 8);
const AUDITS = ["tokens", "components", "stories", "states", "patterns", "consolidate"];

const settingsFile = path.join(root, DR_DIR, "settings.json");
if (!fs.existsSync(settingsFile)) {
  print({
    stage: "no-settings",
    settings: false,
    next: { command: "/dr", why: "This project has no .dr/settings.json yet. Setting it up takes a few questions and changes no tracked file." },
    then: [],
  });
  process.exit(0);
}
const settings = readJson(settingsFile, {});
const runs = listRuns(root);
if (!runs.length) {
  print({
    stage: "no-run",
    settings: true,
    project: settings.project?.name ?? null,
    zones: (settings.zones ?? []).map((zone) => zone.name),
    next: { command: "/dr-audit", why: "No run yet. The scan and the six audits take seconds and ask nothing." },
    then: [],
  });
  process.exit(0);
}

// ---- The latest run -----------------------------------------------------------

const runId = runs.at(-1);
const runDir = path.join(runsDir(root), runId);
const meta = readJson(path.join(runDir, "run.json"), {});
const head = git(["rev-parse", "HEAD"], root);
const interfaceFile = (file) =>
  (settings.sourceDirs ?? []).some((dir) => file === dir || file.startsWith(`${dir}/`))
  || (settings.tokenFiles ?? []).includes(file)
  || matchesAny(file, settings.stack?.storybook?.storyGlobs ?? []);
const since = changedBetween(meta, { commit: head, ...dirtyState(root) }, root);
const changedInterface = since.files.filter(interfaceFile);
const startedAt = meta.startedAt ? new Date(meta.startedAt) : null;
const ageDays = startedAt ? Math.floor((Date.now() - startedAt.getTime()) / 86400000) : null;

const findingsDir = path.join(runDir, "findings");
const steps = [];
const all = [];
for (const name of fs.existsSync(findingsDir) ? fs.readdirSync(findingsDir).filter((file) => file.endsWith(".json")).sort() : []) {
  const findings = readJson(path.join(findingsDir, name), {}).findings ?? [];
  const choices = findings.filter(offersChoice);
  steps.push({
    audit: name.replace(/\.json$/, ""),
    findings: findings.length,
    choices: choices.length,
    judged: choices.filter(isJudged).length,
  });
  all.push(...findings);
}
const ran = new Set(steps.map((step) => step.audit));
const missing = AUDITS.filter((name) => !ran.has(name));

// ---- Decisions and lots ---------------------------------------------------------

const ledger = readJson(path.join(root, DR_DIR, "decisions.json"), { decisions: {} }).decisions ?? {};
const entries = Object.values(ledger);
const open = all.filter((finding) => statusOfFinding(finding, ledger) === "open");
const folded = all.filter((finding) => statusOfFinding(finding, ledger) === "folded").length;
// What a Policy could settle and none does yet, against what only the owner's eye can settle.
const forPolicy = open.filter((finding) => underRule(finding, settings) && !policyOf(finding.kind, settings));
const coveredByPolicy = open.filter((finding) => policyCovers(finding, settings, ledger));
const forBoard = open.filter((finding) => !forPolicy.includes(finding) && !coveredByPolicy.includes(finding));
const lots = readJson(path.join(root, DR_DIR, "plan", "lots.json"), { lots: [] }).lots ?? [];
const inLot = new Set(lots.flatMap((lot) => lot.decisions ?? []));
const toPlan = entries.filter((entry) => entry.status === "settled" && entry.choice !== "keep" && !inLot.has(entry.findingId));
const done = new Set(lots.filter((lot) => lot.status === "done").map((lot) => lot.id));
const inProgress = lots.filter((lot) => lot.status === "in-progress");
const ready = lots
  .filter((lot) => lot.status === "planned" && (lot.dependsOn ?? []).every((id) => done.has(id)))
  .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const decisions = {
  open: open.length,
  forTheBoard: forBoard.length,
  kindsWithoutPolicy: [...new Set(forPolicy.map((finding) => finding.kind))].length,
  policyFindingsWaiting: forPolicy.length + coveredByPolicy.length,
  folded,
  openJudged: open.filter(isJudged).length,
  deferred: entries.filter((entry) => entry.status === "deferred").length,
  settled: entries.filter((entry) => entry.status === "settled").length,
  settledNotPlanned: toPlan.length,
  applied: entries.filter((entry) => entry.status === "applied").length,
};

// ---- The next step: the first rule that applies ----------------------------------

const options = [];
const offer = (stage, command, why) => options.push({ stage, command, why });
const s = (n) => (n === 1 ? "" : "s");
const started = lots.some((lot) => lot.status !== "planned");
const toSettle = forBoard.length + forPolicy.length;
if (inProgress.length) offer("lot-in-progress", `/dr-rework ${inProgress[0].id}`, `Lot ${inProgress[0].id} ("${inProgress[0].title}") was started and is not closed.`);
if (missing.length) offer("audit-incomplete", "/dr-audit", `Run ${runId} is not complete: ${missing.join(", ")} ${missing.length === 1 ? "has" : "have"} not run.`);
// While Lots are being reworked the code changes by design: the plan is frozen and does not go stale.
if (!started) {
  if (changedInterface.length) offer("stale", "/dr-audit", `${changedInterface.length} interface file${s(changedInterface.length)} changed since run ${runId}; what follows would rest on old counts.`);
  else if (!since.known) offer("stale", "/dr-audit", `It cannot be told whether the code changed since run ${runId}. ${since.note}`);
}
if (ready.length && !toSettle) offer("lot-ready", "/dr-rework next", `Lot ${ready[0].id} ("${ready[0].title}") is next and nothing blocks it.${lots.filter((lot) => lot.status === "planned").length > 1 ? ` ${lots.filter((lot) => lot.status === "planned").length - 1} more planned after it.` : ""}`);
if (toSettle) offer("to-decide", "/dr-decide", `${forBoard.length} Finding${s(forBoard.length)} wait for your eye on the decision board${forPolicy.length ? `, and ${[...new Set(forPolicy.map((finding) => finding.kind))].length} rule${s([...new Set(forPolicy.map((finding) => finding.kind))].length)} would settle ${forPolicy.length} more at once` : ""}. You can stop at any point: what is answered is kept.`);
if (coveredByPolicy.length) offer("policies-to-apply", "/dr-decide", `${coveredByPolicy.length} Finding${s(coveredByPolicy.length)} fall under a rule you set and are not recorded yet.`);
if (toPlan.length) offer("to-plan", "/dr-decide plan", `${toPlan.length} settled Decision${s(toPlan.length)} ask${toPlan.length === 1 ? "s" : ""} for a change and ${toPlan.length === 1 ? "is" : "are"} in no Lot yet.`);
if (ready.length && toSettle) offer("lot-ready", "/dr-rework next", `Lot ${ready[0].id} ("${ready[0].title}") is planned and nothing blocks it.`);
if (decisions.deferred) offer("waiting", "/dr-decide deferred", `${decisions.deferred} Decision${s(decisions.deferred)} wait${decisions.deferred === 1 ? "s" : ""} on someone or something. Settle them when the answer is in.`);
if (!options.length) offer("done", "/dr-audit", lots.length ? "Every Lot is done and nothing waits for an answer. A last audit shows what the project looks like now." : "Nothing is open, planned or stale.");

print({
  stage: options[0].stage,
  settings: true,
  project: settings.project?.name ?? null,
  zones: (settings.zones ?? []).map((zone) => zone.name),
  run: { id: runId, ageDays, commit: meta.commit || null, branch: meta.branch || null, counts: meta.counts ?? {} },
  runs: runs.length,
  sinceRun: { known: since.known, interfaceFilesChanged: changedInterface.length, sample: changedInterface.slice(0, 8), ...(since.known ? {} : { note: since.note }) },
  steps,
  notRun: missing,
  board: fs.existsSync(path.join(runDir, "board", "board.html")) ? path.relative(root, path.join(runDir, "board", "board.html")) : null,
  rendered: fs.existsSync(path.join(runDir, "render", "renders.json")),
  decisions,
  lots: {
    planned: lots.filter((lot) => lot.status === "planned").length,
    inProgress: inProgress.map((lot) => lot.id),
    done: done.size,
    ready: ready.map((lot) => lot.id),
  },
  next: { command: options[0].command, why: options[0].why },
  then: options.slice(1, 4).map(({ command, why }) => ({ command, why })),
});
