# Judging tokens and raw values

A hard-coded value is not an error. It is a value with no token; the owner decides whether it should have one.

- **Scales** (`scale-text-size`, `scale-spacing`, `scale-radius`, `scale-shadow`). Given the values in use and the script's suggestion: is the suggested scale sensible? Would bringing two close values together be visible (13px and 14px text is; 10px and 12px gap often is)? Read a handful of the files where the rare values appear, to see whether they are deliberate. Recommend `adopt-proposed`, `adjust` (say how, in `judgement`) or `keep`.
- **Colours** (`raw-color` with a near but not exact token). Read the surrounding code: is this the same intent as the token (then recommend bringing it to the token, and say so in `judgement`: the option offered is `create-token` or `keep`, so say which token it should really use), a distinct colour that recurs (`create-token`), or a one-off such as a brand logo or an illustration (`keep`)?
- **Recurring values and fonts.** Do the spellings really reach the same value or the same family?

## Never

- Propose to create, rename or delete a token as a fact. These are proposals for the owner.
- Call a value "wrong".
