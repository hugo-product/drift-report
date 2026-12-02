# Judging states

The script marks a state as handled when it finds a prop named after it, a class variant for it (`hover:`, `focus-visible:`, `disabled:`…) or a story named after it. It cannot see a state handled by a child, a wrapper or a library primitive. Every "no evidence" is a question, not a fact.

For each `state-missing` or `state-inconsistent` Finding, read the component and answer:

- is the state really missing, or handled where the scan cannot see (then `not-applicable` or `keep`, with the place it is handled);
- does the state make sense for this component at all (a static badge has no loading state);
- when it is missing and makes sense: what adding it would take (**Effort**).

**Keyboard focus.** A missing visible focus on an interactive component is an accessibility gap whatever its siblings do: say it plainly, and say where a focus style would go.
