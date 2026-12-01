# dr-core

Not a skill: the shared folder the four `dr` skills rely on.

| File | What it holds |
|---|---|
| [CONVENTIONS.md](./CONVENTIONS.md) | The rules of the suite, with their reasons |
| [FORMATS.md](./FORMATS.md) | The layout of `.dr/`, the settings, the graph, findings, the decision ledger, lots |
| [GLOSSARY.md](./GLOSSARY.md) | The vocabulary of the suite |
| [defaults.json](./defaults.json) | Default family words, expected states, thresholds and suggested Policies, overridable per project |
| [docs/adr/](./docs/adr/) | Decisions about the suite itself |
| `scripts/` | The Node scripts (no dependency of their own; they use the audited project's packages) |

## Scripts

| Script | Used by | Does |
|---|---|---|
| `status.mjs` | /dr | Where the project stands and the one next step; reads only |
| `detect.mjs` | /dr setup | Proposes settings from the project; writes nothing |
| `audit.mjs` | /dr-audit | The whole count in one call: scan, six audits, fold, Policies; one line out |
| `scan.mjs` | audit | Writes the graph and the raw facts of a run |
| `tokens-report.mjs` | audit | Token and raw-value findings, scale suggestions |
| `components-report.mjs` | audit | Families, duplicate candidates by Frame, unused components |
| `stories-report.mjs` | audit | Missing, orphan and outdated stories, value gaps, story titles against the chosen tree |
| `states-report.mjs` | audit | State evidence per component, gaps within a family |
| `patterns-report.mjs` | audit | Clusters of look-alike elements |
| `consolidate-report.mjs` | audit | Per large family: frames, members built on them, look-alike groups, axes, recurring pieces |
| `fold.mjs` | audit | Marks what a family's consolidation already holds, so it is asked once |
| `render.mjs`, `render-lib.mjs` | /dr-audit, lot | Draws components on their own with the project's React and Tailwind |
| `judge.mjs` | /dr-audit judge, /dr-decide plan | Briefs for sub-agents, merge of their answers, Target briefs and checks |
| `board.mjs` | /dr-decide | The decision board; serves it and saves the owner's answers |
| `decisions.mjs` | /dr-decide | The decision ledger: import, Policies, set, defer, reopen |
| `plan.mjs` | /dr-decide plan | Cuts settled decisions into lots and writes each lot's packet |
| `lot.mjs` | /dr-rework | Opens and closes a lot: drawings and type errors before and after, the review page |
| `map.mjs` | /dr-audit map | The interactive map, on request |
| `lib.mjs` | all | Shared helpers |

All run from the project root: `node ~/.claude/skills/dr-core/scripts/<name>.mjs`.
