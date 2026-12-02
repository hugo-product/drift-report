#!/usr/bin/env node
// dr lot: opens and closes a Lot of the plan, with what makes a rework safe to do
// without watching every line: a picture of the components before, the type errors
// before, the same two after, and the difference between them.
//
//   lot.mjs next                 the Lot to do now (one started and not closed, else the first planned one that nothing blocks)
//   lot.mjs status               every Lot, one line each
//   lot.mjs start <lot id>       draws the Lot's components as they are, counts the type errors, marks the Lot in progress
//   lot.mjs close <lot id> [--force] [--note "what is left"]
//                                counts the type errors again, scans the project again, draws the components again,
//                                writes .dr/plan/<lot>/review.html (before beside after), marks the Decisions applied
//                                and the Lot done. It refuses to close when there are more type errors than before
//                                (--force closes anyway and says so).
//
// It changes no file of the project. The rework itself is done between `start` and
// `close`, from the Lot's packet (.dr/plan/packets/<lot>.md).
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DR_DIR, projectRoot, loadSettings, resolveRun, readJson, writeJson, writeText, argValue, git, isReadOnly, out } from "./lib.mjs";
import { renderComponents, buildCss, classesInHtml, quietly } from "./render-lib.mjs";

const root = projectRoot();
const argv = process.argv.slice(2);
const settings = loadSettings(root);
const here = path.dirname(fileURLToPath(import.meta.url));
const planDir = path.join(root, DR_DIR, "plan");
const lotsFile = path.join(planDir, "lots.json");
const ledgerFile = path.join(root, DR_DIR, "decisions.json");
const stop = (message, code = 1) => {
  process.stderr.write(`dr lot: ${message}\n`);
  process.exit(code);
};
const plan = readJson(lotsFile, null);
if (!plan) stop("no plan here (.dr/plan/lots.json). Cut the settled Decisions into Lots first: plan.mjs");
const lots = plan.lots ?? [];
const positional = argv.filter((arg, index) => !arg.startsWith("--") && argv[index - 1] !== "--note");
const [command = "next", lotId] = positional;
const done = new Set(lots.filter((lot) => lot.status === "done").map((lot) => lot.id));
const blockedBy = (lot) => (lot.dependsOn ?? []).filter((id) => !done.has(id));
const saveLots = () => writeJson(lotsFile, { ...plan, lots });
const today = () => new Date().toISOString().slice(0, 10);
const line = (lot) => `${lot.order}. ${lot.id}  ${lot.status}  ${(lot.files ?? []).length} files  ${lot.title}${blockedBy(lot).length && lot.status === "planned" ? `  (waits for ${blockedBy(lot).join(", ")})` : ""}`;

function nextLot() {
  const ordered = [...lots].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  return ordered.find((lot) => lot.status === "in-progress") ?? ordered.find((lot) => lot.status === "planned" && !blockedBy(lot).length) ?? null;
}

// ---- Type errors ----------------------------------------------------------------

function typeErrors() {
  const bin = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "tsc.cmd" : "tsc");
  if (!fs.existsSync(path.join(root, "tsconfig.json")) || !fs.existsSync(bin)) return null;
  const result = spawnSync(bin, ["--noEmit", "-p", ".", "--pretty", "false"], { cwd: root, encoding: "utf8", timeout: 600000, maxBuffer: 64e6 });
  if (result.error) return null;
  const errors = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.split("\n").filter((text) => /error TS\d+/.test(text));
  const byCode = {};
  for (const text of errors) {
    const code = /error (TS\d+)/.exec(text)[1];
    byCode[code] = (byCode[code] ?? 0) + 1;
  }
  return { count: errors.length, byCode, first: errors.slice(0, 8) };
}

// ---- Drawings -------------------------------------------------------------------

// The components of a Lot: those its packet names, and every component declared in a file the Lot may change.
function componentIdsOf(lot, graph) {
  const files = new Set(lot.files ?? []);
  const ids = new Set(lot.componentIds ?? []);
  for (const node of graph.nodes) if (node.kind === "component" && files.has(node.file)) ids.add(node.id);
  return ids;
}
async function draw(lot, runDir, extraIds = [], sameProps = null) {
  const graph = readJson(path.join(runDir, "graph.json"));
  const only = new Set([...componentIdsOf(lot, graph), ...extraIds].filter((id) => graph.nodes.some((node) => node.id === id)));
  if (!only.size) return { css: "", renders: [], note: "This Lot names no component to draw." };
  return quietly(async () => {
    const result = renderComponents({ root, runDir, settings, only, sameProps });
    if (result.unavailable) return { css: "", renders: [], note: result.unavailable };
    const classFacts = readJson(path.join(runDir, "facts", "classes.json"), { byFile: {} });
    const css = await buildCss({ root, settings, runDir, classes: [...Object.values(classFacts.byFile ?? {}).flatMap((byToken) => Object.keys(byToken)), ...result.renders.flatMap((render) => classesInHtml(render.html))] });
    return { css: css.css, renders: result.renders, note: css.why ?? null };
  });
}

// What a drawing depends on: its HTML, the CSS rule of each class it carries, and the
// value of each token those rules use. Two drawings with the same signature look the same.
function signatures(drawing) {
  const css = drawing.css ?? "";
  const variables = new Map();
  for (const match of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)[;}]/g)) if (!variables.has(match[1])) variables.set(match[1], match[2].trim());
  const ruleCache = new Map();
  const ruleOf = (name) => {
    if (!ruleCache.has(name)) {
      const escaped = name.replace(/[^\w-]/g, (char) => `\\\\?\\${char}`);
      const found = new RegExp(`\\.${escaped}\\s*\\{[^}]*\\}`).exec(css)?.[0] ?? "";
      const used = [...found.matchAll(/var\(\s*(--[\w-]+)/g)].map((match) => `${match[1]}=${variables.get(match[1]) ?? ""}`);
      ruleCache.set(name, `${found.replace(/\s+/g, " ")}|${used.join(",")}`);
    }
    return ruleCache.get(name);
  };
  const out = new Map();
  for (const render of drawing.renders ?? []) {
    const body = render.ok || render.approx ? render.html : `not drawn: ${render.why}`;
    out.set(`${render.id}|${render.label}`, { render, signature: `${body}\n${[...new Set(classesInHtml(render.html))].sort().map(ruleOf).join("\n")}` });
  }
  return out;
}

function reviewPage(lot, before, after, rows) {
  const payload = { lot: lot.id, title: lot.title, cssBefore: before.css ?? "", cssAfter: after.css ?? "", rows };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${lot.id}: before and after</title>
<style>
:root{--bg:#f6f6f4;--panel:#fff;--ink:#1c1c1a;--soft:#6b6b66;--line:#deded9;--stage:#ececea;--accent:#2f5d50}
@media (prefers-color-scheme:dark){:root{--bg:#161614;--panel:#1f1f1c;--ink:#ecece6;--soft:#a3a39b;--line:#34342f;--stage:#d9d9d6;--accent:#8fc7b3}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1240px;margin:0 auto;padding:16px}h1{font-size:20px;margin:8px 0}h2{font-size:17px;margin:28px 0 8px}p{color:var(--soft);max-width:70ch}
.row{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px;margin:12px 0}
.row.out{border-color:#b4532a}.pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}.one{display:grid;grid-template-columns:minmax(0,1fr)}.side{min-width:0}
.side small{display:block;color:var(--soft);margin-bottom:4px}.stage{background:var(--stage);border-radius:8px;overflow:hidden;min-height:48px;position:relative}
.stage iframe{border:0;display:block;transform-origin:0 0}.none{padding:12px;font-size:13px;color:#55554f}
code{font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--soft)}
@media (max-width:700px){.pair{grid-template-columns:1fr}}
</style></head><body><main id="main"></main>
<script type="application/json" id="data">${JSON.stringify(payload).replace(/</g, "\\u003c")}</script>
<script>
const D = JSON.parse(document.getElementById("data").textContent);
const h = (tag, attrs, ...kids) => { const node = document.createElement(tag); for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k === "class") node.className = v; else if (k === "text") node.textContent = v; else node.setAttribute(k, v); } for (const kid of kids.flat()) if (kid != null && kid !== false) node.append(kid); return node; };
const WIDTH = 720;
function stage(html, css, why) {
  const box = h("div", { class: "stage" });
  if (html == null) { box.append(h("div", { class: "none", text: why || "not drawn" })); return box; }
  requestAnimationFrame(() => {
    const scale = box.clientWidth / WIDTH;
    const frame = h("iframe", { sandbox: "allow-same-origin", width: WIDTH, height: 120, title: "drawing" });
    frame.style.transform = "scale(" + scale + ")";
    frame.addEventListener("load", () => { const doc = frame.contentDocument; const range = doc.createRange(); range.selectNodeContents(doc.body); let bottom = 0; for (const r of range.getClientRects()) if (r.width && r.height && r.height < 4000) bottom = Math.max(bottom, r.bottom); const height = Math.min(900, Math.max(40, Math.ceil(bottom) + 16)); frame.height = height; box.style.height = Math.ceil(height * scale) + "px"; });
    frame.srcdoc = "<!doctype html><html><head><meta charset='utf-8'><style>" + css + "</style><style>html,body{margin:0;background:transparent}body{padding:16px}</style></head><body>" + html + "</body></html>";
    box.append(frame);
  });
  return box;
}
const main = document.getElementById("main");
main.append(h("h1", { text: D.lot + ": " + D.title }), h("p", { text: "Each component of the Lot, drawn on its own before the rework and after it. Only the drawings that differ are shown. A component drawn here alone can look different on a real screen, where its parent styles it too." }));
const sections = [["changed", "Changed"], ["gone", "No longer there"], ["new", "New"]];
for (const [kind, label] of sections) {
  const rows = D.rows.filter((row) => row.kind === kind);
  main.append(h("h2", { text: label + " (" + rows.length + ")" }));
  if (!rows.length) main.append(h("p", { text: "None." }));
  for (const row of rows) {
    main.append(h("div", { class: "row" + (row.outside ? " out" : "") },
      h("b", { text: row.name + (row.label === "usual" ? "" : " · " + row.label) }), " ", h("code", { text: row.file || "" }), row.outside ? h("div", { text: "This component is not in a file of the Lot: check that the change was meant." }) : null,
      h("div", { class: kind === "changed" ? "pair" : "one" },
        kind !== "new" ? h("div", { class: "side" }, h("small", { text: "Before" }), stage(row.before, D.cssBefore, row.whyBefore)) : null,
        kind !== "gone" ? h("div", { class: "side" }, h("small", { text: "After" }), stage(row.after, D.cssAfter, row.whyAfter)) : null)));
  }
}
</script></body></html>
`;
}

// ---- Commands -------------------------------------------------------------------

if (command === "status") {
  process.stdout.write(`${[JSON.stringify({ lots: lots.length, done: done.size, inProgress: lots.filter((lot) => lot.status === "in-progress").map((lot) => lot.id), planned: lots.filter((lot) => lot.status === "planned").length }), ...[...lots].sort((a, b) => a.order - b.order).map(line)].join("\n")}\n`);
} else if (command === "next") {
  const lot = nextLot();
  if (!lot) out({ next: null, why: lots.every((item) => item.status === "done") ? "Every Lot is done." : "No Lot can be started: the planned ones wait for others." });
  else out({ next: lot.id, status: lot.status, title: lot.title, order: lot.order, of: lots.length, files: (lot.files ?? []).length, decisions: (lot.decisions ?? []).length, packet: lot.packet, left: lots.filter((item) => item.status !== "done").length });
} else if (command === "start") {
  const lot = lots.find((item) => item.id === lotId);
  if (!lot) stop(`no Lot "${lotId ?? ""}". Lots here: ${lots.map((item) => item.id).join(", ")}.`);
  if (lot.status === "done") stop(`${lot.id} is done.`);
  if (blockedBy(lot).length) stop(`${lot.id} waits for ${blockedBy(lot).join(", ")}, which ${blockedBy(lot).length === 1 ? "is" : "are"} not done.`);
  const other = lots.find((item) => item.status === "in-progress" && item.id !== lot.id);
  if (other) stop(`${other.id} was started and is not closed. Close it first (lot.mjs close ${other.id}); two Lots open at once cannot be told apart in the review.`);
  const readOnly = (lot.files ?? []).filter((file) => isReadOnly(file, settings));
  if (readOnly.length) stop(`${lot.id} names read-only files (${readOnly.slice(0, 4).join(", ")}). Cut the plan again: plan.mjs --replan`);
  const run = resolveRun([], root);
  const lotDir = path.join(planDir, lot.id);
  const earlier = lots.filter((item) => item.status !== "done" && item.id !== lot.id && (item.order ?? 0) < (lot.order ?? 0));
  const resumed = lot.status === "in-progress" && fs.existsSync(path.join(lotDir, "before.json"));
  if (!resumed) {
    const before = await draw(lot, run.dir);
    writeJson(path.join(lotDir, "before.json"), { run: run.id, ...before });
    const types = typeErrors();
    const uncommitted = git(["status", "--porcelain"], root).split("\n").filter((text) => text && !text.includes(`${DR_DIR}/`));
    lot.status = "in-progress";
    lot.startedAt = today();
    lot.baseline = { head: git(["rev-parse", "HEAD"], root) || null, branch: git(["rev-parse", "--abbrev-ref", "HEAD"], root) || null, typeErrors: types?.count ?? null, typeErrorsByCode: types?.byCode ?? null, uncommittedAtStart: uncommitted.length, drawn: before.renders.filter((render) => render.label === "usual").length };
    // A file an earlier Lot removed is no longer this Lot's to change: the packet says so,
    // so that its absence is not taken for a surprise.
    const gone = (lot.files ?? []).filter((file) => !fs.existsSync(path.join(root, file)));
    if (gone.length) {
      lot.filesGone = [...new Set([...(lot.filesGone ?? []), ...gone])];
      lot.files = lot.files.filter((file) => !gone.includes(file));
      const packetFile = lot.packet ? path.join(root, lot.packet) : null;
      if (packetFile && fs.existsSync(packetFile)) {
        const text = fs.readFileSync(packetFile, "utf8").replace(/\n## Since the plan was cut[\s\S]*$/, "\n");
        writeText(packetFile, `${text.trimEnd()}\n\n## Since the plan was cut\n\nThese files, named above, no longer exist: an earlier Lot removed or moved them. Leave them out; what they held is not this Lot's to change. If a component this Lot needs went with them, reply \`blocked:\`.\n\n${lot.filesGone.map((file) => `- \`${file}\``).join("\n")}\n`);
      }
    }
    lot.componentIds = [...new Set(before.renders.map((render) => render.id))];
    saveLots();
  }
  out({
    started: lot.id, resumed, title: lot.title, packet: lot.packet,
    files: (lot.files ?? []).length, decisions: (lot.decisions ?? []).length,
    baseline: { ...lot.baseline, typeErrorsByCode: undefined },
    ...(earlier.length ? { outOfOrder: `Lots are cut to be done in order, and ${earlier.map((item) => item.id).join(", ")} come${earlier.length === 1 ? "s" : ""} before this one and ${earlier.length === 1 ? "is" : "are"} not done: a value or a file this Lot moves may be what ${earlier.length === 1 ? "it expects" : "they expect"} to find.` } : {}),
    ...((lot.filesGone ?? []).length ? { filesGone: `${lot.filesGone.length} file(s) the plan named no longer exist (an earlier Lot removed them); the packet now says so.` } : {}),
    ...(lot.baseline.typeErrors == null ? { note: "No type check is available here (no tsconfig.json or no `tsc` in node_modules): the Lot will be closed without that gate." } : {}),
    ...(lot.baseline.uncommittedAtStart ? { warning: `${lot.baseline.uncommittedAtStart} file(s) were uncommitted before the Lot started: they cannot be told apart from the Lot's own changes.` } : {}),
    then: `Do the Lot from its packet, then: lot.mjs close ${lot.id}`,
  });
} else if (command === "close") {
  const lot = lots.find((item) => item.id === lotId);
  if (!lot) stop(`no Lot "${lotId ?? ""}".`);
  if (lot.status !== "in-progress") stop(`${lot.id} is ${lot.status}; only a Lot that was started can be closed (lot.mjs start ${lot.id}).`);
  const force = argv.includes("--force");
  const lotDir = path.join(planDir, lot.id);
  // 1. Types: never more errors than before.
  const types = lot.baseline?.typeErrors == null ? null : typeErrors();
  if (types && types.count > lot.baseline.typeErrors && !force) {
    // Which kinds of error grew. When every added error is of a kind the project already had
    // many of, the cause may be the project's type set-up (a missing @types package makes every
    // new element count), not the Lot: that is the owner's call, never decided here.
    const was = lot.baseline.typeErrorsByCode ?? {};
    const added = Object.fromEntries(Object.entries(types.byCode).map(([code, count]) => [code, count - (was[code] ?? 0)]).filter(([, count]) => count > 0));
    const newKinds = Object.keys(added).filter((code) => !was[code]);
    out({
      closed: false, why: "There are more type errors than before the Lot.",
      typeErrors: { before: lot.baseline.typeErrors, after: types.count }, added, newKinds, first: types.first,
      ...(lot.baseline.typeErrorsByCode && !newKinds.length ? { note: "Every added error is of a kind the project already had before the Lot. It may come from the project's type set-up rather than from the Lot: tell the owner; closing anyway (--force) is theirs to choose." } : {}),
      then: `Fix them, then close again. (lot.mjs close ${lot.id} --force closes anyway and records it.)`,
    });
    process.exit(2);
  }
  // 2. The project as it is now.
  const audit = spawnSync(process.execPath, [path.join(here, "audit.mjs")], { cwd: root, encoding: "utf8", maxBuffer: 64e6 });
  if (audit.status !== 0 && !force) {
    out({ closed: false, why: "The project could not be scanned after the Lot.", message: String(audit.stderr ?? "").split("\n").slice(0, 6).join(" "), then: "Fix what the scan says, then close again." });
    process.exit(2);
  }
  const run = resolveRun([], root);
  const graph = readJson(path.join(run.dir, "graph.json"));
  // 3. The same components, drawn again; and whatever the Lot added.
  const changedFiles = lot.baseline?.head ? [...new Set([...git(["diff", "--name-only", lot.baseline.head], root).split("\n"), ...git(["ls-files", "--others", "--exclude-standard"], root).split("\n")].filter(Boolean))] : [];
  const added = graph.nodes.filter((node) => node.kind === "component" && changedFiles.includes(node.file)).map((node) => node.id);
  const before = readJson(path.join(lotDir, "before.json"), { css: "", renders: [] });
  // Drawn with the props each component was drawn with before the Lot, where it still takes them.
  const propsBefore = new Map(before.renders.filter((render) => render.label === "usual" && render.props).map((render) => [render.name, render.props]));
  const after = await draw({ ...lot, componentIds: lot.componentIds ?? [] }, run.dir, added, propsBefore);
  writeJson(path.join(lotDir, "after.json"), { run: run.id, ...after });
  const was = signatures(before);
  const is = signatures(after);
  // A file the Lot created belongs to the Lot; an existing file it changed without being named does not.
  const created = changedFiles.filter((file) => !isTracked(file, lot.baseline?.head));
  const lotFiles = new Set([...(lot.files ?? []), ...created]);
  const fileOf = (id) => String(id).slice(2).split("#")[0];
  const rows = [];
  let unchanged = 0;
  for (const [key, entry] of was) {
    const now = is.get(key);
    const base = { name: entry.render.name, label: entry.render.label, file: fileOf(entry.render.id) };
    if (!now) rows.push({ kind: "gone", ...base, before: entry.render.html ?? null, whyBefore: entry.render.why });
    else if (now.signature === entry.signature) unchanged += 1;
    else rows.push({ kind: "changed", ...base, before: entry.render.html ?? null, whyBefore: entry.render.why, after: now.render.html ?? null, whyAfter: now.render.why, outside: lot.kind !== "tokens" && !lotFiles.has(base.file) });
  }
  for (const [key, entry] of is) if (!was.has(key)) rows.push({ kind: "new", name: entry.render.name, label: entry.render.label, file: fileOf(entry.render.id), after: entry.render.html ?? null, whyAfter: entry.render.why, signature: entry.signature });
  // A component that moved to another file is the same component: pair what is gone
  // with what is new under the same name, and show it as changed (or leave it out when
  // it draws the same).
  for (const gone of rows.filter((row) => row.kind === "gone")) {
    const moved = rows.find((row) => row.kind === "new" && row.name === gone.name && row.label === gone.label && !row.paired);
    if (!moved) continue;
    moved.paired = true;
    const same = was.get([...was.keys()].find((key) => was.get(key).render.name === gone.name && was.get(key).render.label === gone.label && fileOf(was.get(key).render.id) === gone.file))?.signature === moved.signature;
    Object.assign(gone, { kind: same ? "moved-unchanged" : "changed", after: moved.after, whyAfter: moved.whyAfter, file: `${gone.file} → ${moved.file}` });
  }
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (rows[index].paired) rows.splice(index, 1);
    else if (rows[index].kind === "moved-unchanged") {
      rows.splice(index, 1);
      unchanged += 1;
    } else delete rows[index].signature;
  }
  const reviewFile = path.join(lotDir, "review.html");
  writeText(reviewFile, reviewPage(lot, before, after, rows));
  // 4. The ledger and the plan.
  const ledger = readJson(ledgerFile, { version: 1, decisions: {} });
  let applied = 0;
  for (const id of lot.decisions ?? []) {
    const entry = ledger.decisions?.[id];
    if (!entry || entry.status !== "settled") continue;
    Object.assign(entry, { status: "applied", appliedAt: today(), lot: lot.id });
    applied += 1;
  }
  writeJson(ledgerFile, ledger);
  const outsideLot = changedFiles.filter((file) => !(lot.files ?? []).includes(file) && !file.startsWith(`${DR_DIR}/`) && isTracked(file, lot.baseline?.head));
  const note = argValue("--note", argv) ?? null;
  lot.status = "done";
  lot.closedAt = today();
  lot.result = {
    typeErrors: types ? { before: lot.baseline.typeErrors, after: types.count } : null,
    drawings: { unchanged, changed: rows.filter((row) => row.kind === "changed").length, gone: rows.filter((row) => row.kind === "gone").length, new: rows.filter((row) => row.kind === "new").length },
    changedOutsideTheLot: rows.filter((row) => row.outside).map((row) => row.name),
    existingFilesChangedOutsideTheLot: outsideLot,
    forced: force, note, run: run.id, review: path.relative(root, reviewFile),
  };
  saveLots();
  done.add(lot.id);
  const following = nextLot();
  out({
    closed: lot.id, ...lot.result, decisionsApplied: applied,
    ...(lot.result.changedOutsideTheLot.length ? { lookAt: "Some drawings changed for components that are not in a file of the Lot: they are framed in the review page." } : {}),
    next: following ? `${following.id}: ${following.title}` : "Every Lot is done. /dr-audit shows what is left.",
  }, 15);
} else {
  stop(`unknown command "${command}". Use one of: next, status, start <lot>, close <lot>.`);
}

// A file that existed before the Lot started (so a change to it is a change, not a creation).
function isTracked(file, head) {
  if (!head) return false;
  try {
    execFileSync("git", ["cat-file", "-e", `${head}:${file}`], { cwd: root, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}
