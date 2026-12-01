# Writing the Target of a Family

The owner settled a **Family** as "rebuild". The **Target** says what the Family becomes: its **Frames**, their variants, their pieces, and where each of today's members goes. The rework is done from it, member by member, so it must place every member and lose nothing.

The brief gives what the script counted: each member's role (a Frame others are built on, built on one, drawing its own Frame, used nowhere), the look-alike groups, where the Frames differ, the pieces that recur. The owner's note, when there is one, is part of the Decision: follow it.

## Read

Every Frame; every member that draws a Frame of its own; for the members built on a Frame, read them all when the Family has 15 members or fewer, otherwise two or three per kind of content plus the list. A member you place without reading goes in `unread`.

## Decide, in this order

- **Frames.** Which Frames drawn today are truly different things for the person using the interface, and which are one Frame with a different size, padding or radius? Count behaviour: closing, focus, scrolling. Two that look alike and behave differently are two Frames, or one with an explicit prop.
- **Variants.** A property with a few values becomes a named variant only if the values are meant to differ. Values that are near and not meant are brought to one: say which, from the use counts (`absorbs`).
- **Pieces.** A recurring inner part with a name and two or three props (a header with a title and a close button). One that recurs by coincidence of classes is left alone.
- **Content.** A member built on a Frame that holds logic (a form, a request, state) stays a component, built on the Frame, living with the feature that owns it: a `feature component`. One that only brings text and buttons becomes the call site's own `content`.
- **Prune.** A member used nowhere, once you checked it is not reached in a way the scan cannot see, is `removed`.

## The file

```json
{
  "family": "Modal", "run": "<run id>",
  "frames": [{ "name": "Modal", "from": "c:components/modals/modal.tsx#Modal", "role": "centred dialog", "props": ["title", "size", "onClose"] }],
  "variants": [{ "frame": "Modal", "prop": "size", "values": { "md": "max-w-md", "lg": "max-w-lg", "xl": "max-w-2xl" }, "absorbs": ["max-w-[640px] becomes xl"] }],
  "pieces": [{ "name": "ModalFooter", "from": "components/modals/billing-modal.tsx:9", "props": ["align"] }],
  "members": [
    { "id": "c:…#ExportModal", "becomes": "content", "of": "Modal", "variant": { "size": "md" }, "goesTo": "its one call site" },
    { "id": "c:…#BillingModal", "becomes": "feature component", "of": "Modal", "variant": { "size": "xl" }, "keeps": "the billing form and its request" },
    { "id": "c:…#LegacyModal", "becomes": "removed", "why": "no call site, no story, no dynamic use found" }
  ],
  "stories": ["Modal/Default", "Modal/Sizes", "ModalFooter/Default"],
  "unread": ["ids of members placed from the script's group only, not read"]
}
```

Every member of the Family appears in `members`, once, by the id the brief gives. `becomes` is one of `frame`, `content`, `feature component`, `piece`, `removed`, `kept as it is` (with `why`). `stories` lists the stories the rebuilt Family should have: one per Frame, per variant value and per piece.

## Never

- Give a number of Frames from the script's count alone: the Target is read from the files.
- Fold two Frames into one because their classes match while their behaviour differs, without an explicit prop for the difference.
- Turn every difference into a variant.
- Drop logic with a member that becomes content: `keeps` says what stays and `goesTo` where it goes.
- Put a read-only member anywhere but `kept as it is`.
- Change a file of the project.
