# Judging a Family: how few Frames would hold all of this?

A `family-consolidation` Finding asks of a whole **Family** what a Duplicate asks of two components. The brief gives what the script counted: which members are a **Frame** others are built on, which are built on one, which draw a Frame of their own and in which look-alike groups, where the Frames differ, which inner pieces recur, what nothing uses.

"Distinct Frames drawn" is the ceiling: the code draws that many today, so the Family needs no more. The floor is your reading, not a count.

Read every Frame, two or three members of each look-alike group (the most used, the largest, the oddest), a few of the members built on a Frame, and the list of the rest. A Family of 15 members or fewer is read whole. Then answer, in this order:

- **Frames.** Which of the Frames drawn today are truly different things for the person using the interface (a centred dialog and a side sheet), and which are one Frame with a different size, padding or radius? Count behaviour too: closing, focus, scrolling. Two Frames that look alike and behave differently are two Frames, or one with an explicit prop: say which, and why.
- **Variants.** Each property with a few values becomes a named variant (`size`: sm, md, lg) only if the values are meant to differ. Values that are near and not meant (`max-w-2xl` and `max-w-[640px]`) are brought to one: say which one, from the use counts.
- **Pieces.** Is each recurring piece one recognisable part (a header with a title and a close button)? A piece that recurs by coincidence of utility classes is left alone.
- **Content.** Does a member built on a Frame hold logic (a form, a request, state) or only text and buttons? Logic stays a component, built on the Frame. Text and buttons become the call site's own content.
- **Prune.** Is a member used nowhere reached in a way the scan cannot see?

Recommend `rebuild`, `rebuild-partly` or `keep`, with **Effort** and confidence. Put in `judgement` one sentence the owner can repeat: "11 components become 1 Frame with a size variant (3 values), 2 pieces, 1 feature component; 8 become content at their call site; 1 is removed."

The Finding also holds, for its members, what the other audits found (its Duplicates, its unused member, story and state gaps): your answer covers them. You do not write the **Target** file here; it is written once the owner has settled the Family.

## Never

- Give a number of Frames the Family "needs" from the script's count alone.
- Fold two Frames into one because their classes match while their behaviour differs, without an explicit prop for the difference.
- Turn every difference into a variant. A variant is a difference someone meant; the rest is brought to one value.
- Drop logic with a member that "becomes content": say where it goes.
