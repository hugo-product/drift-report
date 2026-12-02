#!/usr/bin/env node
// dr render: draws the components of a Run on their own, without a story and without
// a browser, so that look-alike components can be compared by eye on the decision
// board. It uses the project's own react-dom/server, typescript and Tailwind (see
// render-lib.mjs); it installs nothing and writes only inside `.dr/`.
//
//   render.mjs [--run <id>] [--focus <zone | family | component | part of a path>] [--no-variants] [--out <file>]
//
// Writes <run>/render/renders.json: { run, css, renders: [{ id, name, label, props, ok, html | why, approx? }] }
// `label` is "usual" (the props the app passes most) or one listed value ("size=lg").
// A component that cannot be drawn on its own has `ok: false` and the reason; when its
// Frame is known it also has `approx: true` and a rough drawing made from the Frame's classes.
import path from "node:path";
import { projectRoot, loadSettings, resolveRun, readJson, writeJson, argValue, familyIndex, countBy, out } from "./lib.mjs";
import { renderComponents, buildCss, classesInHtml, quietly } from "./render-lib.mjs";

const root = projectRoot();
const argv = process.argv.slice(2);
const settings = loadSettings(root);
const run = resolveRun(argv, root);
const focus = argValue("--focus", argv) ?? null;
const outFile = argValue("--out", argv) ? path.resolve(root, argValue("--out", argv)) : path.join(run.dir, "render", "renders.json");

const graph = readJson(path.join(run.dir, "graph.json"));
let only = null;
if (focus) {
  const want = focus.trim().toLowerCase();
  const families = familyIndex(run.dir, graph, settings);
  only = new Set(graph.nodes
    .filter((node) => node.kind === "component")
    .filter((node) => node.name.toLowerCase() === want || String(families.get(node.id) ?? "").toLowerCase() === want || String(node.zone ?? "").toLowerCase() === want || (want.length >= 3 && node.file.toLowerCase().includes(want)))
    .map((node) => node.id));
  if (!only.size) {
    process.stderr.write(`dr render: nothing matches "${focus}" (a Zone, a Family, a component name or part of a path).\n`);
    process.exit(1);
  }
}

const { result, css } = await quietly(async () => {
  const result = renderComponents({ root, runDir: run.dir, settings, only, variants: !argv.includes("--no-variants") });
  if (result.unavailable) return { result };
  // The CSS covers every class of the project's code as well as the renders, so that a
  // Pattern can be drawn from its classes on the board with the same stylesheet.
  const classFacts = readJson(path.join(run.dir, "facts", "classes.json"), { byFile: {} });
  const classes = [
    ...Object.values(classFacts.byFile ?? {}).flatMap((byToken) => Object.keys(byToken)),
    ...result.renders.flatMap((render) => classesInHtml(render.html)),
  ];
  return { result, css: await buildCss({ root, settings, runDir: run.dir, classes }) };
});
if (result.unavailable) {
  process.stderr.write(`dr render: ${result.unavailable}\n`);
  process.exit(1);
}
writeJson(outFile, { run: run.id, generatedAt: new Date().toISOString(), focus, css: css.css, cssFrom: css.how ?? null, cssMissing: css.why ?? null, renders: result.renders });

const failed = result.renders.filter((render) => render.label === "usual" && !render.ok);
out({
  run: run.id,
  focus,
  components: result.components,
  rendered: result.rendered,
  drawnRoughly: result.roughly,
  notDrawn: result.failed,
  renders: result.renders.filter((render) => render.ok).length,
  css: css.css ? `${Math.round(css.css.length / 1024)} KB, ${css.how}` : null,
  ...(css.why ? { cssMissing: css.why } : {}),
  whyNot: Object.fromEntries(countBy(failed, (render) => render.why.replace(/:.*$/, "")).slice(0, 6)),
  sampleNotDrawn: failed.slice(0, 5).map((render) => `${render.name}: ${render.why}`),
  wrote: path.relative(root, outFile),
});
