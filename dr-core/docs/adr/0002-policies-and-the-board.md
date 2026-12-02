---
status: accepted
---

# The owner settles by eye, and once per kind where the question repeats

ADR 0001 says no source wins by default and the owner settles every Divergence. Run on a 16-component project, that meant 62 questions asked one by one in the conversation; on 320 components, more than 900. Most were the same question once per component ("this component has no story: write one?"), and one Family was asked about in seven different ways. An owner who is asked 900 questions answers none of them well.

We keep the intent of 0001 and change how it is carried out:

- **Every Finding has a class.** A *divergence* needs the owner's eye: two components that look alike, a colour near a token, a scale, a story that shows what no screen uses. A *policy* kind is one question repeated per component: no story, a state its siblings have, a token nothing uses.
- **A Policy is the owner's own Decision for a kind.** It is set by the owner, with the count in front of them, and never preselected. What it settles is recorded as settled by that Policy, and any one Finding can be pulled out and asked alone. A Policy covers only the Findings that are sure enough; the rest come back as questions. So no source wins in silence: the owner chose the direction, and can see and undo each case.
- **One question per thing.** A Family's consolidation holds what the other audits found about its members; those Findings are folded under it and come back only if the owner leaves the Family as it is.
- **Divergences are settled on a board, by looking.** A question about how two things look is hard to answer from a sentence. The board draws the components on their own, from the project's code; the answers go from the page to a file to the ledger.

We chose this over keeping one-by-one questions with better batching because batching does not change what is asked, and over fixed defaults ("the app wins") because that is what 0001 rules out.

## Consequences

- Two Findings of rule kinds are always shown one by one: no visible keyboard focus on something a person operates, and a colour no token holds exactly.
- The decision board depends on drawing components outside the app. What cannot be drawn alone (a component that needs a router, a provider, data or a portal) is drawn roughly from its classes, or not at all, and says so.
- The suite uses the project's own `react`, `react-dom` and Tailwind for the drawings. It still installs nothing.
