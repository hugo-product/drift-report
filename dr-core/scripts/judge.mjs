#!/usr/bin/env node
// dr judge: the plumbing around the sub-agents that read files, so that neither the
// Findings nor the agents' answers pass through the main conversation.
//
//   judge.mjs plan                       the groups an agent could read, one line each, most reused first
//   judge.mjs brief <n | key>… | --top k   writes one brief per group under <run>/work/briefs/, prints the paths
//   judge.mjs merge                      merges every answer file under <run>/work/answers/ into the Findings
//   judge.mjs targets                    writes a brief per Family settled as "rebuild" that has no Target yet
//   judge.mjs targets --check            checks the Target files under .dr/plan/targets/
//
// A group is everything on the decision board about one thing: one Family across every
// audit (its consolidation, its Duplicates, its story divergences), the scales and
// colours, the Patterns. One agent reads one group, once. Findings a Policy settles
// are never read by an agent.
//
// An agent is given the path of its brief and nothing else. It writes its answers to
// the file the brief names and replies with one line. `merge` checks every answer
// (a known Finding, a recommendation that is one of its options) and says what it dropped.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DR_DIR, projectRoot, loadSettings, resolveRun, readJson, writeJson, writeText, argValue, familyIndex, countBy,
  loadLedger, statusOfFinding, policyOf, policyCovers, underRule, componentsOfFinding, filesOfFinding, isJudged, out,
} from "./lib.mjs";

const root = projectRoot();
const argv = process.argv.slice(2);
const settings = loadSettings(root);
const run = resolveRun(argv, root);
const here = path.dirname(fileURLToPath(import.meta.url));
const suite = path.resolve(here, "..", "..");
const stop = (message) => {
  process.stderr.write(`dr judge: ${message}\n`);
  process.exit(1);
};
const command = argv.find((arg) => !arg.startsWith("--") && arg !== argValue("--run", argv) && arg !== argValue("--top", argv)) ?? "plan";

const graph = readJson(path.join(run.dir, "graph.json"));
const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
const families = familyIndex(run.dir, graph, settings);
const ledger = loadLedger(root);
const findingsDir = path.join(run.dir, "findings");
const files = new Map();
for (const name of fs.existsSync(findingsDir) ? fs.readdirSync(findingsDir).filter((file) => file.endsWith(".json")).sort() : []) {
  files.set(name.replace(/\.json$/, ""), readJson(path.join(findingsDir, name)));
}
const all = [...files.entries()].flatMap(([skill, file]) => (file.findings ?? []).map((finding) => Object.assign(finding, { skill })));
const byId = new Map(all.map((finding) => [finding.id, finding]));
const isCard = (finding) => (underRule(finding, settings) ? Boolean(policyOf(finding.kind, settings)) && !policyCovers(finding, settings, ledger) : true);
const cards = all.filter((finding) => statusOfFinding(finding, ledger) === "open" && isCard(finding));
const slugOf = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "group";

// ---- Groups ---------------------------------------------------------------------

const QUESTIONS = { components: "components.md", consolidate: "consolidate.md", tokens: "tokens.md", patterns: "patterns.md", stories: "stories.md", states: "states.md" };
function groupKeyOf(finding) {
  if (finding.skill === "tokens") return { key: "tokens", label: "the scales and the colours" };
  const family = finding.data?.family ?? componentsOfFinding(finding, nodesById).map((node) => families.get(node.id)).find(Boolean) ?? null;
  if (family) return { key: `family-${slugOf(family)}`, label: `the ${family} family` };
  if (finding.kind === "pattern") return { key: "patterns", label: "Patterns outside any Family" };
  const component = componentsOfFinding(finding, nodesById)[0];
  if (component) return { key: `component-${slugOf(component.name)}`, label: component.name };
  return { key: "other", label: "the rest" };
}
function groups() {
  const map = new Map();
  for (const finding of cards.filter((item) => !isJudged(item))) {
    const { key, label } = groupKeyOf(finding);
    if (!map.has(key)) map.set(key, { key, label, findings: [], screens: 0, uses: 0 });
    const group = map.get(key);
    group.findings.push(finding);
    group.screens = Math.max(group.screens, finding.reach?.screens ?? 0);
    group.uses += finding.reach?.uses ?? 0;
  }
  return [...map.values()].sort((a, b) => b.screens - a.screens || b.uses - a.uses || a.key.localeCompare(b.key));
}

const BLOCK = [
  "Read the files named. Do not edit anything in the project.",
  "For each Finding, answer only these fields: `effort` (XS, S, M or L), `confidence` (0 to 1), `recommendation` (one of the Finding's option keys), `judgement` (two or three plain sentences: what each side shows, why you recommend this; no claim that one side is \"right\").",
  "If you cannot tell, set confidence below 0.4 and say what is missing.",
  "Effort: XS = one file, a few lines. S = a few files, no behaviour change. M = one component and its call sites. L = several components or a change to how screens are built.",
].join("\n");

function findingBlock(finding) {
  const data = finding.data ?? {};
  const facts = [];
  if (data.members?.length && data.members[0]?.name) facts.push(`Members: ${data.members.slice(0, 30).map((member) => `${member.name} (${member.file}, ${member.callSites ?? 0} call sites)`).join("; ")}${data.members.length > 30 ? `; and ${data.members.length - 30} more` : ""}`);
  if (data.base) facts.push(`Base: ${nodesById.get(data.base)?.name ?? data.base}`);
  if (data.builtOnThemCount) facts.push(`Built on them: ${data.builtOnThemCount} (${(data.builtOnThem ?? []).slice(0, 10).map((item) => item.name).join(", ")})`);
  if (data.summary) facts.push(`Counted: ${data.summary}`);
  if (data.holds) facts.push(`Holds, for its members: ${Object.entries(data.holds).map(([kind, count]) => `${count} ${kind}`).join(", ")}`);
  if (data.value && data.nearestToken) facts.push(`Value ${data.value}; nearest token ${data.nearestToken.name} = ${data.nearestToken.value} (distance ${data.nearestToken.distance})`);
  if (data.proposed?.keep) facts.push(`Suggestion keeps: ${data.proposed.keep.map((item) => `${item.value} ×${item.count}`).join(", ")}; merges: ${(data.proposed.merge ?? []).map((item) => `${item.from}→${item.to} ×${item.occurrences}`).join(", ") || "nothing"}`);
  if (data.sharedClasses) facts.push(`Shared classes: ${data.sharedClasses.join(" ")}; varying: ${(data.varyingClasses ?? []).slice(0, 15).join(" ") || "none"}`);
  if (data.prop) facts.push(`Prop ${data.prop}=${data.value}; app values: ${JSON.stringify(data.appValues ?? {})}; story values: ${(data.storyValues ?? []).join(", ") || "none"}`);
  if (data.missing) facts.push(`Missing: ${data.missing.join(", ")}; found: ${(data.found ?? []).join(", ")}`);
  return [
    `### ${finding.id}`,
    "",
    `${finding.title} (${finding.kind}; ${finding.reach?.screens ?? 0} screens, ${finding.reach?.uses ?? 0} uses)`,
    "",
    `Options: ${(finding.options ?? []).map((option) => `\`${option.key}\` (${option.label})`).join("; ")}`,
    ...facts.map((fact) => `- ${fact}`),
    `- Files: ${filesOfFinding(finding, nodesById).slice(0, 25).join(", ") || "none named"}`,
    ...(finding.evidence ?? []).slice(0, 5).map((item) => `- ${item.file}${item.line ? `:${item.line}` : ""}: ${item.note ?? ""}`),
    "",
  ].join("\n");
}

function writeBrief(group) {
  const briefFile = path.join(run.dir, "work", "briefs", `${group.key}.md`);
  const answersFile = path.join(run.dir, "work", "answers", `${group.key}.json`);
  const questionFiles = [...new Set(group.findings.map((finding) => QUESTIONS[finding.skill]).filter(Boolean))].map((name) => path.join(suite, "dr-audit", "judging", name));
  writeText(briefFile, [
    `# Judging brief: ${group.label}`,
    "",
    `Project root: \`${root}\`. Run ${run.id}. ${group.findings.length} Finding${group.findings.length === 1 ? "" : "s"} about one thing: read its files once and answer them together, so that the answers agree with each other.`,
    "",
    "## How to answer",
    "",
    BLOCK,
    "",
    `Before reading the project, read the question${questionFiles.length === 1 ? "" : "s"} for ${questionFiles.length === 1 ? "this audit" : "these audits"}: ${questionFiles.map((file) => `\`${file}\``).join(", ")}.`,
    "",
    `Write your answers as a JSON array \`[{ "id", "effort", "confidence", "recommendation", "judgement" }]\` to \`${answersFile}\`, and nothing else anywhere. Then reply with one line: how many you answered and how many you could not tell.`,
    "",
    "## Findings",
    "",
    ...group.findings.sort((a, b) => (a.kind === "family-consolidation" ? -1 : 0) - (b.kind === "family-consolidation" ? -1 : 0)).map(findingBlock),
  ].join("\n"));
  return { key: group.key, findings: group.findings.length, brief: path.relative(root, briefFile) };
}

// ---- Targets --------------------------------------------------------------------

const targetsDir = path.join(root, DR_DIR, "plan", "targets");
const targetFile = (family) => path.join(targetsDir, `${family}.json`);
const BECOMES = new Set(["frame", "content", "feature component", "piece", "removed", "kept as it is"]);
function rebuilds() {
  const consolidate = readJson(path.join(run.dir, "work", "consolidate.json"), { families: [] }).families ?? [];
  return all
    .filter((finding) => finding.kind === "family-consolidation")
    .map((finding) => ({ finding, entry: ledger[finding.id], detail: consolidate.find((item) => item.family === finding.data?.family) }))
    .filter(({ entry, detail }) => detail && entry && ["settled", "applied"].includes(entry.status) && /^rebuild/.test(entry.choice ?? ""));
}
function checkTarget(family, detail) {
  const file = targetFile(family);
  if (!fs.existsSync(file)) return { family, ok: false, problems: ["no Target file yet"] };
  let target;
  try {
    target = readJson(file);
  } catch (error) {
    return { family, ok: false, problems: [`the file is not JSON (${error.message})`] };
  }
  const problems = [];
  const ids = detail.members.map((member) => member.id);
  const placed = (target.members ?? []).map((member) => member.id);
  const missing = ids.filter((id) => !placed.includes(id));
  const twice = placed.filter((id, index) => placed.indexOf(id) !== index);
  const unknown = placed.filter((id) => !ids.includes(id));
  if (!(target.frames ?? []).length) problems.push("it names no Frame");
  if (missing.length) problems.push(`${missing.length} member(s) are placed nowhere: ${missing.slice(0, 5).map((id) => nodesById.get(id)?.name ?? id).join(", ")}`);
  if (twice.length) problems.push(`placed twice: ${[...new Set(twice)].slice(0, 5).join(", ")}`);
  if (unknown.length) problems.push(`not members of the Family: ${unknown.slice(0, 5).join(", ")}`);
  for (const member of target.members ?? []) {
    if (!BECOMES.has(member.becomes)) problems.push(`${member.id}: "becomes" is "${member.becomes}", not one of ${[...BECOMES].join(", ")}`);
    const node = nodesById.get(member.id);
    if (node?.readOnly && member.becomes !== "kept as it is") problems.push(`${node.name} is read-only and must be "kept as it is"`);
  }
  return { family, ok: problems.length === 0, problems: problems.slice(0, 8), unread: (target.unread ?? []).length };
}

// ---- Commands -------------------------------------------------------------------

if (command === "plan") {
  const list = groups();
  const lines = list.map((group, index) => `${index + 1}  ${group.key}  ${group.findings.length} findings  ${group.screens}s/${group.uses}u  ${countBy(group.findings, (finding) => finding.kind).map(([kind, n]) => `${n} ${kind}`).join(", ")}`);
  process.stdout.write(`${[JSON.stringify({ run: run.id, groups: list.length, findings: list.reduce((sum, group) => sum + group.findings.length, 0), alreadyRead: cards.filter(isJudged).length, note: "One agent reads one group. Findings a Policy settles are never read." }), ...lines.slice(0, 60), ...(lines.length > 60 ? [`…and ${lines.length - 60} more groups`] : [])].join("\n")}\n`);
} else if (command === "brief") {
  const list = groups();
  const top = argValue("--top", argv);
  const wanted = argv.filter((arg) => !arg.startsWith("--") && arg !== "brief" && arg !== argValue("--run", argv) && arg !== top);
  const chosen = top ? list.slice(0, Number(top) || 0) : wanted.map((want) => (/^\d+$/.test(want) ? list[Number(want) - 1] : list.find((group) => group.key === want))).filter(Boolean);
  if (!chosen.length) stop("name the groups to brief (their number or key in `judge.mjs plan`), or pass --top <k>.");
  out({ run: run.id, briefs: chosen.map(writeBrief), then: "Give each agent the path of one brief. When they are done: judge.mjs merge" }, 40);
} else if (command === "merge") {
  const answersDir = path.join(run.dir, "work", "answers");
  const merged = [];
  const dropped = [];
  const touched = new Set();
  for (const name of fs.existsSync(answersDir) ? fs.readdirSync(answersDir).filter((file) => file.endsWith(".json")).sort() : []) {
    let answers;
    try {
      answers = readJson(path.join(answersDir, name));
    } catch (error) {
      dropped.push({ file: name, why: `not JSON (${error.message})` });
      continue;
    }
    if (!Array.isArray(answers)) {
      dropped.push({ file: name, why: "not a JSON array" });
      continue;
    }
    for (const answer of answers) {
      const finding = byId.get(answer?.id);
      if (!finding) {
        dropped.push({ id: String(answer?.id), why: "no such Finding in this run" });
        continue;
      }
      const keys = (finding.options ?? []).map((option) => option.key);
      if (!keys.includes(answer.recommendation)) {
        dropped.push({ id: finding.id, why: `"${answer.recommendation}" is not one of its options (${keys.join(", ")})` });
        continue;
      }
      const confidence = Number(answer.confidence);
      finding.effort = ["XS", "S", "M", "L"].includes(answer.effort) ? answer.effort : null;
      finding.confidence = confidence >= 0 && confidence <= 1 ? confidence : finding.confidence;
      finding.recommendation = answer.recommendation;
      finding.judgement = typeof answer.judgement === "string" ? answer.judgement.slice(0, 1200) : null;
      finding.source = "agent";
      merged.push(finding.id);
      touched.add(finding.skill);
    }
  }
  for (const skill of touched) {
    const file = files.get(skill);
    for (const finding of file.findings ?? []) delete finding.skill;
    writeJson(path.join(findingsDir, `${skill}.json`), file);
  }
  out({ run: run.id, merged: merged.length, dropped: dropped.length, droppedWhy: dropped, then: "Rebuild the board to show the recommendations: board.mjs" }, 12);
} else if (command === "targets") {
  const list = rebuilds();
  if (argv.includes("--check")) {
    const checks = list.map(({ finding, detail }) => checkTarget(finding.data.family, detail));
    out({ run: run.id, rebuilds: list.length, ok: checks.filter((check) => check.ok).length, problems: checks.filter((check) => !check.ok) }, 20);
    process.exit(checks.every((check) => check.ok) ? 0 : 2);
  }
  const written = [];
  for (const { finding, entry, detail } of list) {
    const family = finding.data.family;
    if (checkTarget(family, detail).ok) continue;
    const briefFile = path.join(run.dir, "work", "briefs", `target-${slugOf(family)}.md`);
    const groupOf = new Map();
    for (const group of detail.groups ?? []) for (const id of group.ids) groupOf.set(id, group.group);
    writeText(briefFile, [
      `# Target brief: the ${family} family`,
      "",
      `Project root: \`${root}\`. Run ${run.id}. The owner settled this Family as \`${entry.choice}\`${entry.note ? `, with this note: "${entry.note}"` : ""}. The note is part of the Decision: the Target follows it.`,
      "",
      `Read \`${path.join(suite, "dr-decide", "target.md")}\` first: it says how to read a Family, what a Target holds and what must never be done. Do not edit anything in the project.`,
      "",
      `Write the Target to \`${targetFile(family)}\` and nothing else anywhere. Then reply with one line the owner can repeat ("N components become F Frame(s) with …, P pieces, K feature components; C become content at their call site; R are removed."), and after it at most five lines on the choices the owner may want to see: a visible change, a value brought to another, something left as a question.`,
      "",
      "## What the script counted",
      "",
      `${finding.data.summary}.`,
      "",
      "| Member | Role | Look-alike group | Call sites | Built on | File |",
      "| --- | --- | --- | --- | --- | --- |",
      ...detail.members.map((member) => `| ${member.name} | ${member.role}${member.contentOnly ? " (content only)" : ""}${member.readOnly ? ", read-only" : ""} | ${groupOf.get(member.id) ?? ""} | ${member.callSites} | ${(member.builtOn ?? []).map((id) => nodesById.get(id)?.name ?? id).join(", ")} | ${member.file}:${member.line ?? ""} |`),
      "",
      "Member ids (use them as they are in the Target):",
      "",
      ...detail.members.map((member) => `- \`${member.id}\``),
      "",
      "## Where the Frames differ",
      "",
      ...((detail.axes ?? []).length ? detail.axes.map((axis) => `- ${axis.property}: ${axis.values.map((value) => `${value.value} (${value.members}: ${value.sample.join(", ")})`).join("; ")}`) : ["Nothing the script could see."]),
      "",
      "## Inner pieces that recur",
      "",
      ...((detail.pieces ?? []).length ? detail.pieces.map((piece) => `- ${piece.classes.join(" ")} — ${piece.members} members (${(piece.in ?? []).join(", ")}), sample ${piece.sample?.file}:${piece.sample?.line}`) : ["None found."]),
      "",
    ].join("\n"));
    written.push({ family, brief: path.relative(root, briefFile), target: path.relative(root, targetFile(family)) });
  }
  out({ run: run.id, rebuilds: list.length, needATarget: written.length, briefs: written, then: written.length ? "One agent per brief, then: judge.mjs targets --check" : "Every rebuild has its Target." }, 40);
} else {
  stop(`unknown command "${command}". Use one of: plan, brief, merge, targets.`);
}
