---
name: dr
description: DR suite, a one-time clean-up of a project's interface (React components, Tailwind, Storybook). /dr says where the project stands and the one next step, and sets the project up the first time. Use when the owner types /dr, or asks to audit, unify or clean up the UI, the components, the design system or Storybook of a project.
argument-hint: "[status | setup]"
---

# dr

The suite has four commands. `/dr` says where things stand. `/dr-audit` counts and draws. `/dr-decide` puts the decision board in front of the owner, records the answers and cuts the plan. `/dr-rework` changes the code, one **Lot** at a time.

`DR` below is `~/.claude/skills/dr-core/scripts`. Run every script from the project root (the folder that holds `package.json`).

## The rules of the suite

1. **Only `/dr-rework` changes project code or stories.** Everything else writes inside `.dr/` only.
2. **No source wins in silence.** When the app and Storybook disagree, describe what each side shows and let the owner settle it: one by one on the board, or once for a whole kind with a **Policy**. Never write that one side is "wrong".
3. **Scripts count.** Quote their numbers as they are. Never recount by hand or with grep, and never do by hand what a script failed to do: show its message and stop that step.
4. **Read-only means read-only.** A file matched by `readOnly` in the settings is read, never edited, never put in a Lot.
5. **Nothing of one project goes into the suite.** Paths, **Zones** and rules live in `.dr/settings.json`.
6. **Say what was not checked.** A count from a syntax scan is exact for what the scan sees and silent about the rest.

Use the vocabulary of `~/.claude/skills/dr-core/GLOSSARY.md` (read it once if a word in bold is unclear). Talk to the owner in their language. Write for a person who designs interfaces: name the thing on screen and what the number means for it ("Button is on 31 screens and three components draw it again"), not a kind and a count.

## No argument, or `status`

```bash
node DR/status.mjs
```

It reads only, and works before the first set-up. Say, in eight lines at most: which run it is talking about and whether the code changed since; what waits (Findings for the board, rules not set, Lots ready or in progress); then `next` with its reason, and the entries of `then` as "or". Then stop. Do not start `next` unasked.

If `stage` is `no-settings`, go on with the set-up below.

## `setup` (the first time, or to change the settings)

1. **Detect.** `node DR/detect.mjs` prints `{ proposal, detected, notes }` and writes nothing. If `.dr/settings.json` exists, read it: keep what the owner set, propose changes only.
2. **Check the proposal against the project** before asking anything: open the Storybook main file and the largest token file to confirm `storyGlobs` and `tokenFiles`; look at the top-level folders for interface code `sourceDirs` misses. Do not ask the owner for a fact you can read.
3. **Show the stack in a short table** with every note. If it is not React with Tailwind, say plainly that the audits will find little.
4. **Ask what only the owner knows**, in one round, each with a recommended answer:
   - **Zones**: the parts of the project a Finding is filed under (product app, marketing, admin). Order matters: the first match wins.
   - **Read-only** folders (generated code, content-managed sections, vendored code) and **excluded** folders.
   - **Working rules**: how changes are made here (branch, size of a change, checks before a commit). Read the project's `CLAUDE.md`, `AGENTS.md` or contributing guide first and propose three lines.
   - **The Storybook tree**: where each story should sit, as a template in `storyTree.template`. Propose `Components/{family}/{name}`; the other usual one is `{zone}/{family}/{name}`. Leaving it out means titles are not looked at. (`{zone}`, `{family}`, `{name}`, `{folder}` are filled in.)
   - **Report language**, default English.
5. **Write `.dr/settings.json`** in the format of `~/.claude/skills/dr-core/FORMATS.md`. Do not write `policies`: the owner sets the rules on the decision board, with the counts in front of them.
6. **Exclude `.dr/` from Git** without touching a tracked file: if `detected.drExcluded` is false, append `.dr/` to `$(git rev-parse --git-dir)/info/exclude`. Never edit `.gitignore`.
7. **Say what the audit will not see on this stack**, then the next step: `/dr-audit`.

## Limits to state

- Supported stack: React (JSX or TSX), Tailwind classes, CSS custom properties as tokens, Storybook CSF stories, the Next.js app router or a list of globs for screens. Tokens in a JavaScript Tailwind config are not read.
- Everything rests on reading the code. Components are drawn on their own for the board; a parent on a real screen can change how they look.
