// Isolated rendering for the DR suite: draws a component on its own, with no story
// and no browser, using what the project already has installed.
//
//   - the component's file is loaded with a require hook that compiles TypeScript and
//     JSX on the fly with the project's own `typescript`;
//   - it is rendered to static HTML with the project's own `react-dom/server`;
//   - the CSS is built by the project's own Tailwind from the project's own stylesheet,
//     for the classes the renders really carry.
//
// Nothing is installed and nothing is written outside `.dr/`. What cannot be drawn
// this way (a component that needs a router, a provider, fetched data or a portal) is
// reported with the reason, and drawn roughly from the classes of its Frame instead.
import fs from "node:fs";
import path from "node:path";
import Module from "node:module";
import { execFileSync } from "node:child_process";
import { readJson, loadTypeScript, importRules, elementsByComponent, frameOf, lookOf } from "./lib.mjs";

const ASSET = /\.(css|scss|sass|less|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp4|webm)$/i;
const MAX_VARIANTS_PER_PROP = 6;
const MAX_RENDERS_PER_COMPONENT = 12;

// ---- Loading the project's code ------------------------------------------------

let hooked = false;
function hookRequire(root, settings, ts) {
  if (hooked) return;
  hooked = true;
  const inProject = (filename) => filename.startsWith(root + path.sep) && !filename.includes(`${path.sep}node_modules${path.sep}`);
  const compile = (module, filename) => {
    const output = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      fileName: filename,
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true, allowJs: true },
    });
    module._compile(output.outputText, filename);
  };
  for (const ext of [".tsx", ".ts", ".jsx"]) Module._extensions[ext] = compile;
  // A .js or .mjs file of the project may hold JSX or `import`: compile those too, and leave packages alone.
  for (const ext of [".js", ".mjs"]) {
    const original = Module._extensions[ext] ?? Module._extensions[".js"];
    Module._extensions[ext] = (module, filename) => (inProject(filename) ? compile(module, filename) : original(module, filename));
  }
  // Node tries extensions in the order of Module._extensions, where .json comes before the
  // ones added above: `./fallback-map` would load fallback-map.json beside fallback-map.ts.
  // Move .json and .node to the end, so the project's own source is found first.
  for (const ext of [".json", ".node"]) {
    const handler = Module._extensions[ext];
    if (!handler) continue;
    delete Module._extensions[ext];
    Module._extensions[ext] = handler;
  }

  // Aliases ("@/components/ui/button") and bare imports under a baseUrl.
  const { baseUrl, aliasRules } = importRules(root, settings, ts);
  const candidatesOf = (request) => {
    const out = [];
    for (const { pattern, targets, base } of aliasRules) {
      const star = pattern.indexOf("*");
      if (star < 0) {
        if (request === pattern) for (const target of targets) out.push(path.join(root, base, target));
        continue;
      }
      const prefix = pattern.slice(0, star);
      const suffix = pattern.slice(star + 1);
      if (!request.startsWith(prefix) || !request.endsWith(suffix)) continue;
      const middle = request.slice(prefix.length, request.length - suffix.length);
      for (const target of targets) out.push(path.join(root, base, target.replace("*", middle)));
    }
    if (baseUrl && !request.startsWith(".") && !path.isAbsolute(request)) out.push(path.join(root, baseUrl, request));
    return out;
  };
  const originalResolve = Module._resolveFilename;
  Module._resolveFilename = function resolve(request, parent, ...rest) {
    if (!request.startsWith(".") && !path.isAbsolute(request)) {
      for (const candidate of candidatesOf(request)) {
        try {
          return originalResolve.call(this, candidate, parent, ...rest);
        } catch {
          // try the next target, then the request as it is
        }
      }
    }
    return originalResolve.call(this, request, parent, ...rest);
  };

  // What has no meaning outside the app: assets, and the parts of the framework that
  // need the running app around them. They are stood in for, so that a component that
  // only links, shows an image or reads the path can still be drawn.
  const projectRequire = Module.createRequire(path.join(root, "package.json"));
  const React = projectRequire("react");
  const el = React.createElement;
  const router = { push() {}, replace() {}, back() {}, forward() {}, refresh() {}, prefetch() {} };
  const fontStub = new Proxy(() => ({ className: "", variable: "", style: {} }), { get: (target, key) => (key === "__esModule" ? false : target) });
  const STANDINS = {
    "next/link": () => {
      const Link = React.forwardRef(({ href, prefetch, replace, scroll, shallow, passHref, legacyBehavior, locale, ...props }, ref) => el("a", { ...props, ref, href: typeof href === "string" ? href : "#" }));
      return { __esModule: true, default: Link };
    },
    "next/image": () => {
      const Image = React.forwardRef(({ src, alt = "", fill, priority, placeholder, blurDataURL, quality, loader, unoptimized, sizes, ...props }, ref) =>
        el("img", { ...props, ref, alt, src: typeof src === "string" ? src : src?.src ?? "", style: fill ? { position: "absolute", inset: 0, width: "100%", height: "100%", ...(props.style ?? {}) } : props.style }));
      return { __esModule: true, default: Image };
    },
    "next/navigation": () => ({
      __esModule: true,
      useRouter: () => router, usePathname: () => "/", useSearchParams: () => new URLSearchParams(), useParams: () => ({}),
      useSelectedLayoutSegment: () => null, useSelectedLayoutSegments: () => [], redirect() {}, notFound() {}, permanentRedirect() {},
    }),
    "next/router": () => ({ __esModule: true, useRouter: () => ({ ...router, pathname: "/", query: {}, asPath: "/", route: "/", events: { on() {}, off() {} } }), default: { ...router } }),
    "server-only": () => ({}),
    "client-only": () => ({}),
  };
  const standinCache = new Map();
  const originalLoad = Module._load;
  Module._load = function load(request, parent, ...rest) {
    const clean = request.replace(/\?.*$/, "");
    if (STANDINS[clean]) {
      if (!standinCache.has(clean)) standinCache.set(clean, STANDINS[clean]());
      return standinCache.get(clean);
    }
    if (/^next\/font(\/|$)/.test(clean)) return fontStub;
    if (ASSET.test(clean)) {
      // A CSS module answers every class name with itself; any other asset is a path.
      if (/\.module\.(css|scss|sass|less)$/i.test(clean)) return new Proxy({}, { get: (target, key) => (key === "__esModule" ? false : String(key)) });
      if (/\.(css|scss|sass|less)$/i.test(clean)) return {};
      return { __esModule: true, default: clean, src: clean, width: 16, height: 16 };
    }
    return originalLoad.call(this, request, parent, ...rest);
  };
}

// ---- Props ---------------------------------------------------------------------

const SHOWN_WHEN_TRUE = /^(open|isOpen|opened|show|shown|visible|isVisible|defaultOpen|active|isActive)$/;

// The props of the usual render: for a prop with listed values, the value the app
// passes most, else its default, else the first; for the rest, something of the right kind.
function usualProps(node) {
  const props = {};
  for (const prop of node.data?.props ?? []) {
    const used = Object.entries(node.data.uses?.props?.[prop.name]?.values ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0];
    const type = String(prop.type ?? "");
    if (prop.values?.length) {
      if (used && prop.values.includes(used)) props[prop.name] = used;
      else if (prop.default === undefined && !prop.optional) props[prop.name] = prop.values[0];
      continue;
    }
    if (SHOWN_WHEN_TRUE.test(prop.name) && /boolean|variant/.test(type)) {
      props[prop.name] = true;
      continue;
    }
    if (prop.name === "children") {
      props.children = node.name.replace(/([a-z])([A-Z])/g, "$1 $2");
      continue;
    }
    if (prop.optional) {
      if (/^(title|label|heading|name|text|placeholder)$/.test(prop.name) && /string|ReactNode/.test(type)) props[prop.name] = used ?? node.name.replace(/([a-z])([A-Z])/g, "$1 $2");
      continue;
    }
    if (/=>/.test(type) || /^on[A-Z]/.test(prop.name)) props[prop.name] = () => {};
    else if (/ReactNode|ReactElement|JSX\.Element/.test(type)) props[prop.name] = prop.name;
    else if (type === "string") props[prop.name] = used ?? (/^(title|label|heading|name)$/.test(prop.name) ? node.name.replace(/([a-z])([A-Z])/g, "$1 $2") : prop.name);
    else if (type === "number") props[prop.name] = Number(used) || 1;
    else if (type === "boolean") props[prop.name] = false;
    else if (/\[\]$|^Array</.test(type)) props[prop.name] = [];
    else return { error: `needs a value for its required prop \`${prop.name}\` (${type.slice(0, 40) || "unknown type"}) that cannot be made up` };
  }
  return { props };
}

// One render per listed value of each prop, beside the usual one.
function variantsOf(node, usual) {
  const out = [];
  for (const prop of node.data?.props ?? []) {
    if (!prop.values?.length || prop.values.length > MAX_VARIANTS_PER_PROP) continue;
    for (const value of prop.values) {
      if (usual[prop.name] === value || (usual[prop.name] === undefined && prop.default === value)) continue;
      out.push({ label: `${prop.name}=${value}`, props: { ...usual, [prop.name]: value } });
    }
  }
  for (const prop of node.data?.props ?? []) {
    if (prop.name === "disabled" && /boolean/.test(String(prop.type))) out.push({ label: "disabled", props: { ...usual, disabled: true } });
    if (prop.name === "loading" && /boolean/.test(String(prop.type))) out.push({ label: "loading", props: { ...usual, loading: true } });
  }
  return out.slice(0, MAX_RENDERS_PER_COMPONENT - 1);
}

const shownProps = (props) => Object.fromEntries(Object.entries(props).map(([key, value]) => [key, typeof value === "function" ? "fn" : value]));

// ---- Rendering -----------------------------------------------------------------

// Renders the components of a Run. `only` narrows to a set of component ids.
// `sameProps` (component name -> the props of an earlier usual render, as that render
// recorded them) draws a component with the props it was drawn with before, so that
// two drawings differ only by what the code draws, not by which props the app passes most today.
// Returns { renders: [{ id, name, label, props, ok, html | why, approx? }], rendered, failed }.
export function renderComponents({ root, runDir, settings, only = null, variants = true, sameProps = null }) {
  const ts = loadTypeScript(root);
  const projectRequire = Module.createRequire(path.join(root, "package.json"));
  let React;
  let renderToStaticMarkup;
  try {
    React = projectRequire("react");
    ({ renderToStaticMarkup } = projectRequire("react-dom/server"));
  } catch {
    return { renders: [], rendered: 0, failed: 0, unavailable: "The project has no `react` and `react-dom` installed (run its package manager's install first)." };
  }
  hookRequire(root, settings, ts);
  const graph = readJson(path.join(runDir, "graph.json"));
  const elements = readJson(path.join(runDir, "facts", "elements.json"), { elements: [] }).elements ?? [];
  const elementsOf = elementsByComponent(graph, elements);
  const components = graph.nodes.filter((node) => node.kind === "component" && (!only || only.has(node.id)));

  // A rough drawing for what cannot be rendered: the Frame's own classes around the component's name.
  const roughOf = (node) => {
    const looks = (elementsOf.get(node.id) ?? []).map((element) => ({ line: element.line, tag: element.tag, look: lookOf(element.classes), classes: element.classes })).filter((item) => item.look.length >= 3);
    const frame = frameOf(looks);
    if (!frame) return null;
    const tag = /^[a-z][a-z0-9]*$/.test(frame.tag) ? frame.tag : "div";
    const safeTag = ["input", "img", "br", "hr"].includes(tag) ? "div" : tag;
    return `<${safeTag} class="${frame.classes.join(" ").replace(/"/g, "&quot;")}">${node.name}</${safeTag}>`;
  };

  const renders = [];
  const quiet = { error: console.error, warn: console.warn, log: console.log };
  console.error = console.warn = console.log = () => {};
  // Drawing never reaches the network. A file or a component that fetches as it loads or
  // renders (an async server component) would call the project's real backend: every
  // request waits forever instead, so neither a response nor an error comes back.
  const network = { fetch: globalThis.fetch, WebSocket: globalThis.WebSocket, EventSource: globalThis.EventSource };
  globalThis.fetch = () => new Promise(() => {});
  for (const name of ["WebSocket", "EventSource"]) {
    if (network[name]) globalThis[name] = class { constructor() { throw new Error(`${name} is blocked while drawing`); } };
  }
  try {
    for (const node of components) {
      const base = { id: node.id, name: node.name };
      const made = usualProps(node);
      const earlier = sameProps?.get(node.name);
      if (earlier && !made.error) {
        const declared = new Set((node.data?.props ?? []).map((prop) => prop.name));
        const kept = Object.fromEntries(Object.entries(earlier).filter(([name]) => !declared.size || declared.has(name)).map(([name, value]) => [name, value === "fn" ? () => {} : value]));
        made.props = { ...made.props, ...kept };
      }
      let Component = null;
      let why = made.error ?? null;
      if (!why) {
        try {
          const loaded = projectRequire(path.join(root, node.file));
          Component = loaded?.[node.data?.exportName] ?? (node.data?.exportName === "default" ? loaded?.default : null) ?? loaded?.[node.name] ?? null;
          if (!Component) why = "its export could not be found once the file was loaded";
        } catch (error) {
          why = `its file cannot be loaded on its own: ${String(error?.message ?? error).split("\n")[0].slice(0, 200)}`;
        }
      }
      const draw = (label, props) => {
        try {
          const html = renderToStaticMarkup(React.createElement(Component, props));
          if (!html.trim()) return { ...base, label, props: shownProps(props), ok: false, why: "it renders nothing on its own (closed by default, or drawn through a portal)" };
          return { ...base, label, props: shownProps(props), ok: true, html };
        } catch (error) {
          return { ...base, label, props: shownProps(props), ok: false, why: `it cannot be drawn on its own: ${String(error?.message ?? error).split("\n")[0].slice(0, 200)}` };
        }
      };
      const usual = why ? { ...base, label: "usual", props: shownProps(made.props ?? {}), ok: false, why } : draw("usual", made.props);
      if (!usual.ok) {
        const rough = roughOf(node);
        if (rough) Object.assign(usual, { approx: true, html: rough });
      }
      renders.push(usual);
      if (usual.ok && variants) for (const variant of variantsOf(node, made.props)) renders.push(draw(variant.label, variant.props));
    }
  } finally {
    Object.assign(console, quiet);
    for (const [name, value] of Object.entries(network)) if (value !== undefined) globalThis[name] = value;
  }
  const usualRenders = renders.filter((render) => render.label === "usual");
  return {
    renders,
    components: components.length,
    rendered: usualRenders.filter((render) => render.ok).length,
    roughly: usualRenders.filter((render) => !render.ok && render.approx).length,
    failed: usualRenders.filter((render) => !render.ok && !render.approx).length,
  };
}

// ---- CSS -----------------------------------------------------------------------

// The stylesheet Tailwind starts from: the first token file or CSS file that imports it.
function entryStylesheet(root, settings, runDir) {
  const files = readJson(path.join(runDir, "facts", "tokens.json"), { tokens: [] }).tokens?.flatMap((token) => (token.declarations ?? []).map((item) => item.file)) ?? [];
  const candidates = [...new Set([...(settings.tokenFiles ?? []), ...files])];
  const reads = candidates.map((file) => ({ file, text: (() => { try { return fs.readFileSync(path.join(root, file), "utf8"); } catch { return ""; } })() }));
  return reads.find((item) => /@import\s+["']tailwindcss|@tailwind\s+/.test(item.text)) ?? reads.find((item) => item.text) ?? null;
}

// Builds the CSS for a set of class names with the project's own Tailwind.
// Returns { css, how } or { css: "", why }.
export async function buildCss({ root, settings, runDir, classes }) {
  const projectRequire = Module.createRequire(path.join(root, "package.json"));
  const entry = entryStylesheet(root, settings, runDir);
  if (!entry) return { css: "", why: "No stylesheet was found (`tokenFiles` in the settings is empty)." };
  const candidates = [...new Set(classes)].filter(Boolean);
  const base = path.dirname(path.join(root, entry.file));
  // Tailwind 4, through the package its own tools use: it loads the stylesheet's imports, plugins and config.
  try {
    const { compile } = projectRequire("@tailwindcss/node");
    const compiler = await compile(entry.text, { base, onDependency() {} });
    return { css: compiler.build(candidates), how: `tailwind 4 (@tailwindcss/node) from ${entry.file}` };
  } catch {
    // not there, or it could not read this stylesheet: try the next way
  }
  // Tailwind 4, the core package alone.
  try {
    const tailwind = projectRequire("tailwindcss");
    if (typeof tailwind.compile === "function") {
      const packageDir = path.dirname(projectRequire.resolve("tailwindcss/package.json"));
      const compiler = await tailwind.compile(entry.text, {
        base,
        loadStylesheet: async (id, from) => {
          const file = id === "tailwindcss" ? path.join(packageDir, "index.css") : id.startsWith("tailwindcss/") ? path.join(packageDir, id.slice(12)) : path.resolve(from, id);
          const resolved = fs.existsSync(file) ? file : `${file}.css`;
          return { path: resolved, base: path.dirname(resolved), content: fs.readFileSync(resolved, "utf8") };
        },
        loadModule: async (id, from) => {
          const resolved = Module.createRequire(path.join(from, "x.js")).resolve(id);
          return { path: resolved, base: path.dirname(resolved), module: projectRequire(resolved) };
        },
      });
      return { css: compiler.build(candidates), how: `tailwind 4 (tailwindcss) from ${entry.file}` };
    }
  } catch {
    // try the command line
  }
  // Tailwind 3 (or 4 with its command line): the project's own binary, fed with the classes as a content file.
  const bin = path.join(root, "node_modules", ".bin", process.platform === "win32" ? "tailwindcss.cmd" : "tailwindcss");
  if (fs.existsSync(bin)) {
    const workDir = path.join(runDir, "render");
    fs.mkdirSync(workDir, { recursive: true });
    const content = path.join(workDir, "classes.html");
    const output = path.join(workDir, "classes.css");
    fs.writeFileSync(content, `<div class="${candidates.join(" ").replace(/"/g, "&quot;")}"></div>`);
    try {
      execFileSync(bin, ["-i", path.join(root, entry.file), "-o", output, "--content", content], { cwd: root, stdio: ["ignore", "ignore", "ignore"], timeout: 120000 });
      return { css: fs.readFileSync(output, "utf8"), how: `tailwind command line from ${entry.file}` };
    } catch (error) {
      return { css: "", why: `The project's Tailwind command line failed on ${entry.file}: ${String(error?.message ?? error).split("\n")[0].slice(0, 160)}` };
    }
  }
  return { css: "", why: "No Tailwind was found in the project's node_modules, so the renders have no styles." };
}

// Runs `fn` (drawing, then building the CSS) with the project's own output silenced: its
// logger or a stray print would otherwise land in the script's stdout, before the one
// line of JSON the skill reads. A logger such as pino writes to the file descriptor
// itself, so fs.write and fs.writeSync on 1 and 2 are held too, not only process.stdout.
export async function quietly(fn) {
  const held = { stdout: process.stdout.write, stderr: process.stderr.write, writeSync: fs.writeSync, write: fs.write };
  const standard = (fd) => fd === 1 || fd === 2;
  const size = (buffer) => (typeof buffer === "string" ? Buffer.byteLength(buffer) : buffer?.length ?? 0);
  process.stdout.write = process.stderr.write = (chunk, encoding, callback) => {
    const done = typeof encoding === "function" ? encoding : callback;
    if (typeof done === "function") done();
    return true;
  };
  fs.writeSync = (fd, buffer, ...rest) => (standard(fd) ? size(buffer) : held.writeSync.call(fs, fd, buffer, ...rest));
  fs.write = (fd, buffer, ...rest) => {
    if (!standard(fd)) return held.write.call(fs, fd, buffer, ...rest);
    const done = rest.findLast((arg) => typeof arg === "function");
    if (done) process.nextTick(done, null, size(buffer), buffer);
  };
  try {
    return await fn();
  } finally {
    process.stdout.write = held.stdout;
    process.stderr.write = held.stderr;
    fs.writeSync = held.writeSync;
    fs.write = held.write;
  }
}

// Every class name carried by a piece of HTML.
export function classesInHtml(html) {
  const out = [];
  for (const match of String(html ?? "").matchAll(/class="([^"]*)"/g)) out.push(...match[1].replace(/&quot;/g, '"').split(/\s+/));
  return out;
}
