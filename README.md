# dr-skills

A personal suite of Claude Code skills for a one-time clean-up of a project's interface: the app's components and its Storybook. It finds what is duplicated, missing, outdated or inconsistent, shows it to the owner on a page where components are drawn side by side, records what the owner settles, and reworks the code lot by lot until the components are unified and Storybook is in order.

It is built to be carried from one project to the next. Nothing of a project lives here: each project keeps its own settings, runs, decisions and plan in a local `.dr/` folder, outside Git.

## Principles

- **The owner settles, by eye.** A question about how two things look is answered on the decision board, looking at them, not from a sentence in a conversation.
- **No source wins in silence.** When the app and Storybook disagree, the suite shows both sides. The owner settles each case, or sets a rule once for a kind of finding ([why](./dr-core/docs/adr/0002-policies-and-the-board.md)).
- **One question per thing.** A family of components is one card: its duplicates, its unused member and the story gaps of its members are settled with it.
- **Scripts count; the conversation stays small.** Numbers come from scripts that print one line. Findings, answers and source files are read by scripts and sub-agents, not pasted into the conversation.
- **Audit and rework are separate.** Three commands only read. One, `/dr-rework`, changes code, one lot at a time, between a picture before and a picture after.
- **Every step says what it could not see.**

## The four commands

| Command | What it does | Changes code |
|---|---|---|
| [`/dr`](./dr/) | Where the project stands and the one next step; sets the project up the first time | No |
| [`/dr-audit`](./dr-audit/) | Scans, runs the six audits, draws every component on its own | No |
| [`/dr-decide`](./dr-decide/) | Opens the decision board, records the answers and the rules, cuts the plan into lots | No |
| [`/dr-rework`](./dr-rework/) | Applies one lot from its packet, then shows before beside after | **Yes** |

[`dr-core`](./dr-core/) is not a skill: it holds the scripts, the formats, the conventions and the glossary.

## The usual order

```
/dr                  once: detects the stack, asks what only you know, writes the settings
/dr-audit            scan, count and draw: a few seconds, no question
/dr-decide           the board: set the rules, look at the cards, save; as many rounds as you like
/dr-decide plan      a target for each family to rebuild, then the lots, in order
/dr-rework next      one lot: done from its packet, then a review page, before beside after
/dr                  any time: where things stand
```

`/dr-decide Button` opens the board for one family, component, zone or folder.

## What the audits look for

| Audit | Finds |
|---|---|
| components | Families; components that draw the same frame twice, also under unlike names; unused components |
| consolidate | For a large family: how few frames would hold it, their variants and pieces, what is only content |
| patterns | Pieces of interface that recur with the same look and are not a component |
| tokens | Hard-coded colours, unused tokens, and a scale suggestion for text sizes, spacing, radii and shadows |
| stories | Components with no story, stories that show what no screen uses, values no story shows, titles outside the chosen tree |
| states | Components that lack a state their siblings have; keyboard focus first |

## What a project gets

```
.dr/
├── settings.json        zones, read-only folders, working rules, the story tree, your rules
├── decisions.json       every decision, kept across runs
├── plan/                the lots, a packet each, the targets, a review page per lot done
└── runs/<date>/
    ├── graph.json       components, screens, stories, tokens and their links
    ├── findings/        what each audit found
    ├── render/          every component drawn on its own
    └── board/board.html the decision board
```

Formats are described in [dr-core/FORMATS.md](./dr-core/FORMATS.md).

## Install

```bash
git clone <this repository> ~/Documents/dr-skills
~/Documents/dr-skills/install.sh
```

The script links every folder into `~/.claude/skills` and removes what an earlier version installed and this one no longer has. Use `./install.sh --copy` if your Claude Code does not load linked skills (run it again after each update), and `./install.sh --remove` to uninstall.

Requirements: Node 20 or later, and a project with its packages installed. The scan uses the project's own `typescript`; the drawings use its own `react`, `react-dom` and Tailwind. The suite adds no dependency anywhere.

## Supported projects

React (JSX or TSX), Tailwind classes (version 4; version 3 through the project's command line, untested), CSS custom properties as tokens, Storybook with CSF stories, and the Next.js app router or a list of globs for screens.

## Status

Reworked on 2026-12-01 after a review of the first version. Every script was run end to end on made-up projects (16 to 320 components), and the board and the review page were opened in a browser. None of it has been run on a real project yet. Expect adjustments after the first real pass: the thresholds for duplicates, and how many components can be drawn on their own, are the two things a real project will tell.
