# DR conventions

The long form of the rules the four skills carry. A skill does not need to read this file to run; it is the reference when a rule needs its reason.

## The rules that never bend

1. **Only `/dr-rework` changes project code or stories.** Everything else reads the project and writes inside `.dr/` only. After any other command, `git status` shows nothing new outside `.dr/`.
2. **No source wins in silence.** When the app and Storybook disagree, or a token and the values really used, the suite describes what each side shows and the owner settles it: one by one on the decision board, or once for a whole kind with a **Policy**. It never writes "Storybook is wrong" or "the app is wrong". See [docs/adr/0001](./docs/adr/0001-no-default-source-of-truth.md) and [0002](./docs/adr/0002-policies-and-the-board.md).
3. **Scripts count, agents read.** Numbers come from the scripts. Never recount by hand or with grep and never correct a script's number: if a number looks wrong, say so and name the script. A script that exits non-zero has failed: show its message and stop that step; do not do its job by hand.
4. **Read-only means read-only.** A file matched by `readOnly` is read and reported, never edited, never put in a **Lot**.
5. **Nothing of one project goes into the suite.** Paths, **Zones**, team rules and names belong in `.dr/settings.json`.
6. **Say what was checked and what was not.** A count from a syntax scan is exact for what the scan sees and silent about the rest (see "Known limits" in [FORMATS.md](./FORMATS.md)).

## What stays out of the conversation

The main conversation is the scarcest thing the suite uses. Three habits protect it:

- **A script prints what is needed to act, on one line.** Long lists are cut and say how many were left out; the whole of it is in the file the script wrote. Do not open those files to "see more" unless the owner asks a question only they can answer.
- **The owner's answers go from the board to a file to a script.** They are not read back.
- **Whatever needs files to be read is done by a sub-agent that is given a path**: the brief of a judging group, the brief of a **Target**, the packet of a Lot. The agent writes its result to a file and replies in a line or a few. Findings, answers and source files are not pasted into prompts.

## Sub-agents and their cost

A sub-agent is used where files must be read to judge or to change them: a judging group (on request), a Target (one per **Family** to rebuild), a Lot (one each). Before sending more than 5 at once, tell the owner how many and what each covers, and wait for a yes. The number comes from a script (`judge.mjs plan`, `judge.mjs targets`), never from an estimate.

**Effort** scale, for a judging agent: XS = one file, a few lines. S = a few files, no behaviour change. M = one component and its call sites. L = several components or a change to how screens are built.

## Talking to the owner

Write for a person who designs and builds interfaces. A fact names the thing on screen and what the number means for it ("Button is on 31 screens and three components draw it again"), not the kind of **Finding** and a count ("14 story-value-missing"). Kinds and ids are for the files and the commands. Use the vocabulary of [GLOSSARY.md](./GLOSSARY.md). Talk in the owner's language; the board and the files are in English.

End each command with what was written and where, the few facts that matter, what was not checked, and the one next step.
