# DR formats

The contract between the scripts and the skills. Words in **bold** are defined in [GLOSSARY.md](./GLOSSARY.md). Every script runs from the project root, uses only Node built-ins plus the project's own packages (`typescript` for the scan; `react`, `react-dom` and Tailwind for the drawings), and imports shared helpers from `scripts/lib.mjs`.

## Layout of `.dr/` in a project

```
.dr/
├── settings.json            Project settings (written by /dr, edited by the owner; Policies are set from the board)
├── decisions.json           Decision ledger (lasts across runs)
├── plan/
│   ├── lots.json            Lots (plan.mjs; lot.mjs marks them in progress and done)
│   ├── plan.md              The order, one line per Lot
│   ├── packets/<lot>.md     Everything the rework of one Lot needs
│   ├── targets/<Family>.json   The Target of each Family settled as "rebuild"
│   └── <lot>/               before.json, after.json, review.html (before beside after)
└── runs/<run id>/           One Run, id = YYYY-MM-DD-HHmmss
    ├── run.json             { id, scannerVersion, startedAt, commit, branch, dirty, dirtyFiles[], dirtyHashes{}, counts }
    ├── graph.json           { run, counts, nodes[], edges[] }
    ├── facts/               Raw facts from the scan (never edited by hand)
    │   ├── classes.json     { byFile: { file: { classToken: count } }, arbitrary: [{ file, line, token }] }
    │   ├── raw-values.json  { code: [{ file, line, value, kind: "hex"|"color-fn", context: "class"|"string" }], css: [...], inlineStyles: [{ file, line, props }] }
    │   ├── tokens.json      { tokens: [{ name, category, theme, declarations: [{ file, line, scope, value }], uses: { utility, var, css, total }, files[] }], undeclared: [{ name, uses, files[] }] }
    │   ├── elements.json    { elements: [{ file, line, tag, classes[], dynamic, owner }] }   elements with 3+ static classes; owner = the component they sit in, or null
    │   └── files.json       { files: [{ file, zone, screens }], imports: { file: [file] }, unresolved: [{ file, spec }] }
    ├── findings/<audit>.json   { generatedBy, generatedAt, summary, findings[] }
    ├── work/                families.json, consolidate.json, briefs/ and answers/ of judging agents, answers.json saved by the board
    ├── render/renders.json  { run, css, renders: [{ id, name, label, props, ok, html | why, approx? }] }
    ├── board/board.html     The decision board (board-<focus>.html for one part)
    ├── reports/<audit>.md   The detail behind each audit, in words
    └── map.html             The map, when asked for (map.mjs)
```

`.dr/` is excluded from Git through `.git/info/exclude`, so no tracked file changes.

## settings.json

```json
{
  "version": 1,
  "project": { "name": "…" },
  "stack": { "framework": "next", "styling": "tailwind-v4", "storybook": { "configDir": ".storybook", "storyGlobs": ["…"] } },
  "sourceDirs": ["app", "components"],
  "exclude": ["**/generated/**"],
  "tokenFiles": ["app/globals.css"],
  "screens": { "kind": "next-app", "dir": "app" },
  "zones": [{ "name": "product", "include": ["app/**"] }],
  "readOnly": ["slices/**"],
  "reportLanguage": "en",
  "workingRules": "Free text: branch rules, lot size limits, checks to run before a commit.",
  "storyTree": { "template": "Components/{family}/{name}" },
  "aliases": { "@/*": ["src/*"] },
  "policies": { "story-missing": "write-story", "token-unused": { "choice": "remove", "minConfidence": 0.9 } },
  "familyWords": ["…"], "expectedStates": {}, "stateKinds": {}, "thresholds": {}
}
```

- `screens.kind` is `next-app` (with `dir`), `globs` (with `include`) or `none`. The first **Zone** whose `include` matches a file wins; a file matching none is `unzoned`.
- `storyTree.template` says where each story sits in Storybook. `{zone}`, `{family}`, `{name}` (the component) and `{folder}` are filled in; an empty part is left out. Without it, story titles are not looked at.
- `aliases` has the shape of tsconfig `paths`, with targets from the project root. The scan reads `paths` and `baseUrl` from `tsconfig.json` or `jsconfig.json` itself (also through `extends`); `aliases` is for one set in a bundler config only. The scan stops when more than 5% of the imports of the project's own code lead to no file.
- `policies` holds the owner's **Policies**: for a kind of Finding, the option that settles every Finding of the kind (`"kind": "optionKey"`, or with `minConfidence`, below which a Finding is asked one by one). `"ask"` means "show me each one as a card". They are written by `decisions.mjs policy set` or `decisions.mjs import`, from the owner's choice on the board.
- `familyWords`, `expectedStates`, `stateKinds`, `thresholds` are optional and override `dr-core/defaults.json` key by key.

## run.json

`dirtyFiles` lists the files that were uncommitted when the scan ran (untracked ones included), and `dirtyHashes` a short hash of each, so that `status.mjs` can tell whether the interface code changed since the run even when nothing was committed. `counts` also holds `ownImports` and `unresolvedImports`.

## graph.json

Node: `{ id, kind, name, file, line?, zone, readOnly, data }`.

| kind | id | data |
|---|---|---|
| `component` | `c:<file>#<Name>` | `exportName`, `loc`, `props[{ name, optional, type, values[]\|null, default? }]` (`default`: the value a call site gets when it leaves the prop out, when the component's own code says it), `extends[]`, `variants{ cvaName: { variant: [values] } }`, `uses{ callSites, files[], storyCallSites, spreads, props{ prop: { count, dynamic, values{ value: count } } } }`, `screens` (number of routes that render it, directly or through other components), `fileScreens`, `screenSample[]`, `stories[]` (story node ids naming it in `component:`), `shownIn[]?` (story node ids rendering it) |
| `screen` | `s:<file>` | `route`, `screenKind` (`page`, `layout`, …), `files` |
| `story` | `y:<file>` | `title`, `componentName`, `component` (component id or null), `metaArgs`, `tags[]`, `stories[{ name, line, args, tags[], hasPlay, hasRender }]` |
| `token` | `t:<--name>` | `category`, `theme` (declared in `@theme`), `value`, `scopes[]`, `uses`, `files[]` |
| `module` | `m:<file>` | a non-component file that renders components |

Edge: `{ from, to, kind, count? }`, where kind is `renders` (from a component, screen, story or module to a component) or `documents` (story to the component it names).

Known limits of the scan, to repeat where they matter:
- Syntax only. Props that come from an imported type are listed under `extends`, not expanded.
- `screens` is counted per component, by following who renders it up to a screen. A component only reached through a value (a map of components, a lazy import) shows 0 screens.
- A prop passed through a spread or built at run time is counted (`spreads`, `dynamic`), not resolved.
- A class string built at run time (`bg-${tone}`) is not seen. Classes reached from a `className` through a name declared in the same file (a constant, a map, a `cva` recipe) are seen; classes kept in another file are not.
- Compound components (`Menu.Item`, `Object.assign(Root, { List })`) are counted on their root or not at all.

## Finding

Made with `finding()` from `lib.mjs`.

```json
{
  "id": "duplicate-candidate-1a2b3c4d",
  "kind": "duplicate-candidate",
  "class": "divergence",
  "title": "Badge and StatusBadge look like the same component",
  "subject": ["c:components/ui/badge.tsx#Badge", "c:components/common/badge/status-badge.tsx#StatusBadge"],
  "zone": "product",
  "reach": { "screens": 12, "uses": 40 },
  "effort": null,
  "confidence": 0.7,
  "evidence": [{ "file": "…", "line": 3, "note": "…" }],
  "options": [{ "key": "merge", "label": "…" }, { "key": "keep", "label": "Keep both" }],
  "recommendation": null,
  "judgement": null,
  "source": "script",
  "supersededBy": null,
  "data": {}
}
```

- **`id`** is stable across **Runs** (kind + subject), so the **Decision ledger** can refer to it. A Finding about a group whose members come and go is anchored on what the group is, so removing or adding a member does not change its id: a `duplicate-candidate` on its base component (`data.base`), a `pattern` on its tag and most common form, a `state-inconsistent` on its **Family** and state. The `subject` still lists the members.
- **`class`** says what the Finding asks of the owner. `divergence`: only the owner's eye can settle it; it is a card on the board. `policy`: the same question asked once per component; a **Policy** settles the kind. `info`: no option, nothing to choose. Two rule kinds have Findings that are always a `divergence`: a `state-missing` about visible keyboard focus on something a person operates, and a `raw-color` no token holds exactly.
- **`supersededBy`** (set by `fold.mjs`) names a `family-consolidation` that already holds this question: the **Duplicates** inside the Family, its unused member, the story and state gaps of members to be rebuilt, a **Pattern** inside the Family's own files. Such a Finding is `folded`: not asked while the consolidation is open or settled with a change, open again when it is settled as `keep`.
- Scripts fill what can be counted. A judging agent may set `effort`, `confidence`, `recommendation`, `judgement` and `source: "agent"`, and nothing else; `judge.mjs merge` writes them.
- Every Finding that offers a choice has at least two `options`, one of which is `keep`.

Where a Finding stands (`statusOfFinding` in `lib.mjs`): `info`, `open`, `folded`, or what the ledger says: `deferred`, `settled`, `applied`.

### Finding kinds

| Audit | Kinds | Class |
|---|---|---|
| tokens | `scale-text-size`, `scale-spacing`, `scale-radius`, `scale-shadow`, `recurring-value`, `font-alias` | divergence |
| tokens | `raw-color` | divergence; policy when a token holds the colour exactly |
| tokens | `token-unused`, `token-undeclared`, `breakpoint-oneoff`, `inline-style` | policy |
| components | `duplicate-candidate`, `same-name` | divergence |
| components | `component-unused` | policy |
| consolidate | `family-consolidation` (subject `family:<name>`, one per Family of 4 members or more) | divergence |
| patterns | `pattern` | divergence |
| stories | `story-value-unused` (a story shows a value no screen passes) | divergence |
| stories | `story-missing`, `story-orphan`, `story-outdated-arg`, `story-value-missing`, `prop-value-unshown`, `story-title` | policy |
| states | `state-missing`, `state-inconsistent` | policy; divergence for keyboard focus |

A `duplicate-candidate` holds `data.base`, `data.members[]` (with each one's `frame`), `data.pairs[]` (the 20 closest), `data.builtOnThem[]` (members that render one of them and are not compared), `data.family` (null across Families).

## decisions.json (Decision ledger)

```json
{
  "version": 1,
  "decisions": {
    "<finding id>": {
      "findingId": "…", "kind": "…", "title": "…", "subject": ["…"],
      "status": "settled",
      "choice": "merge",
      "note": "The owner's own words, if any",
      "by": "owner",
      "decidedAt": "2026-11-27", "run": "2026-11-27-160100",
      "lot": null, "appliedAt": null
    }
  }
}
```

`status` is `open`, `deferred`, `settled` or `applied`. A Finding with no entry is open. `by` is `owner`, or `policy:<kind>` when a Policy of the owner settled it. An entry put back to `open` by `reopen` is pulled out of its Policy and asked one by one. A `deferred` entry has no `choice`; its `note` says who or what is awaited.

## What the board saves (`work/answers.json`)

```json
{ "run": "…", "focus": null, "savedAt": "…",
  "policies": { "story-missing": "write-story", "state-missing": "ask" },
  "answers": [{ "findingId": "…", "choice": "merge", "note": "base: Badge. Keep the pink tone" }] }
```

`decisions.mjs import` records it: the answers first (nothing is written if one is not valid), then the Policies, then everything the Policies now settle. A `choice` of `defer` needs a note.

## plan/lots.json

```json
{
  "version": 2, "generatedAt": "…", "run": "…",
  "lots": [{
    "id": "lot-03", "title": "The Badge family", "kind": "family", "family": "Badge", "stage": null,
    "decisions": ["<finding id>"], "serves": [], "members": null,
    "files": ["…"], "readOnlyBlocked": [],
    "effort": "M", "dependsOn": [], "order": 2,
    "check": "How to verify this Lot on its own",
    "packet": ".dr/plan/packets/lot-03.md",
    "status": "planned",
    "baseline": { "head": "…", "typeErrors": 0, "drawn": 4 },
    "result": { "typeErrors": { "before": 0, "after": 0 }, "drawings": { "unchanged": 3, "changed": 2, "gone": 1, "new": 1 }, "changedOutsideTheLot": [], "review": ".dr/plan/lot-03/review.html" }
  }]
}
```

- `kind` is `tokens`, `family`, `single` (one Finding of its own), `components` or `storybook`. `status` is `planned`, `in-progress` or `done`.
- `decisions` are marked applied when the Lot is closed. A stage of a rebuild cut in several Lots lists the rebuild under `serves` instead, and only its last stage holds it in `decisions`.
- `dependsOn` is set between the stages of one rebuild only. Otherwise `order` is enough: Lots are done one at a time.
- A Lot never contains a file matched by `readOnly`; such a file goes to `readOnlyBlocked`.
- The plan is frozen: `plan.mjs` leaves existing Lots as they are and cuts new Decisions into new Lots.

## plan/targets/<Family>.json

What a rebuilt **Family** becomes. Written by an agent from `dr-decide/target.md`, checked by `judge.mjs targets --check` (every member placed once, a valid `becomes`, read-only members kept as they are), and copied into the packets of the Family's Lots.
