# DR suite

A personal set of skills for a one-time clean-up of a project's interface (app code and Storybook): it audits it, shows its owner what it finds so they can settle it by eye, plans the rework and does it. It is meant to be carried from one project to the next.

## Language

### What the audit sees

**Run**:
One pass of the audit over a project, at a given date and commit.
_Avoid_: Scan, session, execution

**Zone**:
A named part of a project that a **Finding** belongs to, such as product app or marketing. Each project defines its own.
_Avoid_: Area, scope, section

**Family**:
The components that serve the same kind of purpose for the person using the interface, such as all the modals.
_Avoid_: Group, category, type

**Duplicate**:
Two or more components of one **Family** that play the same role for the person using the interface, whether or not their code is alike. Each carries a confidence level.
_Avoid_: Clone, copy, redundancy

**Frame**:
The part of a component that stays the same whatever it holds: its outline, its surface, its spacing, how it opens and closes. Several components of a **Family** can draw the same Frame.
_Avoid_: Shell, base, wrapper, container

**Target**:
What a **Family** would become: its **Frames**, their variants, their pieces, and where each of today's members goes. A proposal until the owner settles it.
_Avoid_: Ideal, end state, refactor

**Expected states**:
The states a component of a given kind should show, such as rest, focus, disabled and loading. Each project can change the list.
_Avoid_: Variants, required states

**Outdated story**:
A story that no longer matches its component, or that shows values no screen uses.
_Avoid_: Stale story, broken story

**Missing story**:
A component, or a combination a screen really uses, that no story shows.
_Avoid_: Uncovered component, gap

**Scale suggestion**:
A proposed set of values for spacing, text size or another measure, drawn from how the project really uses them. It works both ways: a recurring value that is not yet a token, or a token nothing uses.
_Avoid_: Token proposal, normalisation

**Pattern**:
A piece of interface that recurs with nearly the same look in several places, without being a component and whatever it is called.
_Avoid_: Repeated block, snippet, look-alike

**Story tree**:
Where each story sits in Storybook, given as one template for the whole project.
_Avoid_: Sidebar, hierarchy, taxonomy

### What the owner settles

**Reach**:
How many screens and uses a **Finding** touches.
_Avoid_: Impact, severity, priority

**Effort**:
How much work settling a **Finding** in code would take, on four levels.
_Avoid_: Cost, size, complexity

**Finding**:
One thing a **Run** noticed, with its evidence and its **Zone**. It is open, folded (held by a larger question, such as its **Family**'s consolidation), deferred, settled or applied.
_Avoid_: Issue, problem, result

**Policy**:
The owner's **Decision** for a whole kind of **Finding**, such as "every component the app uses gets a story". It settles every Finding of the kind that is sure enough; the others are asked one by one.
_Avoid_: Default, auto-fix, preset

**Decision board**:
The page where the owner settles what a **Run** found by looking at it: the rules a **Policy** can carry, then one card per **Finding** that needs their eye.
_Avoid_: Report, dashboard, review page

**Divergence**:
A **Finding** where two sources disagree, such as the app and Storybook. No source wins by default; the owner settles it with a **Decision**.
_Avoid_: Drift, mismatch, gap

**Decision**:
The owner's answer to a **Finding** that offers a choice, given one by one or through a **Policy**. It is open, deferred (waiting on someone or something), settled or applied.
_Avoid_: Arbitration, verdict, resolution

**Decision ledger**:
The lasting record of every **Decision** in a project, so that a later **Run** does not ask again.
_Avoid_: Decision log, register, history

**Lot**:
A set of settled **Decisions** that can be reworked, checked and understood on its own: one scale, one **Family** from its **Frames** down to its stories. Its packet holds everything its rework needs.
_Avoid_: Batch, task, step

**Project settings**:
What is true of one project only: its **Zones**, what must not be touched, its **Expected states**, its working rules.
_Avoid_: Config, preferences, profile
