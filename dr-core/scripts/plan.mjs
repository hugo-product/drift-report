#!/usr/bin/env node
// dr plan: cuts the settled Decisions into Lots, and writes for each Lot a packet
// that holds everything the rework needs, so that a Lot can be done from its packet
// alone, whatever the code has become since the audit.
//
//   plan.mjs [--run <id>] [--replan]
//
// How the cut is made:
//   - Tokens first: one Lot per scale, one for colours and stray values. What uses a
//     scale comes after it.
//   - Then one Lot per Family, top to bottom: its Frames and variants, its members,
//     their call sites, their stories and states together. A Family is never cut into
//     "components", then "wiring", then "stories". A rebuild that touches more files
//     than a Lot may hold is cut in stages that each leave the interface working:
//     the Frames, variants and pieces with their stories; then the members, a
//     look-alike group at a time, each with the call sites it changes; then the
//     removal of what nothing uses any more.
//   - Then what belongs to no Family (a Duplicate across Families, a Pattern).
//   - Last, the Storybook tree: titles, orphan stories.
// A Lot depends on another only when it cannot be done before it (the stages of one
// rebuild). Otherwise the order is enough: Lots are done one at a time, in order.
//
// The plan is frozen: a Lot that exists is left as it is. Decisions settled since
// are cut into new Lots. --replan cuts again the Lots that were not started.
//
// Writes .dr/plan/lots.json, .dr/plan/plan.md and .dr/plan/packets/<lot>.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DR_DIR, projectRoot, loadSettings, resolveRun, readJson, writeJson, writeText,
  loadFindings, mdTable, isReadOnly, familyIndex, componentsOfFinding, filesOfFinding, out,
} from "./lib.mjs";

const root = projectRoot();
const argv = process.argv.slice(2);
const settings = loadSettings(root);
const defaults = readJson(new URL("../defaults.json", import.meta.url), {});
const lotMaxFiles = Number({ ...defaults.thresholds, ...settings.thresholds }.lotMaxFiles) || 25;
const suite = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const run = resolveRun(argv, root);
const graph = readJson(path.join(run.dir, "graph.json"));
const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
const families = familyIndex(run.dir, graph, settings);
const findings = new Map(loadFindings(run.dir).map((finding) => [finding.id, finding]));
const consolidate = readJson(path.join(run.dir, "work", "consolidate.json"), { families: [] }).families ?? [];
const tokenFacts = readJson(path.join(run.dir, "facts", "tokens.json"), { tokens: [] }).tokens ?? [];
const tokenFile = new Map(tokenFacts.map((token) => [`t:${token.name}`, token.declarations?.[0]?.file]));
const ledger = readJson(path.join(root, DR_DIR, "decisions.json"), { version: 1, decisions: {} }).decisions ?? {};
const planDir = path.join(root, DR_DIR, "plan");
const lotsFile = path.join(planDir, "lots.json");
const planFile = path.join(planDir, "plan.md");
const previous = readJson(lotsFile, { lots: [] }).lots ?? [];
const kept = argv.includes("--replan") ? previous.filter((lot) => lot.status !== "planned") : previous;
const inALot = new Set(kept.flatMap((lot) => lot.decisions ?? []));

// ---- What each Decision touches -------------------------------------------------

const TOKEN_KIND = /^(token-|raw-color|recurring-value|scale-|font-alias|breakpoint-oneoff|inline-style)/;
const CHANGES_CALL_SITES = /^(merge|variant|remove|rename|rebuild|remove-value|extract-component|variant-of-existing)/;
const storyFilesOf = (node) => [...new Set([...(node.data?.stories ?? []), ...(node.data?.shownIn ?? [])].map((id) => nodes.get(id)?.file).filter(Boolean))];

function filesOf(finding, choice) {
  const files = new Set(filesOfFinding(finding, nodes));
  for (const subject of finding.subject ?? []) if (tokenFile.get(String(subject))) files.add(tokenFile.get(String(subject)));
  for (const node of componentsOfFinding(finding, nodes)) {
    if (CHANGES_CALL_SITES.test(choice)) for (const file of node.data?.uses?.files ?? []) files.add(file);
    if (/story|state|merge|variant|rebuild|remove/.test(choice)) for (const file of storyFilesOf(node)) files.add(file);
  }
  if (finding.kind === "family-consolidation") {
    const detail = consolidate.find((item) => item.family === finding.data?.family);
    for (const member of detail?.members ?? []) {
      const node = nodes.get(member.id);
      if (!node) continue;
      files.add(node.file);
      for (const file of node.data?.uses?.files ?? []) files.add(file);
      for (const file of storyFilesOf(node)) files.add(file);
    }
  }
  return [...files].sort();
}
function familyOf(finding) {
  if (finding.data?.family && !/^\(/.test(finding.data.family)) return finding.data.family;
  return componentsOfFinding(finding, nodes).map((node) => families.get(node.id)).find(Boolean) ?? null;
}

const leftOut = [];
const items = [];
for (const entry of Object.values(ledger).sort((a, b) => a.findingId.localeCompare(b.findingId))) {
  if (entry.status !== "settled" || entry.choice === "keep" || entry.choice === "not-applicable" || inALot.has(entry.findingId)) continue;
  const finding = findings.get(entry.findingId);
  if (!finding) {
    leftOut.push({ findingId: entry.findingId, title: entry.title, reason: `Its Finding is not in run ${run.id}: it may already be reworked.` });
    continue;
  }
  const all = filesOf(finding, entry.choice);
  const files = all.filter((file) => !isReadOnly(file, settings));
  const blocked = all.filter((file) => isReadOnly(file, settings));
  if (!files.length) {
    leftOut.push({ findingId: entry.findingId, title: entry.title, reason: blocked.length ? `Every file it touches is read-only (${blocked.slice(0, 4).join(", ")}).` : "No file could be worked out for it." });
    continue;
  }
  items.push({ entry, finding, files, blocked, family: familyOf(finding) });
}

// ---- Buckets --------------------------------------------------------------------

const SCALE_TITLE = { "scale-text-size": "One text size scale", "scale-spacing": "One spacing scale", "scale-radius": "One radius scale", "scale-shadow": "One shadow scale" };
function bucketOf(item) {
  const { finding, family } = item;
  const kind = finding.kind;
  if (SCALE_TITLE[kind]) return { key: `1:${kind}`, group: "tokens", title: SCALE_TITLE[kind] };
  if (TOKEN_KIND.test(kind)) return { key: "2:values", group: "tokens", title: "Colours, tokens and stray values brought to the tokens" };
  if (kind === "story-title" || kind === "story-orphan" || /^blueprint-/.test(kind)) return { key: "9:storybook", group: "storybook", title: "The Storybook tree: every story where the chosen tree puts it, no orphan story" };
  if (family) return { key: `3:family:${family}`, group: "family", family, title: `The ${family} family` };
  if (/^(duplicate-candidate|same-name|render-confirmed-duplicate|pattern)$/.test(kind)) return { key: `4:one:${finding.id}`, group: "single", title: `${finding.title} (${item.entry.choice})` };
  return { key: `5:components:${finding.zone}`, group: "components", title: `Components in no Family, in ${finding.zone}` };
}
const buckets = new Map();
for (const item of items) {
  const bucket = bucketOf(item);
  if (!buckets.has(bucket.key)) buckets.set(bucket.key, { ...bucket, items: [] });
  buckets.get(bucket.key).items.push(item);
}
const reachOf = (item) => (item.finding.reach?.screens ?? 0) * 1000 + (item.finding.reach?.uses ?? 0);

// ---- Lots -----------------------------------------------------------------------

const CHECKS = {
  tokens: "Open the review page of the Lot: every component whose drawing changed is listed, before beside after. Nothing should look different unless the Decision says so (a value brought to its neighbour is meant to move by that much, and no more).",
  family: "Open the review page of the Lot: each member before, and what it became. Then the stories of the Family: one per Frame, per variant value and per piece. Then the most reused screen in its Reach. Every data source, handler and state the old components had is still there.",
  single: "Open the review page of the Lot, then each place the change touches, at phone and desktop widths.",
  components: "Open the review page of the Lot and the stories it names: each renders without error and shows what its Decision says.",
  storybook: "Storybook builds. Its sidebar matches the chosen tree. No screen changed: the review page of the Lot must list no changed component.",
};
const EFFORTS = ["XS", "S", "M", "L"];
const drafts = [];
const pack = (list, filesOfEntry) => {
  const parts = [];
  let current = null;
  for (const entry of list) {
    const merged = current ? new Set([...current.files, ...filesOfEntry(entry)]) : null;
    if (!current || merged.size > lotMaxFiles) {
      current = { entries: [], files: new Set() };
      parts.push(current);
    }
    current.entries.push(entry);
    for (const file of filesOfEntry(entry)) current.files.add(file);
  }
  return parts;
};

for (const bucket of [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key))) {
  const files = [...new Set(bucket.items.flatMap((item) => item.files))].sort();
  const rebuild = bucket.items.find((item) => item.finding.kind === "family-consolidation");
  const base = { group: bucket.group, family: bucket.family ?? null, bucket: bucket.key, reach: Math.max(...bucket.items.map(reachOf)) };
  const detail = rebuild ? consolidate.find((entry) => entry.family === bucket.family) : null;

  // A rebuild too large for one Lot: stages that each leave the interface working.
  if (rebuild && detail && files.length > lotMaxFiles) {
    const usable = (list) => list.filter((file) => !isReadOnly(file, settings));
    const memberNode = (member) => nodes.get(member.id);
    const frames = detail.members.filter((member) => member.role === "frame");
    const frameFiles = usable([...new Set(frames.flatMap((member) => [memberNode(member)?.file, ...storyFilesOf(memberNode(member) ?? {})]).filter(Boolean))]);
    drafts.push({ ...base, stage: "frames", title: `${bucket.family}: the Frames, their variants and pieces, with their stories`, items: [], serves: [rebuild.entry.findingId], files: frameFiles, note: "No call site changes in this stage: the old members keep working beside the new Frames." });
    const groupOf = new Map();
    for (const group of detail.groups ?? []) for (const id of group.ids) groupOf.set(id, group.group);
    const movers = detail.members
      .filter((member) => member.role !== "frame" && member.role !== "unused" && !memberNode(member)?.readOnly)
      .sort((a, b) => (groupOf.get(a.id) ?? 99) - (groupOf.get(b.id) ?? 99) || String(a.builtOn?.[0] ?? "").localeCompare(String(b.builtOn?.[0] ?? "")) || b.callSites - a.callSites);
    const filesOfMember = (member) => usable([...new Set([memberNode(member)?.file, ...(memberNode(member)?.data?.uses?.files ?? []), ...storyFilesOf(memberNode(member) ?? {})].filter(Boolean))]);
    const parts = pack(movers, filesOfMember);
    parts.forEach((part, index) => {
      drafts.push({
        ...base, stage: `members-${index + 1}`, title: `${bucket.family}: ${part.entries.slice(0, 3).map((member) => member.name).join(", ")}${part.entries.length > 3 ? ` and ${part.entries.length - 3} more` : ""} moved onto the Frames`,
        items: [], serves: [rebuild.entry.findingId], files: [...part.files].sort(), members: part.entries.map((member) => member.id),
        note: "Each member of this stage goes where the Target says, with the call sites it changes. Members of other stages are left as they are.",
      });
    });
    drafts.push({
      ...base, stage: "close", title: `${bucket.family}: what nothing uses any more is removed, the Family is as the Target says`,
      items: bucket.items, files: usable([...new Set([...detail.members.filter((member) => member.role === "unused").map((member) => memberNode(member)?.file).filter(Boolean), ...bucket.items.filter((item) => item !== rebuild).flatMap((item) => item.files)])]).sort(),
      note: "The last stage: removals, and the other Decisions about this Family's components.",
    });
    continue;
  }
  if (files.length <= lotMaxFiles || bucket.items.length === 1) {
    drafts.push({ ...base, title: rebuild ? `${bucket.family}: the Family rebuilt as its Target says` : bucket.title, items: bucket.items, files });
    continue;
  }
  const parts = pack(bucket.items.sort((a, b) => reachOf(b) - reachOf(a) || a.finding.id.localeCompare(b.finding.id)), (item) => item.files);
  parts.forEach((part, index) => drafts.push({ ...base, title: `${bucket.title} (part ${index + 1} of ${parts.length})`, items: part.entries, files: [...part.files].sort() }));
}

let nextNumber = Math.max(0, ...previous.map((lot) => Number(/(\d+)$/.exec(lot.id ?? "")?.[1] ?? 0))) + 1;
const newLots = drafts.map((draft) => {
  const efforts = draft.items.map((item) => EFFORTS.indexOf(item.finding.effort)).filter((index) => index >= 0);
  const id = `lot-${String(nextNumber).padStart(2, "0")}`;
  nextNumber += 1;
  return {
    id, title: draft.title, kind: draft.group, family: draft.family, stage: draft.stage ?? null, bucket: draft.bucket,
    decisions: draft.items.map((item) => item.entry.findingId).sort(),
    serves: draft.serves ?? [],
    members: draft.members ?? null,
    files: draft.files,
    readOnlyBlocked: [...new Set(draft.items.flatMap((item) => item.blocked))].sort(),
    effort: efforts.length ? EFFORTS[Math.max(...efforts)] : null,
    dependsOn: [], order: 0, reach: draft.reach,
    note: draft.note ?? null,
    check: CHECKS[draft.group] ?? CHECKS.single,
    status: "planned",
    run: run.id,
  };
});
// The stages of one rebuild wait for each other; nothing else does.
const stagesOf = new Map();
for (const lot of newLots) if (lot.stage) {
  if (!stagesOf.has(lot.bucket)) stagesOf.set(lot.bucket, []);
  stagesOf.get(lot.bucket).push(lot);
}
for (const stages of stagesOf.values()) {
  const [frames, ...rest] = stages;
  const close = rest.at(-1);
  for (const lot of rest.slice(0, -1)) lot.dependsOn = [frames.id];
  close.dependsOn = stages.filter((lot) => lot !== close).map((lot) => lot.id);
}
const lots = [...kept.map((lot) => ({ ...lot })), ...newLots];
const familyRank = new Map();
for (const lot of lots) if (lot.kind === "family") familyRank.set(lot.family, Math.max(familyRank.get(lot.family) ?? 0, lot.reach ?? 0));
const orderKey = (lot) => [
  lot.status === "done" ? 0 : 1,
  String(lot.bucket ?? "8").split(":")[0],
  lot.kind === "family" ? String(9e9 - (familyRank.get(lot.family) ?? 0)).padStart(12, "0") + lot.family : String(9e9 - (lot.reach ?? 0)).padStart(12, "0"),
  lot.id,
].join("|");
lots.sort((a, b) => orderKey(a).localeCompare(orderKey(b)));
lots.forEach((lot, index) => {
  lot.order = index + 1;
});

// ---- Packets --------------------------------------------------------------------

const optionLabel = (finding, key) => (finding?.options ?? []).find((option) => option.key === key)?.label ?? key;
const propText = (prop) => `${prop.name}${prop.optional ? "?" : ""}${prop.values?.length ? `: ${prop.values.join(" | ")}` : ""}${prop.default !== undefined ? ` (default ${prop.default})` : ""}`;
function packetOf(lot) {
  const decisionIds = [...new Set([...(lot.decisions ?? []), ...(lot.serves ?? [])])];
  const entries = decisionIds.map((id) => ({ entry: ledger[id], finding: findings.get(id) })).filter((item) => item.entry);
  const byOwner = entries.filter((item) => !String(item.entry.by ?? "").startsWith("policy:"));
  const byPolicy = entries.filter((item) => String(item.entry.by ?? "").startsWith("policy:"));
  const componentIds = new Set(lot.members ?? []);
  if (!lot.members) for (const { finding } of entries) for (const node of finding ? componentsOfFinding(finding, nodes) : []) componentIds.add(node.id);
  const detail = lot.family ? consolidate.find((item) => item.family === lot.family) : null;
  const rebuilding = entries.some((item) => item.finding?.kind === "family-consolidation");
  if (rebuilding && detail && (!lot.stage || lot.stage === "frames" || lot.stage === "close")) for (const member of detail.members) if (!lot.stage || member.role === "frame" || (lot.stage === "close" && member.role === "unused")) componentIds.add(member.id);
  const components = [...componentIds].map((id) => nodes.get(id)).filter(Boolean).sort((a, b) => (b.data?.uses?.callSites ?? 0) - (a.data?.uses?.callSites ?? 0));
  const targetPath = lot.family ? path.join(planDir, "targets", `${lot.family}.json`) : null;
  const target = rebuilding && targetPath && fs.existsSync(targetPath) ? fs.readFileSync(targetPath, "utf8").trim() : null;
  const lines = [
    `# ${lot.id}: ${lot.title}`,
    "",
    `Order ${lot.order}. Depends on ${(lot.dependsOn ?? []).join(", ") || "nothing"}. Cut from run ${lot.run}.`,
    `Before touching a file, read \`${path.join(suite, "dr-rework", "rules.md")}\`. This packet is all you need to know about the Lot; the files it names are what you read in the project.`,
    "",
    ...(lot.note ? [`**This stage.** ${lot.note}`, ""] : []),
    "## Decisions the owner settled one by one",
    "",
    ...(byOwner.length
      ? byOwner.flatMap(({ entry, finding }) => [
        `- **${entry.title}** → \`${entry.choice}\`: ${optionLabel(finding, entry.choice)}.${entry.note ? ` The owner's words: "${entry.note}"` : ""}${(lot.serves ?? []).includes(entry.findingId) ? " (this Lot is one stage of it)" : ""}  \`${entry.findingId}\``,
        ...(finding?.judgement ? [`  - What an agent read: ${finding.judgement}`] : []),
      ])
      : ["None: this Lot applies the owner's Policies only."]),
    "",
  ];
  if (byPolicy.length) {
    lines.push("## Decisions settled by the owner's Policies", "");
    const groups = new Map();
    for (const { entry } of byPolicy) {
      const key = `${entry.kind} → ${entry.choice}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    }
    for (const [key, list] of groups) {
      lines.push(`- **${key}** (${list.length}): ${optionLabel(findings.get(list[0].findingId), list[0].choice).replace(/"[^"]*"|`[^`]*`/g, "…")}`);
      for (const entry of list.slice(0, 40)) lines.push(`  - ${entry.title}  \`${entry.findingId}\``);
      if (list.length > 40) lines.push(`  - …and ${list.length - 40} more, in \`${path.relative(root, lotsFile)}\` under ${lot.id}.`);
    }
    lines.push("");
  }
  if (rebuilding) {
    lines.push("## Target", "");
    if (target) lines.push(`Where every member of the ${lot.family} family goes. A member listed under \`unread\` was placed without being read: read it before moving it.`, "", "```json", target, "```", "");
    else lines.push(`No Target file yet (\`${path.relative(root, targetPath)}\`). Stop: the Target is written before the rebuild (\`judge.mjs targets\`).`, "");
  }
  if (components.length) {
    lines.push("## Components", "");
    lines.push(mdTable(["Component", "File", "Props", "Call sites", "Stories"], components.slice(0, 60).map((node) => [
      node.name + (node.readOnly ? " (read-only)" : ""), `${node.file}:${node.line ?? ""}`,
      (node.data?.props ?? []).map(propText).join("; ") || (node.data?.extends?.length ? `from ${node.data.extends.join(", ")}` : ""),
      `${node.data?.uses?.callSites ?? 0}${(node.data?.uses?.files ?? []).length ? `: ${node.data.uses.files.slice(0, 8).join(", ")}${node.data.uses.files.length > 8 ? "…" : ""}` : ""}`,
      storyFilesOf(node).join(", ") || "none",
    ])), "");
    const values = components.flatMap((node) => Object.entries(node.data?.uses?.props ?? {}).filter(([, use]) => Object.keys(use.values ?? {}).length).map(([prop, use]) => `${node.name}.${prop}: ${Object.entries(use.values).map(([value, count]) => `${value} ×${count}`).join(", ")}${use.dynamic ? `, ${use.dynamic} set at run time` : ""}`));
    if (values.length) lines.push("What the app passes today:", "", ...values.slice(0, 60).map((line) => `- ${line}`), "");
  }
  lines.push(`## Files this Lot may change (${(lot.files ?? []).length})`, "", ...(lot.files ?? []).map((file) => `- \`${file}\``), "");
  lines.push("A new file (a new Frame, a new story) is created beside the files above. Any other existing file that turns out to be needed is reported before it is touched.", "");
  if ((lot.readOnlyBlocked ?? []).length) lines.push("## Read-only: never edited", "", ...lot.readOnlyBlocked.map((file) => `- \`${file}\``), "");
  lines.push("## Check", "", lot.check ?? "", "");
  return `${lines.join("\n").trimEnd()}\n`;
}
for (const lot of lots) {
  if (lot.status !== "planned") continue;
  lot.packet = path.relative(root, path.join(planDir, "packets", `${lot.id}.md`));
  writeText(path.join(root, lot.packet), packetOf(lot));
}
for (const lot of previous) if (!lots.some((item) => item.id === lot.id) && lot.packet) fs.rmSync(path.join(root, lot.packet), { force: true });

writeJson(lotsFile, { version: 2, generatedAt: new Date().toISOString(), run: run.id, lots });

// ---- plan.md --------------------------------------------------------------------

const lines = [
  "# Plan",
  "",
  `${lots.length} Lot${lots.length === 1 ? "" : "s"} for ${new Set(lots.flatMap((lot) => [...(lot.decisions ?? []), ...(lot.serves ?? [])])).size} settled Decisions, touching ${new Set(lots.flatMap((lot) => lot.files ?? [])).size} files. A Lot holds at most ${lotMaxFiles} files unless one Decision alone reaches more.`,
  "Lots are done one at a time, in this order. Each has a packet that holds everything its rework needs.",
  "",
  lots.length
    ? mdTable(["Order", "Lot", "Result", "Decisions", "Files", "Depends on", "Status"], lots.map((lot) => [lot.order, lot.id, lot.title, (lot.decisions ?? []).length || `stage of ${(lot.serves ?? []).length}`, (lot.files ?? []).length, (lot.dependsOn ?? []).join(", ") || "", lot.status]))
    : "Nothing to plan yet: no settled Decision asks for a change.",
  "",
];
if (leftOut.length) lines.push("## Left out", "", mdTable(["Finding", "Why", "Id"], leftOut.map((item) => [item.title ?? "", item.reason, item.findingId])), "");
writeText(planFile, `${lines.join("\n").trimEnd()}\n`);

const planned = lots.filter((lot) => lot.status === "planned");
const needTarget = planned.filter((lot) => lot.kind === "family" && (lot.decisions.concat(lot.serves ?? [])).some((id) => findings.get(id)?.kind === "family-consolidation") && !fs.existsSync(path.join(planDir, "targets", `${lot.family}.json`))).map((lot) => lot.family);
out({
  run: run.id,
  lots: lots.length, planned: planned.length, newLots: newLots.length, keptAsTheyWere: kept.length,
  decisions: new Set(lots.flatMap((lot) => lot.decisions ?? [])).size,
  files: new Set(lots.flatMap((lot) => lot.files ?? [])).size,
  order: lots.filter((lot) => lot.status !== "done").map((lot) => `${lot.order}. ${lot.id} ${lot.title} (${(lot.files ?? []).length} files)`),
  overTheLimit: lots.filter((lot) => (lot.files ?? []).length > lotMaxFiles).map((lot) => lot.id),
  leftOut: leftOut.map((item) => `${item.title ?? item.findingId}: ${item.reason}`),
  ...(needTarget.length ? { needATarget: [...new Set(needTarget)], then: "judge.mjs targets, one agent per brief, then plan.mjs --replan so the packets hold the Targets" } : {}),
  wrote: [path.relative(root, lotsFile), path.relative(root, planFile), path.relative(root, path.join(planDir, "packets"))],
}, 12);
