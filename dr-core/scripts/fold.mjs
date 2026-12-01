#!/usr/bin/env node
// dr fold: one question per thing. A Family's consolidation already holds, for its
// members, what the other audits ask one by one: which of them are Duplicates, which
// one nothing uses, which member has no story or lacks a state its siblings have,
// which inner piece recurs. Asking those again beside the consolidation makes the
// owner answer the same question several times, and the answers can contradict.
//
// This script marks each such Finding with `supersededBy: <the consolidation's id>`.
// It stays in its file with everything the audit found. It is not asked while the
// consolidation is open or settled with a change, and comes back as an open question
// when the consolidation is settled as "keep" (see statusOfFinding in lib.mjs).
// It folds; it judges nothing and removes nothing. Run it after consolidate-report.
//
//   fold.mjs [--run <id>]
import fs from "node:fs";
import path from "node:path";
import { projectRoot, loadSettings, resolveRun, readJson, writeJson, countBy, componentsOfFinding, out } from "./lib.mjs";

const root = projectRoot();
const argv = process.argv.slice(2);
loadSettings(root);
const run = resolveRun(argv, root);
const graph = readJson(path.join(run.dir, "graph.json"));
const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
const findingsDir = path.join(run.dir, "findings");
const files = new Map(); // skill -> file content
for (const name of fs.existsSync(findingsDir) ? fs.readdirSync(findingsDir).filter((file) => file.endsWith(".json")).sort() : []) {
  files.set(name.replace(/\.json$/, ""), readJson(path.join(findingsDir, name)));
}
const consolidations = (files.get("consolidate")?.findings ?? []).filter((finding) => finding.kind === "family-consolidation");
const work = readJson(path.join(run.dir, "work", "consolidate.json"), { families: [] }).families ?? [];

// Family -> { id of its consolidation, its members, the files they sit in, the members that are a Frame others build on }
const families = new Map();
for (const finding of consolidations) {
  const name = finding.data?.family;
  const detail = work.find((item) => item.family === name);
  if (!name || !detail) continue;
  const members = detail.members ?? [];
  families.set(name, {
    id: finding.id,
    ids: new Set(members.map((member) => member.id)),
    files: new Set(members.map((member) => member.file)),
    frames: new Set(members.filter((member) => member.role === "frame").map((member) => member.id)),
  });
}
const familyOfComponent = new Map();
for (const [name, family] of families) for (const id of family.ids) familyOfComponent.set(id, name);

// Which consolidation, if any, holds this Finding.
function holderOf(finding) {
  if (finding.kind === "family-consolidation") return null;
  const subjects = (finding.subject ?? []).map(String);
  const components = componentsOfFinding(finding, nodesById);
  switch (finding.kind) {
    // The same components, asked as "are these the same?": the consolidation asks it of the whole Family.
    case "duplicate-candidate":
    case "same-name":
    case "render-confirmed-duplicate": {
      const names = new Set(components.map((node) => familyOfComponent.get(node.id) ?? null));
      return components.length && names.size === 1 && !names.has(null) ? [...names][0] : null;
    }
    // A member nothing uses is the "prune" part of the consolidation.
    case "component-unused":
      return familyOfComponent.get(subjects[0]) ?? null;
    // Story and state gaps of a member that will be rebuilt: the rebuild writes its stories
    // and states (one per Frame, variant and piece). The Frame others build on keeps its own.
    case "story-missing":
    case "story-value-missing":
    case "story-value-unused":
    case "prop-value-unshown":
    case "state-missing": {
      const node = components[0];
      const name = node ? familyOfComponent.get(node.id) : null;
      return name && !families.get(name).frames.has(node.id) ? name : null;
    }
    case "state-inconsistent":
      return families.has(finding.data?.family) ? finding.data.family : null;
    // A Pattern whose every place is inside the Family's own files is one of its pieces.
    case "pattern": {
      const places = finding.data?.files ?? [];
      for (const [name, family] of families) if (places.length && places.every((file) => family.files.has(file))) return name;
      return null;
    }
    default:
      return null;
  }
}

const folded = [];
let cleared = 0;
for (const [skill, file] of files) {
  let changed = false;
  for (const finding of file.findings ?? []) {
    const name = holderOf(finding);
    const holder = name ? families.get(name).id : null;
    if (holder) {
      if (finding.supersededBy !== holder) changed = true;
      finding.supersededBy = holder;
      folded.push({ id: finding.id, kind: finding.kind, family: name });
    } else if (finding.supersededBy) {
      delete finding.supersededBy;
      cleared += 1;
      changed = true;
    }
  }
  if (changed) writeJson(path.join(findingsDir, `${skill}.json`), file);
}

// Each consolidation says what it holds, for the board and the judging agent.
const consolidateFile = files.get("consolidate");
if (consolidateFile) {
  for (const finding of consolidateFile.findings ?? []) {
    if (finding.kind !== "family-consolidation") continue;
    const held = folded.filter((item) => item.family === finding.data?.family);
    finding.data.holds = Object.fromEntries(countBy(held, (item) => item.kind));
    finding.data.heldIds = held.map((item) => item.id).sort();
  }
  writeJson(path.join(findingsDir, "consolidate.json"), consolidateFile);
}

out({
  run: run.id,
  folded: folded.length,
  byFamily: Object.fromEntries(countBy(folded, (item) => item.family)),
  byKind: Object.fromEntries(countBy(folded, (item) => item.kind)),
  cleared,
}, 30);
