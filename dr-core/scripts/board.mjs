#!/usr/bin/env node
// dr board: the decision board. One self-contained HTML page where the owner settles
// what the audit found by looking at it: look-alike components drawn side by side,
// a hard-coded colour beside the nearest token, a scale as a row of specimens.
//
// The page has two parts:
//   Rules   one line per kind of Finding a Policy can settle ("every component the app
//           uses gets a story"), with its count. Nothing is preselected.
//   Cards   one per Finding that needs the owner's eye, most reused first.
// The owner's answers never pass through the conversation: the page saves them to a
// file, and `decisions.mjs import <file>` records them.
//
//   board.mjs [--run <id>] [--focus <zone | family | component | part of a path>]
//             [--serve [--port <n>]]
//
// Writes <run>/board/board.html (board-<focus>.html with --focus).
// With --serve, also serves the page on 127.0.0.1, waits for the owner to press
// "Save", writes <run>/work/answers.json (answers-<focus>.json) and exits.
// Without it, the page offers the same file as a download.
// The renders come from <run>/render/renders.json (render.mjs); without that file the
// cards show the code facts only.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import {
  projectRoot, loadSettings, resolveRun, readJson, writeText, writeJson, argValue, familyIndex, inFocus, countBy,
  loadLedger, statusOfFinding, classOf, policyOf, policyCovers, underRule, componentsOfFinding, out,
} from "./lib.mjs";

const root = projectRoot();
const argv = process.argv.slice(2);
const settings = loadSettings(root);
const run = resolveRun(argv, root);
const focus = argValue("--focus", argv) ?? null;
const serve = argv.includes("--serve");
const defaults = readJson(new URL("../defaults.json", import.meta.url), {});
const slug = focus ? String(focus).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "focus" : null;
const boardFile = path.join(run.dir, "board", slug ? `board-${slug}.html` : "board.html");
const answersFile = path.join(run.dir, "work", slug ? `answers-${slug}.json` : "answers.json");

const graph = readJson(path.join(run.dir, "graph.json"));
const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
const families = familyIndex(run.dir, graph, settings);
const scope = { nodesById, families };
const ledger = loadLedger(root);
const findingsDir = path.join(run.dir, "findings");
const all = [];
for (const name of fs.existsSync(findingsDir) ? fs.readdirSync(findingsDir).filter((file) => file.endsWith(".json")).sort() : []) {
  for (const finding of readJson(path.join(findingsDir, name), {}).findings ?? []) all.push(finding);
}
const rendered = readJson(path.join(run.dir, "render", "renders.json"), null);
const consolidate = readJson(path.join(run.dir, "work", "consolidate.json"), { families: [] }).families ?? [];
const elementFacts = readJson(path.join(run.dir, "facts", "elements.json"), { elements: [] }).elements ?? [];
const meta = readJson(path.join(run.dir, "run.json"), {});

// ---- What goes on the page ------------------------------------------------------

const open = all.filter((finding) => statusOfFinding(finding, ledger) === "open" && inFocus(finding, focus, scope));
// A focus that matches nothing at all is a word the audit does not know: say what it does know, and write no page.
if (focus && !all.some((finding) => inFocus(finding, focus, scope))) {
  out({
    run: run.id, focus, matched: false,
    families: [...new Set(families.values())].sort(),
    zones: [...new Set(graph.nodes.map((node) => node.zone).filter(Boolean))].sort(),
    note: "Nothing the audit found belongs to this focus. It takes a Zone, a Family, a component name or part of a path.",
  }, 40);
  process.exit(3);
}
// A card: a divergence, or a Finding its kind's Policy does not cover (not sure enough, pulled out, or "one by one").
const isCard = (finding) => (underRule(finding, settings) ? Boolean(policyOf(finding.kind, settings)) && !policyCovers(finding, settings, ledger) : true);
const byReach = (a, b) => (b.reach?.screens ?? 0) - (a.reach?.screens ?? 0) || (b.reach?.uses ?? 0) - (a.reach?.uses ?? 0) || a.id.localeCompare(b.id);
const KIND_ORDER = ["family-consolidation", "duplicate-candidate", "render-confirmed-duplicate", "same-name", "pattern", "scale-text-size", "scale-spacing", "scale-radius", "scale-shadow", "raw-color", "recurring-value", "font-alias", "story-value-unused", "render-mismatch", "state-missing"];
const kindRank = (kind) => (KIND_ORDER.includes(kind) ? KIND_ORDER.indexOf(kind) : KIND_ORDER.length);
const cardFindings = open.filter(isCard).sort((a, b) => kindRank(a.kind) - kindRank(b.kind) || byReach(a, b));

// The renders, kept once each and named by a number.
const store = [];
const storeIndex = new Map();
const keep = (html) => {
  if (!storeIndex.has(html)) {
    storeIndex.set(html, store.length);
    store.push(html);
  }
  return storeIndex.get(html);
};
const rendersById = new Map();
for (const render of rendered?.renders ?? []) {
  if (!rendersById.has(render.id)) rendersById.set(render.id, []);
  rendersById.get(render.id).push(render);
}
function shotOf(id, label = "usual") {
  const list = rendersById.get(id) ?? [];
  const render = list.find((item) => item.label === label) ?? (label === "usual" ? list[0] : null);
  if (!render) return { r: null, why: rendered ? "not drawn in this render" : "no render was made" };
  if (render.ok) return { r: keep(render.html), props: render.props };
  if (render.approx) return { r: keep(render.html), rough: true, why: render.why };
  return { r: null, why: render.why };
}
function memberOf(id, extra = {}) {
  const node = nodesById.get(id);
  if (!node) return { name: String(id), file: "", meta: "", r: null, why: "no longer in the graph", ...extra };
  const calls = node.data?.uses?.callSites ?? 0;
  const screens = node.data?.screens ?? 0;
  const hasStory = (node.data?.stories ?? []).length || (node.data?.shownIn ?? []).length;
  return {
    id, name: node.name, file: `${node.file}${node.line ? `:${node.line}` : ""}`,
    meta: `${calls} call site${calls === 1 ? "" : "s"} · ${screens} screen${screens === 1 ? "" : "s"}${hasStory ? " · has a story" : ""}${node.readOnly ? " · read-only" : ""}`,
    ...shotOf(id), ...extra,
  };
}
const elementAt = new Map(elementFacts.map((element) => [`${element.file}:${element.line}`, element]));
const SELF_CLOSING = new Set(["input", "img", "br", "hr"]);
function roughElement(file, line, tag) {
  const element = elementAt.get(`${file}:${line}`);
  if (!element) return null;
  const safe = /^[a-z][a-z0-9]*$/.test(tag) && !SELF_CLOSING.has(tag) ? tag : "div";
  return keep(`<${safe} class="${element.classes.join(" ").replace(/"/g, "&quot;")}"><span>${path.basename(file)}</span><span>:${line}</span></${safe}>`);
}

function visualOf(finding) {
  const data = finding.data ?? {};
  switch (finding.kind) {
    case "duplicate-candidate":
    case "render-confirmed-duplicate":
    case "same-name": {
      const ids = (data.members ?? []).map((member) => member.id).filter(Boolean);
      const members = (ids.length ? ids : finding.subject ?? []).map((id) => memberOf(id, { base: id === data.base }));
      const builtOn = data.builtOnThemCount ? `${data.builtOnThemCount} other component${data.builtOnThemCount === 1 ? " is" : "s are"} built on these and would follow: ${(data.builtOnThem ?? []).slice(0, 8).map((item) => item.name).join(", ")}${data.builtOnThemCount > 8 ? "…" : ""}.` : null;
      return { type: "members", pickBase: true, groups: [{ label: null, members }], notes: [builtOn].filter(Boolean) };
    }
    case "family-consolidation": {
      const detail = consolidate.find((item) => item.family === data.family);
      if (!detail) return { type: "text" };
      const byRole = (role) => detail.members.filter((member) => member.role === role);
      const groups = [];
      if (byRole("frame").length) groups.push({ label: "A Frame others are built on", members: byRole("frame").map((member) => memberOf(member.id)) });
      for (const group of detail.groups ?? []) {
        groups.push({
          label: `Draw${group.ids.length === 1 ? "s" : ""} a Frame of ${group.ids.length === 1 ? "its" : "their"} own${group.looksLikeFrame ? `, ${Math.round(group.looksLikeFrame.similarity * 100)}% like ${group.looksLikeFrame.name}` : ""}${group.varying?.length ? ` · differ${group.ids.length === 1 ? "s" : ""} by ${group.varying.slice(0, 6).join(", ")}` : ""}`,
          members: group.ids.map((id) => memberOf(id)),
        });
      }
      const built = byRole("built-on");
      if (built.length) groups.push({ label: `Built on a Frame of the Family (${built.length})${built.length > 12 ? ", the 12 most used shown" : ""}`, small: true, members: built.sort((a, b) => b.callSites - a.callSites).slice(0, 12).map((member) => memberOf(member.id)) });
      if (byRole("gathers").length) groups.push({ label: "Only gathers the others", small: true, members: byRole("gathers").map((member) => memberOf(member.id)) });
      if (byRole("unused").length) groups.push({ label: "Used nowhere", small: true, members: byRole("unused").map((member) => memberOf(member.id)) });
      const held = Object.entries(data.holds ?? {}).map(([kind, count]) => `${count} ${kind}`).join(", ");
      return {
        type: "members", groups,
        axes: (detail.axes ?? []).slice(0, 8).map((axis) => ({ property: axis.property, values: axis.values.map((value) => `${value.value} ×${value.members}`) })),
        pieces: (detail.pieces ?? []).slice(0, 6).map((piece) => ({ classes: piece.classes.join(" "), members: piece.members, in: (piece.in ?? []).slice(0, 5).join(", "), r: piece.sample ? roughElement(piece.sample.file, piece.sample.line, piece.tags?.[0] ?? "div") : null })),
        notes: [data.summary ? `${data.summary}.` : null, held ? `Answering this also settles what the other audits found about its members: ${held}.` : null].filter(Boolean),
      };
    }
    case "pattern":
      return {
        type: "pattern",
        members: (data.members ?? []).slice(0, 8).map((member) => ({ name: `${member.file}:${member.line}`, r: roughElement(member.file, member.line, member.tag), rough: true })),
        notes: [
          `Shared by every place: ${(data.sharedClasses ?? []).join(" ") || "nothing"}.`,
          (data.varyingClasses ?? []).length ? `Varies: ${data.varyingClasses.slice(0, 12).join(" ")}.` : null,
          data.nearestComponent ? `Nearest existing component: ${nodesById.get(data.nearestComponent.id)?.name ?? data.nearestComponent.id} (${Math.round(data.nearestComponent.similarity * 100)}% alike).` : null,
        ].filter(Boolean),
        nearest: data.nearestComponent ? memberOf(data.nearestComponent.id) : null,
      };
    case "raw-color":
      return { type: "colour", value: data.value, nearest: data.nearestToken ?? null, matching: data.matchingTokens ?? [], spellings: Object.keys(data.spellings ?? {}) };
    case "scale-text-size":
    case "scale-spacing":
    case "scale-radius":
    case "scale-shadow": {
      const proposed = data.proposed ?? {};
      const fate = new Map();
      for (const item of proposed.keep ?? []) for (const spelling of item.spellings ?? [item.value]) fate.set(spelling, spelling === item.value ? "kept" : `→ ${item.value}`);
      for (const item of proposed.merge ?? []) for (const spelling of item.spellings ?? [item.from]) fate.set(spelling, `→ ${item.to}`);
      return {
        type: "scale", measure: finding.kind.slice(6),
        rows: (data.histogram ?? []).map((item) => ({ label: item.value, px: item.px ?? null, count: item.count, fate: fate.get(item.value) ?? "", spellings: Object.keys(item.spellings ?? {}).slice(0, 6).join(" ") })),
      };
    }
    case "story-value-unused":
    case "story-value-missing":
    case "prop-value-unshown": {
      const id = data.component;
      return {
        type: "members",
        groups: [{ label: null, members: [memberOf(id, { name: `${nodesById.get(id)?.name ?? id} · ${data.prop}=${data.value}`, ...shotOf(id, `${data.prop}=${data.value}`) }), memberOf(id, { name: `${nodesById.get(id)?.name ?? id} · as the app uses it most` })] }],
        notes: [`In the app: ${Object.entries(data.appValues ?? {}).map(([value, count]) => `${value} ×${count}`).join(", ") || "no literal value seen"}. In the stories: ${(data.storyValues ?? []).join(", ") || "none"}.`],
      };
    }
    default: {
      const components = componentsOfFinding(finding, nodesById);
      if (components.length && components.length <= 6) return { type: "members", groups: [{ label: null, members: components.map((node) => memberOf(node.id)) }], notes: [] };
      return { type: "text" };
    }
  }
}

const cards = cardFindings.map((finding) => ({
  id: finding.id, kind: finding.kind, title: finding.title,
  screens: finding.reach?.screens ?? 0, uses: finding.reach?.uses ?? 0,
  confidence: finding.confidence ?? null, effort: finding.effort ?? null,
  options: finding.options, recommendation: finding.recommendation ?? null, judgement: finding.judgement ?? null,
  exception: underRule(finding, settings),
  evidence: (finding.evidence ?? []).slice(0, 6).map((item) => `${item.file}${item.line ? `:${item.line}` : ""}${item.note ? ` · ${item.note}` : ""}`),
  visual: visualOf(finding),
}));

// ---- Rules ----------------------------------------------------------------------

const KIND_SENTENCE = {
  "story-missing": "Components the app uses that no story shows",
  "story-value-missing": "Prop values the app passes that no story shows",
  "prop-value-unshown": "Declared prop values that no story shows and no screen uses",
  "story-outdated-arg": "Story args that are not props of their component",
  "story-orphan": "Stories for something no screen uses",
  "story-title": "Stories whose title is not where the chosen tree puts them",
  "state-missing": "Components that lack a state expected of their kind",
  "state-inconsistent": "States some members of a Family handle and others do not",
  "token-unused": "Tokens nothing uses",
  "token-undeclared": "Tokens used but never declared",
  "raw-color": "Hard-coded colours a token already holds exactly",
  "inline-style": "Inline styles",
  "breakpoint-oneoff": "Breakpoints written by hand",
  "component-unused": "Components with no call site and no story",
};
const OPTION_LABEL = {
  "write-story": "Write the story", "add-story": "Add a story that shows it", "update-story": "Fix the story", "remove-story": "Remove the story",
  retitle: "Retitle the story", remove: "Remove it", "remove-value": "Remove the value", keep: "Leave as it is", "add-state": "Add the state",
  "not-applicable": "Mark as not applicable", "use-token": "Use the token", "create-token": "Create a token", "move-to-classes": "Move to classes or tokens",
  "use-named": "Move to the nearest named breakpoint", "create-breakpoint": "Name it as a breakpoint", declare: "Declare the token",
  "fix-reference": "Point to an existing token", "fix-link": "Point the story at the right component",
};
const ruleKinds = new Map();
for (const finding of open) {
  if (!underRule(finding, settings)) continue;
  if (!ruleKinds.has(finding.kind)) ruleKinds.set(finding.kind, []);
  ruleKinds.get(finding.kind).push(finding);
}
const suggestions = defaults.policySuggestions ?? {};
const rules = [...ruleKinds.entries()].map(([kind, list]) => {
  const policy = policyOf(kind, settings);
  const keys = [...new Set(list.flatMap((finding) => (finding.options ?? []).map((option) => option.key)))];
  return {
    kind, sentence: KIND_SENTENCE[kind] ?? kind, count: list.length,
    options: keys.map((key) => ({ key, label: OPTION_LABEL[key] ?? key })),
    suggested: suggestions[kind]?.choice ?? null,
    minConfidence: suggestions[kind]?.minConfidence ?? 0,
    current: policy?.choice ?? null,
    sample: list.sort(byReach).slice(0, 3).map((finding) => finding.title),
  };
}).sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind));

// ---- The page -------------------------------------------------------------------

const payload = {
  run: run.id, project: settings.project?.name ?? "", focus, commit: (meta.commit ?? "").slice(0, 7),
  served: serve, answersFile: path.relative(root, answersFile),
  css: rendered?.css ?? "", cssMissing: rendered ? rendered.cssMissing ?? null : "No render was made for this run (render.mjs), so components are not drawn.",
  renders: store, rules, cards,
  counts: { open: open.length, cards: cards.length, forRules: rules.reduce((sum, rule) => sum + rule.count, 0), folded: all.filter((finding) => statusOfFinding(finding, ledger) === "folded").length },
};

const PAGE_CSS = `
:root{--bg:#f6f6f4;--panel:#fff;--ink:#1c1c1a;--soft:#6b6b66;--line:#deded9;--accent:#2f5d50;--accent-soft:#e3efe9;--warn:#8a5a00;--warn-soft:#fbf1d9;--stage:#ececea}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--panel:#1f1f1c;--ink:#ecece6;--soft:#a3a39b;--line:#34342f;--accent:#8fc7b3;--accent-soft:#22332d;--warn:#e8c27a;--warn-soft:#3a3018;--stage:#d9d9d6}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
.top{position:sticky;top:0;z-index:5;background:var(--panel);border-bottom:1px solid var(--line);padding:10px 16px;display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center}
.top h1{font-size:16px;margin:0}
.top .where{color:var(--soft);font-size:13px}
.top .grow{flex:1}
button{font:inherit;border:1px solid var(--line);background:var(--panel);color:var(--ink);border-radius:8px;padding:6px 12px;cursor:pointer}
button.main{background:var(--accent);border-color:var(--accent);color:var(--panel);font-weight:600}
button:focus-visible,select:focus-visible,textarea:focus-visible,input:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
main{max-width:1240px;margin:0 auto;padding:16px}
h2{font-size:18px;margin:28px 0 6px}
p.lead{margin:0 0 12px;color:var(--soft);max-width:70ch}
.notice{background:var(--warn-soft);color:var(--warn);border-radius:8px;padding:8px 12px;margin:12px 0}
.rules{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.rule{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(220px,300px);gap:6px 16px;align-items:center;padding:10px 14px;border-top:1px solid var(--line)}
.rule:first-child{border-top:0}
.rule .n{font-variant-numeric:tabular-nums;color:var(--soft);white-space:nowrap}
.rule small{display:block;color:var(--soft)}
select,textarea{font:inherit;color:var(--ink);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:6px 8px;width:100%}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;margin:16px 0}
.card.done{border-color:var(--accent)}
.card h3{font-size:16px;margin:0 0 4px}
.chips{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 10px}
.chip{font-size:12px;border-radius:999px;padding:2px 9px;background:var(--bg);color:var(--soft);border:1px solid var(--line)}
.chip.rec{background:var(--accent-soft);color:var(--accent);border-color:transparent}
.group-label{font-size:13px;color:var(--soft);margin:14px 0 6px}
.shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:12px}
.shots.small{grid-template-columns:repeat(auto-fill,minmax(200px,1fr))}
figure{margin:0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:var(--panel)}
figure.base{border-color:var(--accent);box-shadow:0 0 0 1px var(--accent)}
.stage{background:var(--stage);position:relative;overflow:hidden;min-height:56px}
.stage iframe{border:0;display:block;transform-origin:0 0;background:transparent}
.stage .none{padding:14px;font-size:13px;color:#55554f}
.stage .rough{position:absolute;right:6px;top:6px;font-size:11px;background:#fff;color:#55554f;border-radius:6px;padding:1px 6px;border:1px solid #ccc}
figcaption{padding:8px 10px;font-size:13px}
figcaption b{display:block;font-size:14px;overflow-wrap:anywhere}
figcaption code,.mono{font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--soft);overflow-wrap:anywhere}
figcaption label{display:inline-flex;gap:6px;align-items:center;margin-top:6px;color:var(--soft)}
.notes{margin:10px 0 0;padding-left:18px;color:var(--soft);font-size:14px}
.axes{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:10px;font-size:13px}
.axes b{font-weight:600}
.answer{margin-top:14px;padding-top:12px;border-top:1px solid var(--line);display:grid;gap:8px}
.options{display:flex;flex-wrap:wrap;gap:8px}
.options label{border:1px solid var(--line);border-radius:8px;padding:6px 10px;cursor:pointer;display:inline-flex;gap:8px;align-items:center}
.options label:has(input:checked){border-color:var(--accent);background:var(--accent-soft)}
textarea{min-height:38px;resize:vertical}
.swatches{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-end}
.swatch{width:150px}
.swatch i{display:block;height:84px;border-radius:10px;border:1px solid var(--line)}
.pair{display:flex;height:84px;width:220px;border-radius:10px;overflow:hidden;border:1px solid var(--line)}
.pair i{flex:1}
.scale{display:grid;grid-template-columns:auto minmax(0,1fr) auto auto;gap:6px 14px;align-items:center}
.scale .spec{overflow:hidden;white-space:nowrap;color:#1c1c1a;background:var(--stage);border-radius:6px;padding:4px 8px;min-height:30px;display:flex;align-items:center}
.scale .bar{height:14px;background:#2f5d50;border-radius:2px}
.scale .box{width:64px;height:40px;background:#fff;border:2px solid #2f5d50}
.scale .fate{font-size:13px;color:var(--soft)}
.scale .fate.kept{color:var(--accent);font-weight:600}
details{margin-top:8px;font-size:13px;color:var(--soft)}
footer{color:var(--soft);font-size:13px;margin:28px 0 60px}
@media (max-width:640px){.rule{grid-template-columns:1fr}}
`;

const PAGE_JS = `
const D = JSON.parse(document.getElementById("data").textContent);
const KEY = "dr-board:" + D.project + ":" + D.run + ":" + (D.focus || "");
let state = { answers: {}, policies: {} };
try { state = Object.assign(state, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (error) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) {} progress(); };
const h = (tag, attrs, ...kids) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value; else if (key === "text") node.textContent = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value); else node.setAttribute(key, value === true ? "" : value);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid);
  return node;
};

// A render: an iframe at a real width, shown at half size, as tall as what it draws.
const WIDTH = 720;
const lazy = new IntersectionObserver((entries) => { for (const entry of entries) if (entry.isIntersecting) { lazy.unobserve(entry.target); fill(entry.target); } }, { rootMargin: "600px" });
function fill(stage) {
  const scale = stage.clientWidth / WIDTH;
  const frame = h("iframe", { title: stage.dataset.name, sandbox: "allow-same-origin", width: WIDTH, height: 120, loading: "lazy" });
  frame.style.transform = "scale(" + scale + ")";
  frame.addEventListener("load", () => {
    const doc = frame.contentDocument;
    // The bottom of everything drawn, text included (a box that covers the screen says nothing of its content).
    const range = doc.createRange();
    range.selectNodeContents(doc.body);
    let bottom = 0;
    for (const box of range.getClientRects()) if (box.width && box.height && box.height < 4000) bottom = Math.max(bottom, box.bottom);
    for (const node of doc.body.querySelectorAll("*")) { if (getComputedStyle(node).position === "fixed") continue; const box = node.getBoundingClientRect(); if (box.width && box.height) bottom = Math.max(bottom, box.bottom); }
    const height = Math.min(900, Math.max(40, Math.ceil(bottom) + 16));
    frame.height = height;
    stage.style.height = Math.ceil(height * scale) + "px";
  });
  frame.srcdoc = "<!doctype html><html><head><meta charset='utf-8'><style>" + D.css + "</style><style>html,body{margin:0;background:transparent}body{padding:16px}</style></head><body>" + D.renders[Number(stage.dataset.r)] + "</body></html>";
  stage.prepend(frame);
}
function shot(member, card, pickBase) {
  const stage = h("div", { class: "stage", "data-name": member.name });
  if (member.r != null) { stage.dataset.r = member.r; lazy.observe(stage); if (member.rough) stage.append(h("span", { class: "rough", text: "rough: from its classes" })); }
  else stage.append(h("div", { class: "none", text: "Not drawn: " + (member.why || "no render") }));
  const caption = h("figcaption", null, h("b", { text: member.name }), member.file ? h("code", { text: member.file }) : null, member.meta ? h("div", { text: member.meta }) : null,
    member.rough && member.why ? h("div", { class: "mono", text: "Could not be drawn on its own: " + member.why }) : null);
  const figure = h("figure", null, stage, caption);
  if (pickBase && member.id) {
    const answer = state.answers[card.id] || {};
    const radio = h("input", { type: "radio", name: "base-" + card.id, value: member.name, checked: answer.base === member.name, onchange: () => { set(card.id, { base: member.name }); for (const other of figure.parentElement.children) other.classList.toggle("base", other === figure); } });
    caption.append(h("label", null, radio, "Keep this one as the base"));
    if (answer.base === member.name) figure.classList.add("base");
  }
  return figure;
}
function set(id, patch) { state.answers[id] = Object.assign({}, state.answers[id], patch); save(); const card = document.getElementById(id); if (card) card.classList.toggle("done", Boolean(state.answers[id].choice)); }

function visual(card) {
  const v = card.visual || { type: "text" };
  const out = [];
  if (v.type === "members") {
    for (const group of v.groups) {
      if (group.label) out.push(h("div", { class: "group-label", text: group.label }));
      out.push(h("div", { class: "shots" + (group.small ? " small" : "") }, group.members.map((member) => shot(member, card, v.pickBase))));
    }
    if (v.axes && v.axes.length) out.push(h("div", { class: "axes" }, h("span", { text: "Where the Frames differ:" }), v.axes.map((axis) => h("span", null, h("b", { text: axis.property + " " }), axis.values.join(", ")))));
    if (v.pieces && v.pieces.length) {
      out.push(h("div", { class: "group-label", text: "Inner pieces that recur" }));
      out.push(h("div", { class: "shots small" }, v.pieces.map((piece) => shot({ name: piece.members + " members: " + piece.in, file: piece.classes, r: piece.r, rough: true }, card, false))));
    }
  } else if (v.type === "pattern") {
    out.push(h("div", { class: "shots small" }, v.members.map((member) => shot(member, card, false))));
    if (v.nearest) { out.push(h("div", { class: "group-label", text: "The nearest existing component" })); out.push(h("div", { class: "shots small" }, shot(v.nearest, card, false))); }
  } else if (v.type === "colour") {
    const row = h("div", { class: "swatches" }, h("div", { class: "swatch" }, h("i", { style: "background:" + v.value }), h("b", { text: v.value }), h("div", { class: "mono", text: "hard-coded" })));
    if (v.nearest) {
      row.append(h("div", { class: "swatch" }, h("i", { style: "background:" + v.nearest.value }), h("b", { text: v.nearest.name }), h("div", { class: "mono", text: v.nearest.value + " · nearest token, distance " + v.nearest.distance })));
      row.append(h("div", null, h("div", { class: "pair" }, h("i", { style: "background:" + v.value }), h("i", { style: "background:" + v.nearest.value })), h("div", { class: "mono", text: "side by side" })));
    }
    out.push(row);
  } else if (v.type === "scale") {
    const max = Math.max(1, ...v.rows.map((row) => row.px || 0));
    const grid = h("div", { class: "scale" });
    for (const row of v.rows) {
      let spec;
      if (v.measure === "text-size") spec = h("div", { class: "spec", style: row.px ? "font-size:" + row.px + "px;line-height:1.2" : null, text: "Aa Quick brown fox 0123" });
      else if (v.measure === "spacing") spec = h("div", { class: "spec" }, h("div", { class: "bar", style: "width:" + Math.max(1, row.px || 0) + "px" }));
      else if (v.measure === "radius") spec = h("div", { class: "spec" }, h("div", { class: "box", style: "border-radius:" + (row.px == null ? 999 : row.px) + "px" }));
      else spec = h("div", { class: "spec", text: row.label });
      grid.append(h("code", { class: "mono", text: row.label + (row.px != null ? " · " + row.px + "px" : "") }), spec, h("span", { class: "mono", text: "×" + row.count }), h("span", { class: "fate" + (row.fate === "kept" ? " kept" : ""), text: row.fate || "no suggestion" }));
    }
    out.push(h("p", { class: "lead", text: "Every value in use, smallest first. The last column is what the suggestion does with it." }), grid);
  }
  if (v.notes && v.notes.length) out.push(h("ul", { class: "notes" }, v.notes.map((note) => h("li", { text: note }))));
  return out;
}

function cardNode(card) {
  const answer = state.answers[card.id] || {};
  const chips = [card.screens + " screen" + (card.screens === 1 ? "" : "s"), card.uses + " use" + (card.uses === 1 ? "" : "s"), card.kind];
  if (card.confidence != null) chips.push("confidence " + card.confidence);
  if (card.effort) chips.push("effort " + card.effort);
  if (card.exception) chips.push("not covered by its rule");
  const options = h("div", { class: "options", role: "radiogroup", "aria-label": "Your answer" }, card.options.map((option) =>
    h("label", null, h("input", { type: "radio", name: "choice-" + card.id, value: option.key, checked: answer.choice === option.key, onchange: () => set(card.id, { choice: option.key }) }), option.label + (card.recommendation === option.key ? " (recommended)" : ""))),
    h("label", null, h("input", { type: "radio", name: "choice-" + card.id, value: "", checked: !answer.choice, onchange: () => set(card.id, { choice: null }) }), "Not now"));
  const note = h("textarea", { placeholder: "A condition or a remark, in your own words (optional)", "aria-label": "Note", oninput: (event) => set(card.id, { note: event.target.value }) });
  note.value = answer.note || "";
  return h("section", { class: "card" + (answer.choice ? " done" : ""), id: card.id },
    h("h3", { text: card.title }),
    h("div", { class: "chips" }, chips.map((text) => h("span", { class: "chip", text })), card.recommendation ? h("span", { class: "chip rec", text: "an agent read the files" }) : null),
    card.judgement ? h("p", { class: "lead", text: card.judgement }) : null,
    visual(card),
    card.evidence.length ? h("details", null, h("summary", { text: "Where" }), h("ul", { class: "notes" }, card.evidence.map((line) => h("li", { class: "mono", text: line })))) : null,
    h("div", { class: "answer" }, options, note));
}

function ruleNode(rule) {
  const select = h("select", { "aria-label": rule.sentence, onchange: (event) => { state.policies[rule.kind] = event.target.value; save(); } },
    h("option", { value: "", text: "Not set" }),
    rule.options.map((option) => h("option", { value: option.key, text: option.label + (rule.suggested === option.key ? " (suggested)" : "") })),
    h("option", { value: "ask", text: "Show me each one as a card" }));
  select.value = state.policies[rule.kind] != null ? state.policies[rule.kind] : (rule.current || "");
  select.dataset.kind = rule.kind;
  return h("div", { class: "rule" }, h("div", null, h("b", { text: rule.sentence }), h("small", { text: "For example: " + rule.sample[0] })), h("span", { class: "n", text: rule.count + " open" }), select);
}

function collect() {
  const policies = {};
  for (const rule of D.rules) { const value = state.policies[rule.kind]; if (value != null && value !== (rule.current || "")) policies[rule.kind] = value === "" ? "unset" : value; }
  const answers = [];
  for (const card of D.cards) {
    const answer = state.answers[card.id];
    if (!answer || !answer.choice) continue;
    const note = [answer.base ? "base: " + answer.base : "", (answer.note || "").trim()].filter(Boolean).join(". ");
    answers.push({ findingId: card.id, choice: answer.choice, note: note || undefined });
  }
  return { run: D.run, focus: D.focus, savedAt: new Date().toISOString(), policies, answers };
}
function progress() {
  const done = D.cards.filter((card) => (state.answers[card.id] || {}).choice).length;
  const rules = D.rules.filter((rule) => (state.policies[rule.kind] != null ? state.policies[rule.kind] : rule.current || "") !== "").length;
  document.getElementById("progress").textContent = done + " of " + D.cards.length + " cards answered · " + rules + " of " + D.rules.length + " rules set";
}
const say = (text) => { document.getElementById("said").textContent = text; };
async function saveToDisk() {
  const body = JSON.stringify(collect(), null, 1);
  if (D.served && location.protocol.startsWith("http")) {
    try {
      const reply = await fetch("answers", { method: "POST", headers: { "content-type": "application/json" }, body });
      if (reply.ok) { say("Saved to " + D.answersFile + ". You can close this tab and go back to the conversation."); return; }
    } catch (error) {}
    say("The page could not reach the script that served it. Use Download instead.");
    return;
  }
  download();
}
function download() {
  const link = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(collect(), null, 1)], { type: "application/json" })), download: "dr-answers.json" });
  document.body.append(link); link.click(); link.remove();
  say("Downloaded dr-answers.json. Give its path to /dr-decide.");
}

document.getElementById("title").textContent = "Decision board" + (D.focus ? ": " + D.focus : "");
document.getElementById("where").textContent = [D.project, "run " + D.run, D.commit ? "commit " + D.commit : ""].filter(Boolean).join(" · ");
document.getElementById("save").addEventListener("click", saveToDisk);
document.getElementById("download").addEventListener("click", download);
document.getElementById("suggest").addEventListener("click", () => { for (const rule of D.rules) if (rule.suggested && !(state.policies[rule.kind] || rule.current)) state.policies[rule.kind] = rule.suggested; save(); for (const select of document.querySelectorAll(".rule select")) { const value = state.policies[select.dataset.kind]; if (value != null) select.value = value; } });
const main = document.getElementById("main");
if (D.cssMissing) main.append(h("div", { class: "notice", text: D.cssMissing }));
if (D.rules.length) {
  main.append(h("h2", { text: "Rules" }), h("p", { class: "lead", text: "Each line is one question asked once per component: " + D.counts.forRules + " Findings in all. Set the rule once and it settles every Finding of the kind that is sure enough; the rest come back as cards. Nothing is set until you choose." }));
  main.append(h("div", { class: "rules" }, D.rules.map(ruleNode)));
}
main.append(h("h2", { text: "To look at" }), h("p", { class: "lead", text: D.cards.length ? D.cards.length + " Findings need your eye, most reused first. Each offers its options; \\"Not now\\" leaves it open. " + (D.counts.folded ? D.counts.folded + " more are held by a Family's card and are settled with it." : "") : "Nothing needs your eye in this scope." }));
for (const card of D.cards) main.append(cardNode(card));
main.append(h("footer", { text: "Components are drawn on their own from the project's code, with the props the app passes most. A parent on a real screen can change how they look. A drawing marked rough is made from the classes of the outer element only. Answers are kept in this browser until you save them." }));
progress();
`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Decision board${focus ? `: ${String(focus).replace(/[<&]/g, "")}` : ""}</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<div class="top">
  <h1 id="title">Decision board</h1><span class="where" id="where"></span><span class="grow"></span>
  <span class="where" id="progress"></span>
  <button id="suggest" type="button">Fill the rules with the suggestions</button>
  <button id="download" type="button">Download</button>
  <button id="save" type="button" class="main">Save</button>
</div>
<div class="top" style="position:static;border:0;padding-top:0"><span class="where" id="said" role="status"></span></div>
<main id="main"></main>
<script type="application/json" id="data">${JSON.stringify(payload).replace(/</g, "\\u003c")}</script>
<script>${PAGE_JS}</script>
</body>
</html>
`;
writeText(boardFile, html);

const summary = {
  run: run.id, focus,
  cards: cards.length, cardsByKind: Object.fromEntries(countBy(cards, (card) => card.kind)),
  rules: rules.length, findingsUnderRules: payload.counts.forRules, folded: payload.counts.folded,
  drawn: cards.length ? `${store.length} renders on the page` : null,
  ...(payload.cssMissing ? { note: payload.cssMissing } : {}),
  board: path.relative(root, boardFile), bytes: Buffer.byteLength(html),
};

if (!serve) {
  out({ ...summary, answers: "The page downloads dr-answers.json; record it with decisions.mjs import <file>." }, 20);
} else {
  const wanted = Number(argValue("--port", argv) ?? 0);
  const server = http.createServer((request, response) => {
    if (request.method === "GET" && (request.url === "/" || request.url.startsWith("/?"))) {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
      response.end(html);
      return;
    }
    if (request.method === "POST" && request.url === "/answers") {
      let body = "";
      request.on("data", (chunk) => {
        body += chunk;
        if (body.length > 20e6) request.destroy();
      });
      request.on("end", () => {
        let saved;
        try {
          saved = JSON.parse(body);
        } catch {
          response.writeHead(400).end("not JSON");
          return;
        }
        writeJson(answersFile, saved);
        response.writeHead(200, { "content-type": "application/json" });
        response.end("{\"saved\":true}", () => {
          out({ saved: true, answers: (saved.answers ?? []).length, policies: Object.keys(saved.policies ?? {}).length, file: path.relative(root, answersFile), next: `decisions.mjs import ${path.relative(root, answersFile)}` });
          server.close();
          process.exit(0);
        });
      });
      return;
    }
    response.writeHead(404).end();
  });
  server.listen(wanted, "127.0.0.1", () => {
    out({ ...summary, url: `http://127.0.0.1:${server.address().port}/`, waiting: "Open the url, answer, press Save. This script then writes the answers file and exits." }, 20);
  });
}
