# dr-scan

Reads the whole project once with a script and writes the graph and raw facts every other skill works from: components, props, variants, call sites, stories, tokens, classes, hard-coded values, screens.

| | |
|---|---|
| **Reads** | Every source file in the settings' folders |
| **Writes** | `.dr/runs/<id>/run.json`, `graph.json`, `facts/*.json` |
| **Run** | `/dr-scan` |
| **Sub-agents** | None |
| **Changes project code** | No |

**Limits.** Syntax only: props from imported types, run-time class names and spread props are counted, not resolved. The scan stops when more than 5% of the imports of the project's own code lead to no file, because every count after it would be wrong.

Instructions for Claude: [SKILL.md](./SKILL.md). Shared rules and formats: [dr-core](../dr-core/).
