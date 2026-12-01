# Judging Patterns: is this one piece of interface?

A `pattern` Finding is a set of elements whose style classes are nearly the same, in several files, with no component behind them. Many are not worth a component: a centred flex row, a generic text style. What matters is a cluster with a distinct look (its own background, radius, border, padding and type together) and real **Reach**.

Read five to eight of the places and answer:

- is this one recognisable piece of interface (a list row, a stat tile, a section header) or a coincidence of utility classes;
- what its name and its props would be, from what varies between the places (the varying classes, the content);
- is there already a component that does this (the nearest component in the brief, or one you find): then `variant-of-existing`, with what the existing component lacks;
- otherwise `extract-component`, or `keep` when the repetition is small or the places are drifting apart on purpose.

Put the proposed name and props in `judgement`. Two Findings that differ by one colour or one size are often one Pattern with a variant: say so and name the other id.

## Limits

Only static classes are seen. Two elements with the same classes can still look different (different parents, different content), and the reverse.
