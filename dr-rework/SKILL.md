---
name: dr-rework
description: Applies the rework plan to the project, one lot at a time — the only DR command that changes code and stories. Each lot is done from its packet by a sub-agent, between a picture of the components before and the same picture after. Use only when the owner types /dr-rework, or explicitly asks to apply a lot.
argument-hint: "[next | <lot id> | all]"
disable-model-invocation: true
---

# dr-rework

The one command that edits project code and stories. `DR` is `~/.claude/skills/dr-core/scripts`; run from the project root. Needs a plan (`/dr-decide plan`).

A **Lot** is done by one sub-agent from its packet, so that the files it reads and edits stay out of this conversation. You open the Lot, hand it over, close it and report. You do not read the packet, the Target or the project's files yourself, and you do not do a Lot's edits yourself, unless the owner asks you to.

## Which Lot

- `next`, or no argument: `node DR/lot.mjs next`. One started and not closed comes first.
- A lot id: that Lot. `node DR/lot.mjs status` lists them all, one line each.
- `all`: Lot after Lot in order, **only when the owner typed it**. Stop at the first Lot that does not close cleanly (see "When to stop").

Never pick a later Lot because it looks easier, and never go on to the next Lot unasked.

## One Lot

1. **Open it.**

   ```bash
   node DR/lot.mjs start <lot id>
   ```

   It draws the Lot's components as they are, counts the type errors, and marks the Lot in progress. It refuses a Lot whose dependencies are not done, or when another Lot is open. If it warns that files were uncommitted before the Lot started, or that earlier Lots are not done (`outOfOrder`), tell the owner and ask whether to go on.

2. **Where the work goes.** Follow the project's working rules (`workingRules` in `.dr/settings.json`, and the project's own instruction files, which win over anything here). When they say nothing: work on a branch named `dr/rework` (create it from the current branch if it does not exist), one commit per Lot, never a push.

3. **Say what will change** before it changes, from the output of `start`: the Lot's title, how many files, how many Decisions.

4. **Hand it over.** One sub-agent, with this and nothing more:

   > Do one Lot of a rework. Read `~/.claude/skills/dr-rework/rules.md`, then `<path of the packet>`, and do what they say, in the project at `<project root>`. Do not commit. Reply with at most ten lines: what changed on screen, files created or removed, what you checked, what you could not do. If you cannot go on without an answer from the owner, change nothing more and reply `blocked:` with the question.

5. **Close it.**

   ```bash
   node DR/lot.mjs close <lot id>
   ```

   It counts the type errors again, scans the project again, draws the components again with the props they had before, and writes the review page (before beside after). It refuses to close when there are more type errors than before: send the errors it prints back to a sub-agent with the same packet, then close again. When it notes that every added error is of a kind the project already had, the cause may be the project's type set-up and not the Lot: put that to the owner. `--force` is passed only when the owner says so.

6. **Report**, in the owner's words: what changed on screen (from the agent's reply); the review page to open; how many drawings changed, are gone or are new; anything changed outside the Lot's files (the script names it: say it plainly, it may be a mistake); the type errors before and after. Then commit as the project's rules say, and name the next Lot. Stop there unless the owner asked for `all`.

## When to stop

Stop, and say why, when: the agent replied `blocked:` (put its question to the owner; their answer goes back to a sub-agent with the packet); `close` refused; the review shows a change outside the Lot; a Lot's packet says it has no Target. A Decision that turns out to rest on something untrue is not worked around: the owner may reopen it (`node DR/decisions.mjs reopen <id>`) and cut the plan again.

## When every Lot is done

Run the project's Storybook build if it has one, and say whether it passes. Then offer `/dr-audit`: a last scan shows what the project looks like now and what is left.
