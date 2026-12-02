---
name: dr-decide
description: Puts the decision board in front of the owner — one HTML page where look-alike components are drawn side by side, colours shown beside their nearest token and scales as specimens — records the answers in the decision ledger, applies the owner's rules, and cuts the settled decisions into lots. The owner settles; the skill never decides. Use when the owner types /dr-decide, or wants to settle, arbitrate or plan what the audit found.
argument-hint: "[family, component, zone or path | plan | deferred]"
---

# dr-decide

Writes inside `.dr/` only. `DR` is `~/.claude/skills/dr-core/scripts`; run from the project root. Needs a run (`/dr-audit`).

The owner decides by looking, not by reading sentences: questions about how things look are answered on the board, never asked in the conversation. The rules of the suite apply (`~/.claude/skills/dr/SKILL.md`), and three more here:

- **Never settle for the owner.** Silence is not `keep`. A card left on "Not now" stays open. "Decide for me" is answered with what the board recommends and the question "shall I record these?", and recorded only on a yes.
- **No source wins in silence.** A rule on the board is the owner's own **Policy** for a kind; it is recorded as such and one Finding can always be pulled out of it.
- **The answers do not pass through you.** The page saves them to a file and a script records them. Do not read the answers file, the findings or the ledger to "check".

## The board (no argument, or a Family, component, Zone or path)

1. **Make sure the components are drawn.** If `node DR/status.mjs` says `rendered: false`, run `node DR/render.mjs` first.

2. **Open the board.** Start this in the background; it serves the page on this machine and waits:

   ```bash
   node DR/board.mjs --serve [--focus "<the word>"]
   ```

   Its first line holds `url`, the number of cards and of rules. Give the owner the url and say in three lines what they will find: the **Rules** at the top (one line per kind a rule can settle, with its count; nothing is set until they choose; "Fill the rules with the suggestions" is theirs to press), then the cards, most reused first; a **Family**'s card holds everything about its members; "Not now" leaves a card open; **Save** when they want to stop, whether or not everything is answered.

   When the page cannot be reached from the owner's browser (a remote or cloud session), run it without `--serve`, give the path of `board.html` to open as a file, and ask for the path of the `dr-answers.json` it downloads.

   With `--focus`, if nothing matches (`matched: false`), give the Families and Zones the script lists and ask which was meant; do not guess.

3. **Record.** When the script exits (the owner pressed Save) or the owner gives a downloaded file:

   ```bash
   node DR/decisions.mjs import <the answers file>
   ```

   Nothing is recorded if one entry is not valid: show the message. Otherwise say, in the owner's words: how many they settled themselves, how many their rules settled and of which kinds, how many cards are left, and whether some Findings came back as cards because their rule was not sure enough for them.

   An answer given in the conversation instead ("merge the two badges, keep the pink tone") is recorded as it was said: `node DR/decisions.mjs set <finding id> <option key> --note "<their words>"` (ids: `decisions.mjs open --list --focus <word>`). An answer that fits no option is not forced into one: ask once.

4. **Go round again or stop.** If cards are left, offer another round now or later; a person answers well for a while, not for an hour. Say that planning does not need every card answered. Then offer the plan.

## `plan`: from settled Decisions to Lots

1. **A Target for each Family to rebuild.**

   ```bash
   node DR/judge.mjs targets
   ```

   For each brief it lists, send one sub-agent with this and nothing more: "Read `<path of the brief>` and do what it says." Above 5 briefs, say the number and wait for a yes. Each agent replies with one sentence the owner can repeat ("10 components become 1 Frame with a size variant…"): pass it on. Then:

   ```bash
   node DR/judge.mjs targets --check
   ```

   A Target with problems is sent back to an agent with the problems; it is never fixed by hand.

2. **Cut.**

   ```bash
   node DR/plan.mjs
   ```

   Tokens first, then one **Lot** per Family from its Frames down to its stories, then what belongs to no Family, the Storybook tree last. The plan is frozen: Lots that exist are left as they are and new Decisions become new Lots (`--replan` cuts again the Lots not started, for instance once a Target was written).

3. **Show the order** as the script prints it (one line per Lot), what was left out and why, and any Lot over the size limit. Then stop: the owner chooses when to run `/dr-rework next`. Never start the rework from here.

## `deferred`

`node DR/decisions.mjs open --deferred --list` lists what waits on someone or something. Go through them with the owner and record each answer with `decisions.mjs set`.

## Changing one's mind

`node DR/decisions.mjs reopen <finding id>` puts a Decision back to open, also one a rule settled: it then comes back as a card. `node DR/decisions.mjs policy set <kind> <option | ask | unset>` changes a rule outside the board.

## Limits to state

- Components on the board are drawn alone from the project's code. A parent on a real screen can change how they look. A drawing marked "rough" is made from the classes of the outer element only.
- A rule settles only the Findings that are sure enough for it; keyboard-focus gaps and colours no token holds are always shown one by one.
