---
name: dr-scan
description: Reads the whole project once with a script — every component, its props and variants, every call site, every story and its args, every token, every class and hard-coded value, every screen and what it reaches — and writes the graph and raw facts that all other dr-* skills work from. No sub-agents. Use when the owner types /dr-scan, before any other audit step, or after the code changed.
---

# dr-scan

Read `~/.claude/skills/dr-core/CONVENTIONS.md` first, then follow it. This skill starts a new **Run**. It uses no sub-agent and makes no judgement.

## Steps

1. From the project root:

   ```bash
   node ~/.claude/skills/dr-core/scripts/scan.mjs
   ```

   It writes `.dr/runs/<id>/run.json`, `graph.json` and `facts/*.json` and prints the run id and the counts. Lines on stderr starting with `dr-scan: skipped` name files it could not parse: list them.

   **If it stops on unresolved imports** (`dr-scan: stopped`, exit 1): more than 5% of the imports of the project's own code lead to no file, so the components behind them would come out as unused. The message lists a sample. Find where the alias is set (a bundler config, a `paths` the scan could not read), show the owner the `aliases` entry to add to `.dr/settings.json` (the shape of tsconfig `paths`, from the project root), add it once they agree and scan again. Do not pass `--allow-unresolved` to get past it: that flag is for a project where the missing files are really missing (generated code that was not built). A few unresolved imports below the limit are only listed (`dr-scan: unresolved`): say how many.

2. **Sanity-check the counts** against the project, without recounting everything:
   - story files: compare with the number of files matching the Storybook globs;
   - screens: compare with the number of route files;
   - tokens: compare with a count of `--name:` lines in the token files.
   A gap larger than about 5% means a setting is off (a missing source folder, an excluded folder that holds stories). Say which, propose the settings change, and rescan after the owner agrees. Never patch the numbers.

3. **Report**: the counts in one table, the skipped files, the limits below, and the next step (`/dr-tokens`, `/dr-components`, `/dr-stories`, or `/dr full`).

## What the scan sees, and what it does not

Sees: exported components that render JSX (in `.tsx`, `.jsx` and `.js` files), their props (when typed in the same file, `React.FC<Props>` included), each prop's default value and `cva`/`tv` variants with their `defaultVariants`; every JSX call site with its literal prop values; stories, their `component`, args and tags; CSS custom properties and where they are used (utility classes, `var()`); every class string written in a `className` or reached from it through a name declared in the same file (a constant, a map such as `TONES[tone]`, a `cva` recipe); hard-coded colours; inline styles; screens and the files they import. Imports are resolved through `tsconfig.json` or `jsconfig.json` (`paths` and `baseUrl`, also when they come from an extended config) and the `aliases` of the settings.

Does not see, and reports should say so where it matters:
- props that come from an imported type (listed as `extends`);
- anything built at run time: `bg-${tone}`, spread props, computed class names;
- classes kept in another file than the component that uses them (a shared map of styles that is imported);
- a component only reached through a value (a map of components, a lazy import by string): it shows 0 screens;
- compound components (`Menu.Item`, `Object.assign(Root, { List })`): their parts are counted on the root or not at all;
- tokens defined in a JavaScript Tailwind config;
- rendered pixels. That is `dr-render`.
