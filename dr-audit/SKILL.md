---
name: dr-audit
description: Audits a project's interface with scripts only — scans components, stories, tokens and screens, runs the six audits (duplicates, families, stories, states, patterns, tokens), draws every component on its own, and says what was found in a few lines. Read-only. Use when the owner types /dr-audit, or after /dr on a project that has no run yet or whose code changed.
argument-hint: "[judge | map | --keep-run]"
---

# dr-audit

Read-only: it writes inside `.dr/` and nowhere else. `DR` is `~/.claude/skills/dr-core/scripts`; run from the project root. If `.dr/settings.json` is missing, stop and say to run `/dr`.

The rules of the suite apply (they are in `~/.claude/skills/dr/SKILL.md`): scripts count and their numbers are quoted as they are; nothing done by hand when a script fails; no side declared right; say what was not checked.

## Steps

1. **Count.** One call: the scan, the six audits, the folding, the owner's Policies.

   ```bash
   node DR/audit.mjs
   ```

   It prints one line of JSON. `failed` names an audit that did not run: say so with its message and go on with the rest.

   **If it stops with `dr-scan: stopped`** (exit 1): more than 5% of the imports of the project's own code lead to no file, so the components behind them would come out as unused. The message lists a sample. Find where the alias is set (a bundler config), show the owner the `aliases` entry to add to `.dr/settings.json` (the shape of tsconfig `paths`, from the project root), add it once they agree, and run again. Do not pass `--allow-unresolved` to get past it: that flag is for files that are really missing (generated code that was not built).

2. **Draw.** Every component on its own, with the project's own React and Tailwind. No browser, no Storybook, nothing installed.

   ```bash
   node DR/render.mjs
   ```

   It says how many were drawn, how many only roughly (from the classes of their **Frame**) and why the others were not. If it cannot start (the project's packages are not installed), say so: the board still works, without drawings.

3. **Hand over, then stop.** In a short message, from the two outputs:
   - the size of the project, and how many components appear in a story;
   - the keyboard-focus gaps first, when there are any: an interactive component with no visible focus is an accessibility gap whatever its **Reach**;
   - the **Families** worth consolidating, as the script words them ("Modal: 10 components, 2 distinct Frames drawn among them"), and the **Duplicate** candidates, by name;
   - the scales, in words that say what the number means ("6 text sizes in use; 4 of them carry almost every use");
   - what waits: how many cards for the board, how many rules, how many Findings are held by a Family's card;
   - every entry of `notes`, and what could not be drawn;
   - the next step: `/dr-decide`.

   Do not read the findings files or the reports to add detail: the board shows it. Do not start `/dr-decide` unasked.

## `judge`: recommendations before the board (on request)

The owner decides by eye; an agent's reading helps only where the eye cannot tell (do two look-alikes behave the same? is a rare value deliberate?). Offer it; do not do it unasked.

```bash
node DR/judge.mjs plan
```

One line per group: everything on the board about one thing (a Family across every audit, the scales and colours, the Patterns). **Above 5 groups, say the number and wait for a yes**; offer the first five. Then:

```bash
node DR/judge.mjs brief <numbers, or --top 5>
```

Send one sub-agent per brief, together, each with this and nothing more: "Read `<path of the brief>` and do what it says." The brief names the question file to read, the files of the project, and where to write the answers. Do not paste findings into the prompt and do not read the answers yourself. When they are back:

```bash
node DR/judge.mjs merge
```

Say how many were merged and how many were dropped, with the reason the script gives.

## `map`

`node DR/map.mjs` writes `map.html` in the run: every component, who renders it, its stories, its tokens. A reading tool for a question the board does not answer ("who uses this?"). Give its path.

## `--keep-run`

`node DR/audit.mjs --keep-run` runs the audits again on the latest run without scanning: after a settings change that does not touch what the scan reads (a threshold, a family word, the story tree).

## Limits to state

- The scan reads syntax. It does not see: props that come from an imported type; anything built at run time (`bg-${tone}`, spread props); classes kept in another file than the component that uses them; a component reached only through a value (a map of components, a lazy import by string), which shows 0 screens; compound components (`Menu.Item`).
- A **Duplicate** candidate is a score on names, prop names and the classes of the outer element. Two components can look alike in code and play different roles, and the reverse.
- A component is drawn alone, with the props the app passes most. One that needs a router, a provider, fetched data or a portal is not drawn; when its Frame is known it is drawn roughly from its classes and marked as such.
