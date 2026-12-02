#!/usr/bin/env node
// dr-init helper: looks at the project and prints a proposed settings.json on
// stdout. It writes nothing. The skill shows the proposal, asks the owner the
// project-specific questions, then writes .dr/settings.json itself.
//
//   node detect.mjs            run from the project root
import fs from "node:fs";
import path from "node:path";
import { projectRoot, readJson, git, walk } from "./lib.mjs";

const root = projectRoot();
const pkg = readJson(path.join(root, "package.json"), {});
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
const has = (name) => Object.prototype.hasOwnProperty.call(deps, name);
const exists = (rel) => fs.existsSync(path.join(root, rel));
const notes = [];

// Framework.
let framework = "unknown";
if (has("next")) framework = "next";
else if (has("@remix-run/react") || has("react-router")) framework = "react-router";
else if (has("vite") && has("react")) framework = "react-vite";
else if (has("react")) framework = "react";
if (!has("react")) notes.push("React was not found. The scan reads JSX/TSX; other view layers are not supported yet.");

// Styling.
let styling = "unknown";
const tailwind = deps.tailwindcss ?? "";
// The major version is the first number of the range ("^4", "~4.1.0", ">=4"); Tailwind 4's
// own entry points (@tailwindcss/postcss, /vite, /cli) also say 4 when the range says nothing.
const tailwindMajor = Number(/\d+/.exec(tailwind)?.[0] ?? NaN);
const tailwind4Entry = ["@tailwindcss/postcss", "@tailwindcss/vite", "@tailwindcss/cli", "@tailwindcss/node"].some(has);
if (tailwind) styling = tailwindMajor >= 4 || (Number.isNaN(tailwindMajor) && tailwind4Entry) ? "tailwind-v4" : "tailwind-v3";
else if (has("styled-components") || has("@emotion/react")) styling = "css-in-js";
else if (has("@vanilla-extract/css")) styling = "vanilla-extract";
if (!styling.startsWith("tailwind")) notes.push(`Styling looks like "${styling}". Class-based checks (tokens, scales, patterns) are written for Tailwind and will find little here.`);

// Source directories.
const CANDIDATES = ["src", "app", "pages", "components", "features", "ui", "lib", "hooks", "slices", "layouts", "styles"];
const sourceDirs = CANDIDATES.filter((dir) => exists(dir) && fs.statSync(path.join(root, dir)).isDirectory());
if (sourceDirs.includes("src")) for (const dir of [...sourceDirs]) if (dir !== "src" && !["app", "pages"].includes(dir)) notes.push(`Both src/ and ${dir}/ exist: check that ${dir}/ really holds interface code.`);

// Storybook.
const configDir = [".storybook", "storybook", ".config/storybook"].find(exists) ?? null;
let storyGlobs = [];
if (configDir) {
  const main = ["main.ts", "main.js", "main.mjs", "main.tsx"].map((name) => path.join(root, configDir, name)).find((file) => fs.existsSync(file));
  if (main) {
    const text = fs.readFileSync(main, "utf8");
    const block = /stories\s*:\s*\[([\s\S]*?)\]/.exec(text);
    if (block) storyGlobs = [...block[1].matchAll(/["'`]([^"'`]+)["'`]/g)].map((match) => path.posix.normalize(path.posix.join(configDir, match[1])));
  }
}
const storybookVersion = deps.storybook ?? deps["@storybook/react"] ?? null;
if (!configDir) notes.push("No Storybook configuration found. Story checks will report every component as lacking a story.");

// Screens.
let screens = { kind: "none" };
const appDir = ["app", "src/app"].find((dir) => exists(dir));
const pagesDir = ["pages", "src/pages"].find((dir) => exists(dir));
if (framework === "next" && appDir) screens = { kind: "next-app", dir: appDir };
else if (pagesDir) screens = { kind: "globs", include: [`${pagesDir}/**/*.{tsx,jsx}`] };
else if (exists("src/routes")) screens = { kind: "globs", include: ["src/routes/**/*.{tsx,jsx}"] };
if (screens.kind === "none") notes.push("No screens were found. Say in the settings where the screens (routes, pages) live, or Reach will be 0 everywhere.");

// Token files: CSS files that declare custom properties for the whole page (in :root, html,
// :host, a theme class or attribute, or @theme), biggest first. A file whose properties all
// sit under one component's own class (`.embla-carousel { --slide-size: … }`) holds that
// component's settings, not tokens.
const GLOBAL_SELECTOR = /^(:root|html|:host|body|\*|\.dark|\.light|\.theme[\w-]*|\[data-[\w-]*theme[\w-]*[^\]]*\]|\[data-mode[^\]]*\])$/;
function globalDeclarations(text) {
  const stack = [];
  let count = 0;
  let start = 0;
  const clean = text.replace(/\/\*[\s\S]*?\*\//g, "");
  for (let index = 0; index < clean.length; index++) {
    const char = clean[index];
    if (char === "{") {
      stack.push(clean.slice(start, index).trim());
      start = index + 1;
    } else if (char === "}") {
      stack.pop();
      start = index + 1;
    } else if (char === ";") {
      const statement = clean.slice(start, index).trim();
      start = index + 1;
      if (!/^--[\w-]+\s*:/.test(statement)) continue;
      // Global when every selector of the innermost rule is global, or inside @theme.
      const inner = stack.filter((header) => !/^@(media|supports|layer|container)\b/.test(header));
      const header = inner[inner.length - 1] ?? "";
      if (/^@theme\b/.test(header) || (header && header.split(",").every((part) => GLOBAL_SELECTOR.test(part.trim().replace(/:where\((.*)\)$/, "$1"))))) count++;
    }
  }
  return count;
}
const cssFiles = walk(root, sourceDirs.length ? sourceDirs : ["."], []).filter((file) => file.endsWith(".css"));
const tokenFiles = cssFiles
  .map((file) => {
    const text = fs.readFileSync(path.join(root, file), "utf8");
    return { file, declarations: (text.match(/^\s*--[\w-]+\s*:/gm) ?? []).length, global: globalDeclarations(text), theme: /@theme\b/.test(text) };
  })
  .filter((entry) => entry.global >= 5 || entry.theme)
  .sort((a, b) => b.declarations - a.declarations);
const tailwindConfig = ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs", "tailwind.config.cjs"].find(exists);
if (tailwindConfig) {
  // Tailwind 4 reads a JavaScript config only when a stylesheet loads it with @config.
  const loaded = cssFiles.some((file) => /@config\b/.test(fs.readFileSync(path.join(root, file), "utf8")));
  if (styling === "tailwind-v4" && !loaded) notes.push(`${tailwindConfig} exists but no stylesheet loads it with @config: Tailwind 4 ignores it, and so does the scan. It is probably left over from Tailwind 3.`);
  else notes.push(`${tailwindConfig} is in use. Tokens defined there (theme.extend) are not read by the scan; only CSS custom properties are.`);
}

// What to leave out: route handlers draw nothing; a route or route group named like a
// staging page, a sandbox or a playground is usually not part of the product.
const exclude = [];
const TRIAL = /(^|[-_(])(staging|sandbox|playground|debug|demo|test|preview|dev)([-_)]|$)/i;
if (screens.kind === "next-app") {
  if (exists(`${screens.dir}/api`)) exclude.push(`${screens.dir}/api/**`);
  for (const entry of fs.readdirSync(path.join(root, screens.dir), { withFileTypes: true })) {
    if (entry.isDirectory() && TRIAL.test(entry.name)) {
      exclude.push(`${screens.dir}/${entry.name}/**`);
      notes.push(`${screens.dir}/${entry.name}/ looks like a page for trying things out, so it is proposed as excluded: keep it in if it is part of the product.`);
    }
  }
}

// A folder holds interface code when a good share of its code files are JSX or TSX;
// lib/ or hooks/ full of plain .ts files would only add Zones with nothing to show.
const CODE = /\.(tsx|jsx|ts|js|mjs)$/;
const holdsInterface = (dir) => {
  const files = walk(root, [dir], []).filter((file) => CODE.test(file) && !/\.(test|spec|stories)\./.test(file));
  const views = files.filter((file) => /\.(tsx|jsx)$/.test(file)).length;
  return files.length > 0 && views / files.length >= 0.25;
};

const readOnlyHints = ["slices", "generated", "vendor", "__generated__"].filter((dir) => exists(dir)).map((dir) => `${dir}/**`);

// Zones: a first guess for the owner to rename. Next.js route groups first (each is a
// part of the product), then a folder of generated or content-managed code on its own,
// then everything else that holds interface code in one Zone.
const zones = [];
if (screens.kind === "next-app") {
  const groups = fs.readdirSync(path.join(root, screens.dir), { withFileTypes: true }).filter((entry) => entry.isDirectory() && /^\(.*\)$/.test(entry.name) && !TRIAL.test(entry.name));
  for (const group of groups) zones.push({ name: group.name.slice(1, -1), include: [`${screens.dir}/${group.name}/**`] });
}
const apart = sourceDirs.filter((dir) => readOnlyHints.includes(`${dir}/**`));
for (const dir of apart) zones.push({ name: dir, include: [`${dir}/**`] });
const rest = sourceDirs.filter((dir) => !apart.includes(dir) && (dir === screens.dir || holdsInterface(dir)));
if (rest.length) zones.push({ name: "app", include: rest.map((dir) => `${dir}/**`) });
const quiet = sourceDirs.filter((dir) => !apart.includes(dir) && !rest.includes(dir));
if (quiet.length) notes.push(`${quiet.map((dir) => `${dir}/`).join(", ")} hold${quiet.length === 1 ? "s" : ""} little interface code, so no Zone names ${quiet.length === 1 ? "it" : "them"}: a component found there is filed as unzoned.`);

// A component kit the project builds on: its wrappers are often the intended single entry point.
const componentKit = exists("components.json") || has("@radix-ui/react-slot") || has("radix-ui") ? "shadcn / Radix" : has("@mui/material") ? "MUI" : has("@carbon/react") ? "Carbon" : has("@shopify/polaris") ? "Polaris" : has("@primer/react") ? "Primer" : null;
if (componentKit) notes.push(`The project builds on ${componentKit}. A component drawn by one of its primitives has no Frame the scan can see, and a thin wrapper around a primitive is usually meant.`);
// What the drawings need: the project's own react-dom and Tailwind, installed.
if (!has("react-dom")) notes.push("`react-dom` is not among the project's packages: components cannot be drawn for the decision board.");

const proposal = {
  version: 1,
  project: { name: pkg.name ?? path.basename(root) },
  stack: { framework, styling, storybook: { configDir, storyGlobs, version: storybookVersion } },
  sourceDirs,
  exclude,
  tokenFiles: tokenFiles.map((entry) => entry.file),
  screens,
  zones,
  readOnly: [],
  reportLanguage: "en",
  workingRules: "",
  storyTree: { template: "Components/{family}/{name}" },
};

process.stdout.write(`${JSON.stringify({
  proposal,
  detected: {
    typescript: has("typescript"),
    tokenFiles,
    readOnlyHints,
    gitRoot: git(["rev-parse", "--show-toplevel"], root) || null,
    drExcluded: (() => {
      const exclude = path.join(git(["rev-parse", "--git-dir"], root) || ".git", "info", "exclude");
      const file = path.isAbsolute(exclude) ? exclude : path.join(root, exclude);
      return fs.existsSync(file) && /^\.dr\/?$/m.test(fs.readFileSync(file, "utf8"));
    })(),
    existingSettings: exists(".dr/settings.json"),
  },
  notes,
}, null, 1)}\n`);
