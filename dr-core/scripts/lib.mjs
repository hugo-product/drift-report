// Shared helpers for the DR suite scripts. Node 20+, no dependencies.
// The audited project's own `typescript` package is used for parsing.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";

export const DR_DIR = ".dr";

export function projectRoot() {
  return process.cwd();
}

export function fail(message) {
  process.stderr.write(`dr: ${message}\n`);
  process.exit(1);
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    if (fallback !== undefined) return fallback;
    throw error;
  }
}

export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(data, null, 1)}\n`);
  fs.renameSync(tmp, file);
}

export function writeText(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

export function loadSettings(root = projectRoot()) {
  const file = path.join(root, DR_DIR, "settings.json");
  if (!fs.existsSync(file)) fail(`no ${DR_DIR}/settings.json here. Run /dr first: it sets the project up.`);
  return readJson(file);
}

export function loadTypeScript(root = projectRoot()) {
  try {
    const require = createRequire(path.join(root, "package.json"));
    return require("typescript");
  } catch {
    fail("the project has no `typescript` package installed; the scan needs it.");
  }
}

export function git(args, root = projectRoot()) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

// ---- Runs -----------------------------------------------------------------

export function runsDir(root = projectRoot()) {
  return path.join(root, DR_DIR, "runs");
}

export function listRuns(root = projectRoot()) {
  const dir = runsDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => fs.existsSync(path.join(dir, name, "graph.json")))
    .sort();
}

// Resolves `--run <id>`; defaults to the latest run.
export function resolveRun(argv = process.argv.slice(2), root = projectRoot()) {
  const index = argv.indexOf("--run");
  const runs = listRuns(root);
  const id = index >= 0 ? argv[index + 1] : runs.at(-1);
  if (!id || !runs.includes(id)) fail("no run found. Run /dr-audit first.");
  return { id, dir: path.join(runsDir(root), id) };
}

export function argValue(name, argv = process.argv.slice(2)) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

// ---- Globs ----------------------------------------------------------------

const globCache = new Map();
export function globToRegExp(glob) {
  if (globCache.has(glob)) return globCache.get(glob);
  let out = "";
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (char === "*") {
      if (glob[i + 1] === "*") {
        out += ".*";
        i += 1;
        if (glob[i + 1] === "/") i += 1;
      } else out += "[^/]*";
    } else if (char === "?") out += "[^/]";
    else if (char === "{") out += "(?:";
    else if (char === "}") out += ")";
    else if (char === ",") out += "|";
    else out += char.replace(/[.+^$()|[\]\\]/g, "\\$&");
  }
  const regexp = new RegExp(`^${out}$`);
  globCache.set(glob, regexp);
  return regexp;
}

export function matchesAny(file, globs = []) {
  return globs.some((glob) => globToRegExp(glob).test(file));
}

export function zoneOf(file, settings) {
  for (const zone of settings.zones ?? []) {
    if (matchesAny(file, zone.include)) return zone.name;
  }
  return "unzoned";
}

export function isReadOnly(file, settings) {
  return matchesAny(file, settings.readOnly ?? []);
}

// ---- Files ----------------------------------------------------------------

const ALWAYS_SKIP = new Set(["node_modules", ".git", ".next", "dist", "build", "out", "coverage", "storybook-static", DR_DIR]);

export function walk(root, dirs, exclude = []) {
  const found = [];
  const visit = (rel) => {
    const abs = path.join(root, rel);
    let entries;
    try {
      entries = fs.readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (ALWAYS_SKIP.has(entry.name)) continue;
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (matchesAny(child, exclude)) continue;
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) found.push(child);
    }
  };
  for (const dir of dirs) visit(dir);
  return found.sort();
}

// ---- Findings -------------------------------------------------------------

// A finding id is stable across runs: it depends on the kind and the subject,
// never on counts or wording, so the decision ledger can refer to it.
// A Finding about a group whose members come and go (look-alike components, the
// places a Pattern recurs) passes `idKey`: what the group is anchored on. Its id then
// survives a member being added or removed, and the subject still lists the members.
export function findingId(kind, subject) {
  const key = `${kind}|${[].concat(subject).map(String).sort().join("|")}`;
  return `${kind}-${crypto.createHash("sha1").update(key).digest("hex").slice(0, 8)}`;
}

// What a Finding asks of the owner:
//   divergence  two things disagree, or look alike, and only the owner's eye can say
//               which is meant: it goes on the decision board, one card each;
//   policy      the same question asked once per component (no story, a state its
//               siblings have, a token nothing uses): the owner settles the kind once
//               with a Policy, and only the exceptions are asked one by one;
//   info        nothing to choose.
const POLICY_KINDS = new Set([
  "story-missing", "story-orphan", "story-outdated-arg", "story-value-missing", "prop-value-unshown", "story-title",
  "state-missing", "state-inconsistent", "token-unused", "token-undeclared", "breakpoint-oneoff", "inline-style", "component-unused",
]);
export function classOfFinding({ kind, options = [], data = {} }) {
  if (options.length < 2) return "info";
  // A colour a token already holds exactly changes nothing on screen: a rule can settle it.
  if (kind === "raw-color") return (data.matchingTokens ?? []).length ? "policy" : "divergence";
  // No visible keyboard focus on something a person operates is an accessibility gap: always shown one by one.
  if (kind === "state-missing" && (data.missing ?? []).includes("focus") && ["interactive", "input"].includes(data.stateKind)) return "divergence";
  return POLICY_KINDS.has(kind) ? "policy" : "divergence";
}

export function finding({ kind, title, subject, zone, evidence = [], reach, options = [], data, confidence, idKey }) {
  return {
    id: findingId(kind, idKey ?? subject),
    kind,
    class: classOfFinding({ kind, options, data: data ?? {} }),
    title,
    subject: [].concat(subject),
    zone: zone ?? "unzoned",
    reach: reach ?? { screens: 0, uses: 0 },
    effort: null, // XS | S | M | L, set by a judging agent
    confidence: confidence ?? null, // 0..1, set by a script signal or a judging agent
    evidence,
    options, // [{ key, label }]
    recommendation: null, // an option key, set by a judging agent
    judgement: null, // free text from a judging agent
    source: "script",
    data: data ?? {},
  };
}

export function writeFindings(runDir, name, findings, summary = {}) {
  writeJson(path.join(runDir, "findings", `${name}.json`), {
    generatedBy: `dr-${name}`,
    generatedAt: new Date().toISOString(),
    summary,
    findings,
  });
}

export function loadFindings(runDir) {
  const dir = path.join(runDir, "findings");
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json"))
    .flatMap((name) => readJson(path.join(dir, name)).findings ?? []);
}

// ---- Tailwind class helpers ------------------------------------------------

// "md:hover:bg-[#fff]/50" -> { variants: ["md","hover"], utility: "bg-[#fff]/50" }
export function splitClass(token) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const char of token) {
    if (char === "[" || char === "(") depth += 1;
    if (char === "]" || char === ")") depth -= 1;
    if (char === ":" && depth === 0) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  let utility = current;
  let important = false;
  if (utility.startsWith("!")) {
    utility = utility.slice(1);
    important = true;
  } else if (utility.endsWith("!")) {
    utility = utility.slice(0, -1);
    important = true;
  }
  return { variants: parts, utility, important };
}

export function tokenizeClasses(text) {
  const tokens = [];
  let depth = 0;
  let current = "";
  for (const char of text) {
    if (char === "[" || char === "(") depth += 1;
    if (char === "]" || char === ")") depth = Math.max(0, depth - 1);
    if (/\s/.test(char) && depth === 0) {
      if (current) tokens.push(current);
      current = "";
    } else current += char;
  }
  if (current) tokens.push(current);
  return tokens;
}

export function mdTable(headers, rows) {
  const escape = (cell) => String(cell ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(escape).join(" | ")} |`),
  ].join("\n");
}

export function countBy(items, keyOf) {
  const counts = new Map();
  for (const item of items) {
    const key = keyOf(item);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}

// ---- What changed between two runs -------------------------------------------

// Files changed in the working tree at the time of a call (tracked and untracked).
export function dirtyFilesNow(root = projectRoot()) {
  return git(["status", "--porcelain", "--untracked-files=all"], root)
    .split("\n")
    .filter(Boolean)
    .map((line) => line.replace(/^\s*[A-Z?!]{1,2}\s+/, "").split(" -> ").pop().replace(/^"|"$/g, ""))
    .filter((file) => !file.startsWith(`${DR_DIR}/`))
    .sort();
}

// The uncommitted files with a hash of what each holds, so that two runs made on the
// same uncommitted work are not told apart. A deleted file has the hash null.
export function dirtyState(root = projectRoot()) {
  const dirtyFiles = dirtyFilesNow(root);
  const dirtyHashes = {};
  for (const file of dirtyFiles) {
    try {
      dirtyHashes[file] = crypto.createHash("sha1").update(fs.readFileSync(path.join(root, file))).digest("hex").slice(0, 12);
    } catch {
      dirtyHashes[file] = null;
    }
  }
  return { dirty: dirtyFiles.length > 0, dirtyFiles, dirtyHashes };
}

// Files that differ between two runs: the commits' diff plus what was uncommitted
// when each run was made. `known` is false when that cannot be worked out.
export function changedBetween(beforeMeta = {}, nowMeta = {}, root = projectRoot()) {
  const a = beforeMeta.commit || "";
  const b = nowMeta.commit || "";
  if (!a || !b) return { known: false, files: [], note: "At least one of the two runs has no commit recorded (the project was not a Git repository then), so the changed files are not known." };
  let files = [];
  let note;
  if (a === b) note = "Both runs were made on the same commit.";
  else if (!git(["cat-file", "-t", a], root) || !git(["cat-file", "-t", b], root)) {
    return { known: false, files: [], note: "One of the two commits is no longer in this repository, so the changed files are not known." };
  } else {
    files = git(["diff", "--name-only", a, b], root).split("\n").filter(Boolean);
    note = `${files.length} file${files.length === 1 ? "" : "s"} changed between ${a.slice(0, 7)} and ${b.slice(0, 7)}.`;
  }
  const unlisted = [beforeMeta, nowMeta].filter((meta) => meta.dirty && !Array.isArray(meta.dirtyFiles));
  if (unlisted.length) {
    return { known: false, files: [...new Set(files)].sort(), note: `${note} At least one run was made with uncommitted changes that were not listed (a run made before the scan recorded them), so the full list is not known.` };
  }
  const hashOf = (meta, file) => ((meta.dirtyFiles ?? []).includes(file) ? meta.dirtyHashes?.[file] ?? "?" : "clean");
  const uncommitted = [...new Set([...(beforeMeta.dirtyFiles ?? []), ...(nowMeta.dirtyFiles ?? [])])]
    .filter((file) => a !== b || hashOf(beforeMeta, file) === "?" || hashOf(beforeMeta, file) !== hashOf(nowMeta, file));
  if (uncommitted.length) note += ` ${uncommitted.length} more file${uncommitted.length === 1 ? " was" : "s were"} uncommitted and differed between the two.`;
  return { known: true, files: [...new Set([...files, ...uncommitted])].sort(), note };
}

// ---- Findings, their files and their components -------------------------------

const FILE_LIKE = /^[^:#]+\.(tsx?|jsx?|mjs|cjs|css|scss|mdx?|json|svg)$/i;

// The files a Finding is about: its subject's files, then its evidence.
export function filesOfFinding(finding, nodesById = new Map()) {
  const files = new Set();
  const add = (file) => {
    if (typeof file === "string" && FILE_LIKE.test(file)) files.add(file);
  };
  for (const subject of finding.subject ?? []) {
    const text = String(subject);
    const node = nodesById.get(text);
    if (node?.file) add(node.file);
    else if (/^[cysm]:/.test(text)) add(text.slice(2).split("#")[0]);
    else if (text.startsWith("file:")) add(text.slice(5));
    else add(text);
  }
  for (const item of finding.evidence ?? []) add(item?.file);
  for (const item of Array.isArray(finding.data?.files) ? finding.data.files : []) add(typeof item === "string" ? item : item?.file);
  for (const item of Array.isArray(finding.data?.where) ? finding.data.where : []) add(item); // every file a value sits in, beyond the evidence shown
  return [...files].sort();
}

// The component nodes a Finding is about (a story stands for the component it names).
export function componentsOfFinding(finding, nodesById) {
  const out = [];
  for (const subject of finding.subject ?? []) {
    const node = nodesById.get(String(subject));
    if (node?.kind === "component") out.push(node);
    else if (node?.kind === "story" && node.data?.component && nodesById.get(node.data.component)) out.push(nodesById.get(node.data.component));
  }
  return [...new Set(out)];
}

// Component id -> Family name: from the components report when it ran, else from the family words.
export function familyIndex(runDir, graph, settings) {
  const index = new Map();
  const families = readJson(path.join(runDir, "work", "families.json"), { families: [] }).families ?? [];
  for (const family of families) for (const member of family.members ?? []) index.set(member.id, family.name);
  if (index.size) return index;
  const defaults = readJson(new URL("../defaults.json", import.meta.url), {});
  const words = new Set(settings.familyWords ?? defaults.familyWords ?? []);
  for (const node of graph.nodes ?? []) {
    if (node.kind !== "component") continue;
    const parts = String(node.name ?? "").match(/[A-Z]+(?![a-z])|[A-Z][a-z0-9]*/g) ?? [];
    for (let i = parts.length - 1; i >= 0; i -= 1) {
      if (words.has(parts[i])) {
        index.set(node.id, parts[i]);
        break;
      }
    }
  }
  return index;
}

const SYSTEM_WIDE = /^(scale-|raw-color|recurring-value|token-|font-alias|breakpoint-oneoff|inline-style)/;
// Does a Finding belong to a focus? The focus is one word or path from the owner:
// a Zone, a Family, a component name, or part of a file path. Case does not matter.
export function inFocus(finding, focus, { nodesById, families }) {
  const want = String(focus ?? "").trim().toLowerCase();
  if (!want) return true;
  if (String(finding.zone ?? "").toLowerCase() === want) return true;
  for (const node of componentsOfFinding(finding, nodesById)) {
    if (String(node.name).toLowerCase() === want) return true;
    if (String(families.get(node.id) ?? "").toLowerCase() === want) return true;
  }
  if (String(finding.data?.family ?? "").toLowerCase() === want) return true;
  if (want.length < 3) return false;
  // Part of a path. A Finding about the whole system (a scale, a colour, a token) sits in many
  // files and would match any word: it belongs to a path only when the focus is written as one.
  if (SYSTEM_WIDE.test(finding.kind) && !want.includes("/")) return false;
  return filesOfFinding(finding, nodesById).some((file) => file.toLowerCase().includes(want));
}

export const offersChoice = (finding) => (finding.options ?? []).length >= 2;
export const isJudged = (finding) => finding.source === "agent" || Boolean(finding.recommendation);
export const classOf = (finding) => finding.class ?? classOfFinding(finding);

// ---- Where a Finding stands ----------------------------------------------------

export function loadLedger(root = projectRoot()) {
  return readJson(path.join(root, DR_DIR, "decisions.json"), { decisions: {} }).decisions ?? {};
}

// info      nothing to choose
// settled, applied, deferred   as the Decision ledger says
// folded    the question is part of a larger one that is still to be answered, or was
//           answered with a change (`supersededBy`): a Family's consolidation holds the
//           Duplicates, the unused members and the story and state gaps of its members.
//           It comes back as open when the larger one is settled as "keep".
// open      waits for an answer
export function statusOfFinding(finding, ledger = {}) {
  if (!offersChoice(finding)) return "info";
  const entry = ledger[finding.id];
  if (entry && entry.status !== "open") return entry.status;
  if (finding.supersededBy) {
    const larger = ledger[finding.supersededBy];
    const leftAsItIs = larger && (larger.status === "settled" || larger.status === "applied") && larger.choice === "keep";
    if (!leftAsItIs) return "folded";
  }
  return "open";
}

// The Policy of a kind, from the Project settings: { choice, minConfidence } or null.
// Written as "kind": "optionKey" or "kind": { "choice": "optionKey", "minConfidence": 0.8 }.
export function policyOf(kind, settings = {}) {
  const raw = (settings.policies ?? {})[kind];
  if (!raw) return null;
  if (typeof raw === "string") return { choice: raw, minConfidence: 0 };
  if (typeof raw === "object" && typeof raw.choice === "string") return { choice: raw.choice, minConfidence: Number(raw.minConfidence) || 0 };
  return null;
}

// Is this Finding one a rule can speak for? A policy-class Finding always; a divergence
// only when the owner gave its whole kind a Policy and it is not one of the few of a
// rule kind that always need the owner's eye.
const MIXED_KINDS = new Set([...POLICY_KINDS, "raw-color"]);
export function underRule(finding, settings = {}) {
  if (classOf(finding) === "policy") return true;
  return Boolean(policyOf(finding.kind, settings)) && !MIXED_KINDS.has(finding.kind);
}

// Does the Policy of its kind settle this Finding? Not when the owner pulled it out
// (it has a ledger entry), not when it is not sure enough, not when the Policy says
// "ask" (show each one), and not when the Finding is one of the few of a rule kind
// that always need the owner's eye (no visible keyboard focus; a colour no token holds).
export function policyCovers(finding, settings = {}, ledger = {}) {
  const policy = policyOf(finding.kind, settings);
  if (!policy || policy.choice === "ask" || ledger[finding.id]) return false;
  if (!underRule(finding, settings)) return false;
  return (finding.options ?? []).some((option) => option.key === policy.choice) && (finding.confidence ?? 1) >= policy.minConfidence;
}

// ---- What a script prints -------------------------------------------------------

// One compact line of JSON: what the model needs to act. A list longer than `cap`
// is cut and says how many were left out; the whole of it is in the files the
// script wrote. Nothing a person must read is printed here.
export function out(data, cap = 10) {
  const trim = (value) => {
    if (Array.isArray(value)) {
      const kept = value.slice(0, cap).map(trim);
      return value.length > cap ? [...kept, `…and ${value.length - cap} more`] : kept;
    }
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, trim(item)]));
    return value;
  };
  process.stdout.write(`${JSON.stringify(trim(data))}\n`);
}

// ---- Classes that draw the same thing ------------------------------------------

// Token name -> its value, written the same way whatever the spelling.
export function loadTokenValues(runDir) {
  const values = new Map();
  for (const token of readJson(path.join(runDir, "facts", "tokens.json"), { tokens: [] }).tokens ?? []) {
    const value = token.declarations?.[0]?.value;
    if (typeof value === "string") values.set(token.name, value.trim().toLowerCase().replace(/\s+/g, ""));
  }
  return values;
}

// `bg-[#dbeafe]` and `bg-brand-soft` (when --color-brand-soft is #dbeafe) both become
// `bg=#dbeafe`; `text-[11px]` and `text-tiny` both become `text=11px`.
const TOKEN_SPACES = { text: ["color", "text", "font-size"], rounded: ["radius"], shadow: ["shadow"], font: ["font", "font-weight"] };
export function sameLook(utility, tokenValues = new Map()) {
  const arbitrary = /^(.+?)-\[(.+)\]$/.exec(utility);
  if (arbitrary) return `${arbitrary[1]}=${arbitrary[2].toLowerCase().replace(/[\s_]+/g, "")}`;
  const dash = utility.indexOf("-");
  if (dash < 1) return utility;
  const prefix = utility.slice(0, dash);
  const rest = utility.slice(dash + 1);
  for (const space of TOKEN_SPACES[prefix] ?? ["color", "spacing"]) {
    const value = tokenValues.get(`--${space}-${rest}`);
    if (value) return `${prefix}=${value}`;
  }
  return utility;
}

// ---- The elements a component draws, and its Frame ---------------------------

// "max-w-md" -> ["max-w", "md"], "rounded=12px" -> ["rounded", "12px"], "flex" -> ["flex", ""].
// A value is a size word, a number, a weight, an alignment or a raw value; anything else is part of the property.
// Weights (`font-medium`) and alignments (`items-center`) are values too.
const AXIS_VALUE = /^(\d[\w./%]*|px|full|screen|auto|none|xs|sm|md|lg|xl|\dxl|[a-z]+\/\d+|.*=.*|thin|extralight|light|normal|medium|semibold|bold|extrabold|black|start|end|center|between|around|evenly|stretch|baseline)$/;
export function axisOf(utility) {
  const equals = utility.indexOf("=");
  if (equals > 0) return [utility.slice(0, equals), utility.slice(equals + 1)];
  const dash = utility.lastIndexOf("-");
  if (dash > 0 && AXIS_VALUE.test(utility.slice(dash + 1))) return [utility.slice(0, dash), utility.slice(dash + 1)];
  return [utility, ""];
}

// The look of an element: its classes without state or breakpoint prefixes, tokens and raw values made alike.
export function lookOf(classes, tokenValues = new Map()) {
  return [...new Set(classes.map((token) => splitClass(token)).filter((part) => !part.variants.length && part.utility).map((part) => sameLook(part.utility, tokenValues)))].sort();
}

// Component id -> the elements it draws, in the order of the file. The scan names the
// component each element sits in (`owner`); an element it could not place (a helper
// declared beside the component, a run made by an older scan) goes to the component
// declared last above it.
export function elementsByComponent(graph, elements) {
  const perFile = new Map();
  for (const node of graph.nodes ?? []) {
    if (node.kind !== "component") continue;
    if (!perFile.has(node.file)) perFile.set(node.file, []);
    perFile.get(node.file).push(node);
  }
  for (const list of perFile.values()) list.sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  const out = new Map();
  for (const element of elements ?? []) {
    const siblings = perFile.get(element.file);
    if (!siblings) continue;
    const node = (element.owner && siblings.find((item) => item.name === element.owner || item.data?.exportName === element.owner))
      || [...siblings].reverse().find((item) => (item.line ?? 0) <= element.line);
    if (!node) continue;
    if (!out.has(node.id)) out.set(node.id, []);
    out.get(node.id).push(element);
  }
  for (const list of out.values()) list.sort((a, b) => a.line - b.line);
  return out;
}

// A full-screen layer behind the thing itself (a backdrop): it covers the screen and
// draws no box of its own. An element that covers the screen and also has a radius, a
// shadow, a border or a maximum width is the box, not a layer behind it.
const BOX = /^(rounded|shadow|border|max-w)([-=]|$)/;
export function isLayer(look) {
  return (look.includes("fixed") || look.includes("inset-0")) && !look.some((item) => BOX.test(item));
}

// The Frame of a component among the styled elements it draws: the outer one, or
// the next when the outer one is only a layer. `looks` is [{ line, tag, look[] }] in file order.
export function frameOf(looks) {
  if (!looks.length) return null;
  return isLayer(looks[0].look) && looks[1] ? looks[1] : looks[0];
}

// How alike two looks are, from 0 to 1: half from the classes they share exactly,
// half from the properties they both set whatever the value, so that `rounded-md`
// against `rounded-lg` counts as near and not as unrelated.
export function lookSimilarity(a, b) {
  const ratio = (setA, setB) => {
    const union = new Set([...setA, ...setB]).size;
    if (!union) return 0;
    let shared = 0;
    for (const item of setA) if (setB.has(item)) shared += 1;
    return shared / union;
  };
  const exact = ratio(new Set(a), new Set(b));
  const properties = ratio(new Set(a.map((item) => axisOf(item)[0])), new Set(b.map((item) => axisOf(item)[0])));
  return (exact + properties) / 2;
}

// ---- How an import is resolved --------------------------------------------------

// The compiler options that say how an import is resolved. TypeScript reads the file
// itself, so a `paths` or `baseUrl` that comes from a config reached through `extends`
// is seen. No file of the project is listed for this (readDirectory answers nothing).
// `aliases` in the Project settings has the shape of `paths` (targets from the project
// root) and covers an alias set in a bundler config, which is not read.
// Returns { baseUrl, aliasRules: [{ pattern, targets[], base }] }, paths from the project root.
export function importRules(root, settings, ts) {
  const toRel = (abs) => path.relative(root, abs).split(path.sep).join("/") || ".";
  let tsconfig = { baseUrl: null, pathsBase: ".", paths: {} };
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    const file = path.join(root, name);
    if (!fs.existsSync(file)) continue;
    try {
      const host = { ...ts.sys, readDirectory: () => [], onUnRecoverableConfigFileDiagnostic: () => {} };
      const options = ts.getParsedCommandLineOfConfigFile(file, {}, host)?.options;
      if (options) {
        tsconfig = {
          baseUrl: options.baseUrl ? toRel(options.baseUrl) : null,
          pathsBase: toRel(options.baseUrl ?? options.pathsBasePath ?? root),
          paths: options.paths ?? {},
        };
        break;
      }
    } catch {
      // fall through to the plain reading below
    }
    const plain = ts.readConfigFile(file, ts.sys.readFile).config?.compilerOptions ?? {};
    tsconfig = { baseUrl: plain.baseUrl ?? null, pathsBase: plain.baseUrl ?? ".", paths: plain.paths ?? {} };
    break;
  }
  const aliasRules = [
    ...Object.entries(settings.aliases ?? {}).map(([pattern, targets]) => ({ pattern, targets: [].concat(targets), base: "." })),
    ...Object.entries(tsconfig.paths).map(([pattern, targets]) => ({ pattern, targets, base: tsconfig.pathsBase })),
  ].sort((a, b) => b.pattern.length - a.pattern.length);
  return { baseUrl: tsconfig.baseUrl, aliasRules };
}
