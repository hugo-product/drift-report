# Judging components: are these Duplicates?

The script's score says two components look alike (names, prop names, the classes of their outer element). Only reading them says whether they are **Duplicates**: components that play the same role for the person using the interface.

For each `duplicate-candidate` or `same-name` Finding:

- read every member file and two or three call sites of each;
- answer in `judgement`: what each one is for, where they really differ (behaviour, content, look), and whether one could replace the other with a prop;
- recommend `merge`, `variant` or `keep`, with **Effort** and confidence.

Same role with different looks is still a Duplicate. Identical code serving two different roles is not.

The Finding has a base (`Base:` in the brief): the member the others are compared with. If another member would make a better base (more complete, better typed, already has stories), say so in `judgement`.

A component that renders another member of its Family is "built on" it and is not in the Finding: it is listed under "Built on them". It follows whatever the base becomes; say in `judgement` if the merge would break one of them.

## Never

- Recommend a merge from the score alone.
- Count a component kit's base component and the project's wrapper around it as Duplicates without reading the wrapper: a thin wrapper is often the intended single entry point. Say what the wrapper adds.
- Say one of them is "the wrong one". Say what each does.

## Unused components (`component-unused`)

Is the component reached in a way the scan cannot see (a lazy import by string, a registry, a route convention)? If so, recommend `keep`, lower the confidence and say how it is reached.
