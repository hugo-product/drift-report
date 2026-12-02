# Judging stories against the app

Each gap between Storybook and the app is a **Divergence**. Describe what the story shows and what the screens use. Do not pick a winner; recommend an option only when the code gives a reason (a variant marked deprecated, a value used on one legacy screen).

- `story-value-unused` (a story shows a value no screen passes): is the value still declared and alive in the component? Is there a sign it is meant for something not built yet, or left over? Recommend `remove-story` or `keep`.
- `story-outdated-arg`: read the component. Is the arg really gone, or does the prop come from an inherited type the scan could not expand (then confidence near 0 and `keep`)?
- `story-missing`: for the most reused components, list in `judgement` the states a first story should show, from the component's props, variants and call sites. No story is written here.
- `story-orphan`: is the component reached in a way the scan cannot see?

## Never

- Write, fix or delete a story. That is the rework, on a settled **Decision**.
- Say a story is "wrong" because the app differs, or the reverse.
