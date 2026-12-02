#!/usr/bin/env node
// dr audit: the whole count in one call. Scans the project, runs the six audits,
// folds what a Family's consolidation already holds, applies the Policies the owner
// has set, and prints one short summary. No sub-agent, no judgement, a few seconds.
//
//   audit.mjs [--allow-unresolved] [--keep-run]
//
// --keep-run        do not scan again: run the audits on the latest Run as it is
// --allow-unresolved  passed to the scan (see scan.mjs)
//
// The scan failing stops everything (exit 1, with its message). An audit failing
// does not stop the others; it is named under `failed`.
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  projectRoot, loadSettings, resolveRun, listRuns, readJson, countBy, loadLedger, statusOfFinding, policyOf, policyCovers, underRule,
  componentsOfFinding, out,
} from "./lib.mjs";

const root = projectRoot();
const argv = process.argv.slice(2);
loadSettings(root);
const here = path.dirname(fileURLToPath(import.meta.url));
const failed = [];
const notes = [];

function runScript(name, args = []) {
  try {
    const stdout = execFileSync(process.execPath, [path.join(here, `${name}.mjs`), ...args], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64e6 });
    try {
      return JSON.parse(stdout);
    } catch {
      return {};
    }
  } catch (error) {
    const message = String(error.stderr || error.message || "").trim();
    return { failed: true, message };
  }
}

if (!argv.includes("--keep-run") || !listRuns(root).length) {
  const scan = spawnSync(process.execPath, [path.join(here, "scan.mjs"), ...(argv.includes("--allow-unresolved") ? ["--allow-unresolved"] : [])], { cwd: root, encoding: "utf8", maxBuffer: 64e6 });
  if (scan.status !== 0) {
    process.stderr.write(scan.stderr || "dr audit: the scan failed.\n");
    process.exit(1);
  }
  // What the scan said beside its counts: files it could not parse.
  const skipped = String(scan.stderr ?? "").split("\n").filter((line) => line.startsWith("dr-scan: skipped"));
  if (skipped.length) notes.push(`${skipped.length} file${skipped.length === 1 ? "" : "s"} could not be parsed and ${skipped.length === 1 ? "was" : "were"} skipped: ${skipped.slice(0, 3).map((line) => line.replace("dr-scan: skipped ", "")).join("; ")}`);
}
const AUDITS = ["tokens-report", "components-report", "stories-report", "states-report", "patterns-report", "consolidate-report"];
const results = {};
for (const name of AUDITS) {
  results[name] = runScript(name);
  if (results[name].failed) failed.push({ step: name, message: results[name].message.split("\n").slice(0, 3).join(" ") });
}
const fold = runScript("fold");
if (fold.failed) failed.push({ step: "fold", message: fold.message.split("\n")[0] });
const settings = loadSettings(root);
const hasPolicies = Object.keys(settings.policies ?? {}).length > 0;
const applied = hasPolicies ? runScript("decisions", ["apply-policies"]) : null;

// ---- The summary ---------------------------------------------------------------

const run = resolveRun([], root);
const meta = readJson(path.join(run.dir, "run.json"), {});
const graph = readJson(path.join(run.dir, "graph.json"));
const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
const ledger = loadLedger(root);
const findingsDir = path.join(run.dir, "findings");
const all = [];
for (const name of fs.existsSync(findingsDir) ? fs.readdirSync(findingsDir).filter((file) => file.endsWith(".json")).sort() : []) {
  all.push(...(readJson(path.join(findingsDir, name), {}).findings ?? []));
}
const statuses = Object.fromEntries(countBy(all, (finding) => statusOfFinding(finding, ledger)));
const open = all.filter((finding) => statusOfFinding(finding, ledger) === "open");
const isCard = (finding) => (underRule(finding, settings) ? Boolean(policyOf(finding.kind, settings)) && !policyCovers(finding, settings, ledger) : true);
const cards = open.filter(isCard);
const rulesUnset = open.filter((finding) => underRule(finding, settings) && !policyOf(finding.kind, settings));
const byReach = (a, b) => (b.reach?.screens ?? 0) - (a.reach?.screens ?? 0) || (b.reach?.uses ?? 0) - (a.reach?.uses ?? 0);
const title = (finding) => finding.title;
const components = graph.nodes.filter((node) => node.kind === "component");
const withStory = components.filter((node) => (node.data?.stories ?? []).length || (node.data?.shownIn ?? []).length).length;
const duplicates = cards.filter((finding) => finding.kind === "duplicate-candidate").sort(byReach);
const consolidations = all.filter((finding) => finding.kind === "family-consolidation").sort(byReach);
const focusGaps = cards.filter((finding) => finding.kind === "state-missing");
const counts = meta.counts ?? {};
if (counts.unresolvedImports) notes.push(`${counts.unresolvedImports} of ${counts.ownImports} imports of the project's own code lead to no file; what they import may show as unused.`);
// Counts that say a setting is off rather than that the project is empty.
if (settings.stack?.storybook?.configDir && !counts.storyFiles) notes.push("Storybook is configured and no story file was found: check `stack.storybook.storyGlobs` and `sourceDirs` in the settings.");
if ((settings.screens?.kind ?? "none") !== "none" && !counts.screens) notes.push("No screen was found, so every Reach is 0: check `screens` in the settings.");
if ((settings.tokenFiles ?? []).length && !counts.tokens) notes.push("The token files hold no CSS custom property the scan could read: check `tokenFiles` in the settings.");
if ((settings.screens?.kind ?? "none") === "none") notes.push("The settings name no screens, so Reach counts uses only.");
const componentsReport = results["components-report"] ?? {};
if (componentsReport.withoutFamily) notes.push(`${componentsReport.withoutFamily} components are in no Family (their name ends with no family word): they are compared by their Frame only.`);
if (componentsReport.withoutFrame) notes.push(`${componentsReport.withoutFrame} components have no Frame the scan can see (drawn by a library primitive, a CSS file or an inline style): they are compared by name and props only.`);

out({
  run: run.id,
  project: {
    components: components.length, screens: counts.screens ?? 0, storyFiles: counts.storyFiles ?? 0, stories: counts.stories ?? 0, tokens: counts.tokens ?? 0,
    componentsShownInAStory: withStory,
  },
  findings: { total: all.length, ...statuses },
  toDecide: {
    cards: cards.length,
    cardsByKind: Object.fromEntries(countBy(cards, (finding) => finding.kind)),
    rulesNotSet: [...new Set(rulesUnset.map((finding) => finding.kind))].length,
    findingsUnderThoseRules: rulesUnset.length,
    ...(applied && !applied.failed ? { settledByPolicyNow: applied.settledByPolicy ?? 0 } : {}),
  },
  families: consolidations.slice(0, 6).map((finding) => `${finding.title}${finding.data?.holds ? ` (holds ${Object.values(finding.data.holds).reduce((sum, n) => sum + n, 0)} other Findings)` : ""}`),
  duplicates: duplicates.slice(0, 6).map(title),
  duplicatesAcrossFamilies: componentsReport.duplicatesAcrossFamilies ?? 0,
  keyboardFocusGaps: focusGaps.slice(0, 6).map((finding) => componentsOfFinding(finding, nodesById)[0]?.name ?? finding.title),
  scales: all.filter((finding) => /^scale-/.test(finding.kind)).map(title),
  notes,
  failed,
  next: cards.length || rulesUnset.length ? "/dr-decide" : "nothing waits for an answer",
}, 8);
