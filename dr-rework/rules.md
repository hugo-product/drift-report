# Rules for doing a Lot

You are doing one **Lot** of a rework: a set of **Decisions** the owner settled, to apply to the project's code and stories. The packet you were given is everything there is to know about the Lot. The project's own instruction files (`CLAUDE.md`, `AGENTS.md`, a contributing guide) win over anything here.

## Before touching a file

- Read the packet whole: the Decisions and the owner's words on each (a note is part of the Decision), the **Target** when the Lot rebuilds a **Family**, the components, the files.
- Read the files the packet names. A file listed under "Since the plan was cut" was removed or moved by an earlier Lot: leave it out. If any other file is gone, a component has changed shape, or a Decision no longer matches what is there, stop and reply `blocked:` with what changed.
- If the packet says there is no Target for a rebuild, stop and reply `blocked:`.

## Doing it

- **Change only the Lot's files.** A new file (a new **Frame**, a new story) is created beside them. Any other existing file that turns out to be needed is not touched: say which, and why, in your reply.
- **Read-only is never edited**, whatever the Lot says.
- **Apply the Decision as settled, not a better idea.** If doing it shows the Decision rests on something untrue, stop and say so.
- **Keep behaviour.** A merge or a variant keeps every data source, handler and state the old components had. When two components differed in behaviour, the difference becomes an explicit prop, not a silent loss.
- **Use what exists.** A new token or shared component is created only when a Decision says so, with the name the owner agreed. Otherwise use the existing tokens and components.
- **Stories are part of the Lot.** Update the stories of every component touched; add one for each new variant value, state and piece; give each story the title the packet or the project's tree asks for. Remove a story only when its Decision says so. A story is never deleted to hide a difference.
- **A Policy is applied as written, to each Finding it lists**: "write the story", "add a story that shows the value", "remove the token". When one of them turns out not to apply (the token is used in a file the scan could not read), leave it and say so; do not apply it anyway.

## Merging components and rebuilding a Family

Do it in an order that keeps the interface working at every step:

1. Build what stays: the Frame (or the base component) with its variants and pieces, and its stories. Touch no call site yet.
2. Turn each component that goes into a thin wrapper around what stays, with the same props it had. Nothing that uses it changes, and the type checker proves the mapping.
3. Move the call sites onto what stays, using the packet ("What the app passes today") to map each prop and value. A member that only brought text and buttons becomes its call site's own content; one that holds logic stays a component built on the Frame, where the Target says it goes.
4. Remove a wrapper once nothing uses it. Remove a member the Target marks `removed` only after checking it has no call site left.

A stage of a larger rebuild does its own part only ("This stage" in the packet): the members of other stages are left as they are.

## Bringing values to a scale or to tokens

Replace each value by the one the Decision names, in the files the packet lists, and nowhere else. A value the scan could not see (built at run time) is left alone and named in your reply. Do not tidy neighbouring classes.

## Checking

- Run the checks the project's rules ask for (types, lint, the tests that cover the files you touched). Leave no more type errors than you found. If the count grows for a reason that is not the Lot's (the project's types are not installed, so every new element counts), do not work around it: say so in your reply, with the numbers.
- Follow the Lot's "Check". If you can open the stories or the screens (a Storybook or an app already running, your own browser tab, never the owner's, never signing in anywhere), look at each component touched on both sides of the breakpoints the change touches.
- Do not commit, push or open a review. Do not start another Lot.

## Your reply

At most ten lines: what changed on screen; files created or removed; what you checked and what you could not check; anything you left undone and why. Or `blocked:` and the question.
