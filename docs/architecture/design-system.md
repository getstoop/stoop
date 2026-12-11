# The design system

The web client's look is four things, each in one place:

- **A colour contract.** `web/src/themes.css` holds one block per theme,
  each the same sixteen colour tokens and nothing else
  ([web.md](web.md#themes)).
- **Non-colour tokens.** `web/src/tokens.css`: radius, type, leading,
  motion, focus, stacking, layout widths, the disabled opacity, and four
  status tints derived from the theme's colours.
- **The kit.** `styles/controls.css`, `fields.css`, `surfaces.css` and
  `date-time-field.css`, with
  the utilities in `base.css`. A part is a CSS class first. It becomes a
  React component only where there is behaviour to share: `Modal`,
  `DialogHost`, `DotsMenu`, `Tooltip`, `CopyButton`, `Avatar`, `DataTable`,
  `SettingRow`, `SettingsFrame`, `Field`, `Input`, `PasswordInput`, `NumberInput`,
  `DateTimeField`, `StatusLine` (all in `web/src/components/`).
- **The lint that holds it.** Four scripts under `scripts/`, run by
  `make lint` and CI.
- **The workspace.** Storybook (`make storybook`), where a part is built
  and looked at on its own, in every theme.

The rules themselves are a terse list in
[../conventions.md](../conventions.md) (Web: design tokens and the kit).
This document is the model behind them: what sits on what, which part to
reach for, and why.

## Grounds: what sits on what

Four tokens are backgrounds, and each has a job. A feature picks the ground
by what the element *is*, not by which shade looks right in one theme —
the order of the four differs between light and dark themes, so only the
role is portable.

| Token | What it is for | Where it shows |
| ----- | -------------- | -------------- |
| `--canvas` | The frame behind the app. | The space rail and the desktop title bar on a light theme, the front door's nameplate side (`FrontDoor`) and the other pre-login pages behind their card, the voice stage. |
| `--surface` | The page. | `body`, so the message pane and settings content, on a light theme. Also anything cut *into* a panel: a field is a hole in the panel, as are the list rows inside a card or modal (`.user-row`). |
| `--panel` | Something with an edge that sits on the page. | The channel sidebar and settings nav, `.card`, `.modal`, `.popover`, the front door's form side (`FrontDoor`) and the other pre-login cards, the message toolbar, a table's box. |
| `--raised` | A small thing sitting on a panel or the page, and a control under the pointer. | `.chip`, a hovered `.option` or `.icon-button`, table headers, inline code, reaction chips. |

**A dark theme swaps the page and the rail.** Reading is most of what
happens on the page, and light text has the most contrast on a dark
theme's darkest colour, so there the page is `--canvas` and the rail (with
the desktop title bar) is `--surface`. Two derived tokens in `tokens.css`
make the pick from the theme's `color-scheme` with `light-dark()`:
`--page-bg` for the page and whatever is cut out to match it (the
composer's fade, the ring round a header avatar or presence dot), and
`--rail-bg` for the rail and the rings on its pills. Use those, never
`--canvas` or `--surface`, for those two grounds.

The rest of the colour contract follows from that:

- **`--hover` is a wash, not a ground.** It is translucent, for a wide row
  that lights up under the pointer without changing what it sits on
  (`.message:hover`, activity and search rows). A control hovers to
  `--raised` instead.
- **`--border` goes between neighbours**: a panel and the page, a field and
  its panel. It is how a panel reads as separate when a theme's grounds are
  close together.
- **`--shadow` is only for things that float.** `.popover` owns it; nothing
  else declares it except three marked exceptions that float without being
  popovers (the jump-to-present pill, a dragged table row, the phone
  drawer). A card does not float, so it has a border and no shadow.
- **`--scrim` dims what is behind.** The modal backdrop and the phone
  drawer's backdrop. What is laid over video on the voice stage uses the
  fixed `--on-video-*` palette in `tokens.css` instead, because video is
  dark in every theme.
- **`--accent` is the one colour that means "this one"**: the primary
  button, links, the focus ring, an avatar's fill. `--on-accent` is text on
  it. `--accent-soft` is its tint, for a selected thing that must stay
  readable: the active channel, `.chip.active`, a badge, a callout, a
  field's focus halo.
- **`--ok`, `--warn`, `--danger` are status.** As text or a border they are
  used directly. As a fill they are too strong, so `tokens.css` derives
  `--ok-soft`, `--warn-soft`, `--danger-soft` and `--danger-border` with
  `color-mix()`, and a sheet uses those rather than mixing its own.

The tints are declared on `:root, [data-theme]`, not on the root alone. A
custom property resolves its `var()` where it is declared, so a tint
declared only on `:root` would be mixed from the root theme's colours and
inherited, already computed, into the theme picker's preview cards — each
of which scopes a different theme to its subtree. Repeating the block on
every theme scope makes each card derive its own.

`scripts/check-themes.mjs` checks the contract where it matters most:
`--text`, `--accent` and `--text-muted` against both `--surface` and
`--panel`, and `--on-accent` on `--accent`.

## Type, spacing, shape, motion, stacking

**Type and shape.** The size, leading, weight and radius steps, and what
each is for, are in the comments of `tokens.css`; they are not repeated
here. Weights are 400, 600 and 700.

**Themes never touch type.** Type lives in the first block of
`tokens.css`, which no theme can reach.

**Spacing is literal px on the scale 2 4 6 8 12 16 20 24 32.** There are no
spacing tokens: `gap: 8px` reads better than a variable, and the scale is
small enough to hold in the head. The lint keeps `gap` and `padding` on it.

**Motion.** `--dur-fast` for colour, opacity and hover washes; `--dur` for
anything that moves or resizes; one `--ease`. Because every transition
reads a token, `base.css` honours reduced motion by zeroing the two
durations.

**Stacking.** Anything fixed or absolute that escapes its parent takes a
step on the ladder: `--z-sticky`, `--z-drawer-backdrop`, `--z-drawer`,
`--z-popover`, `--z-modal`, `--z-modal-popover` (a dropdown opened from
inside a modal). A component's own layering, such as a toolbar over its
row, uses `1` or `2`. The ladder is why a popover never lands over a modal
by accident.

## Which part when

A feature adds the class and keeps only what differs. If the feature rule
still declares a border, a fill and a radius, it has not adopted the part.

### Actions

- **`button.primary`** is the view's one main action. `.danger` when it
  destroys something. Not for a second action beside it, and not repeated
  down a list.
- **`.chip`** is everything secondary: the Cancel beside a primary, a
  repeated row action (Copy, Revoke), or one of a choose-one set with
  `.active` on the chosen one. `.chip.danger` for a destructive row action.
- **`.segmented`** is a choose-one set drawn as one control inside a
  form: a well holding a `.segment` button per choice, `.on` and
  `aria-pressed` on the chosen one (a poll's one-or-several, an event's
  kind of place).
- **`button.link`** leaves the flow: it reads as a link because it takes
  the user somewhere else (`LinkHandoff`'s way on). Not for an action that
  changes something in place.
- **`.icon-button`** is a square hit target around a glyph, and always
  carries an `aria-label`. Features add size and state on top.
- **`.option`** is a row that is a button: a menu item, a picker option, a
  list member. `.selected` is the row the keyboard is on, `.danger` a
  destructive item, and `aria-disabled="true"` a row that is shown but
  does nothing. Not for a row that only displays.

### Labels and marks

- **`.eyebrow`** is the small uppercase heading over a group. It is the
  only way to get uppercase outside the kit.
- **`.badge`** is one short word about a thing: a role, a status. `.ok`,
  `.warn` and `.danger` pick the tint, so status colour is never a
  per-feature decision. Not for counts — unread pills belong to their
  features.
- **`<StatusLine tone>`** (`.status-line` in `base.css`) is a
  service's reading on one line: a dot and a few words, with no box, so
  it reads as neither a field nor a hint. `tone` is `muted` (off),
  `warn` (on its way, or waiting for someone), `ok` or `danger`, and
  colours only the dot; the words stay in `--text` and say the state on
  their own, since the dot is hidden from screen readers. Notes about the
  reading (a link to follow, an error and its fix) go under it, not in
  it. The Cloudflare Tunnel and Tailscale readings (on the Hosting tab and
  in setup's remote access step) and the LiveKit reading on the Hosting
  tab use it. Setup's voice step still draws its own older boxed row
  (`.setup-status`); moving it to `StatusLine` is a follow-up.
- **`<Avatar>`** renders `.avatar`, with `size` of `small` (24px),
  `medium` (40px) or `large` (64px). A feature places it and may override
  `--avatar-size`; it never redraws the shape, a rounded square whose
  corner the size picks.

### Surfaces

- **`.card`** is a bordered group on a settings page, with `.card-row` for
  a line of controls inside it and `.card.danger-zone` for the group of
  irreversible actions.
- **`.modal`** is only ever rendered by `<Modal>`, which supplies the
  scrim, the header, Escape, scrim-click and focus handling. `small` is
  the one-question size. `dismissable={false}` draws no close button
  and ignores Escape and the scrim, for a dialog that only its own
  actions may end (a finished screen recording's review). Content taller than the panel scrolls between the
  header and the actions, which stay in view.
- **`.popover`** is the look of anything that floats: border, `--panel`,
  `--radius-md`, shadow. The adopter keeps its own position, `z-index` and
  padding. The pickers, the pins panel, the user card and the live popover
  all wear it.
- **`<DotsMenu>`** (`.dots-menu`) is the ⋮ menu: a popover of `.option`s,
  fixed to the viewport so a scrolling parent cannot clip it. Use it when a
  row has more than two actions. `tip` puts a `<Tooltip>` on its button.
- **`<Tooltip>`** (`.tooltip`) describes a control. It never takes the
  pointer, so it cannot hold anything clickable.
- **`.callout`** is a standing message in a box: a note about a setting, a
  secret shown once. `.callout.warn` when it is a caution. Not for the
  result of a submit.
- **`<Banner>`** (`.banner`) is a line across the top of what it is
  about, in a status colour's border and tint: `tone="danger"` (the
  default, the alert badge's colour) when something there is stopped
  until it is dealt with, `tone="warn"` when it wants care. `icon` leads
  the line in the tone's colour, `<AlertIcon />` for the usual case.

### Fields

Text inputs, selects and textareas are styled once in `fields.css` inside
`:where()`, so the rule has zero specificity and any feature rule wins
without a fight. A feature never declares an input from scratch; it
overrides the one property that differs. `aria-invalid="true"` turns the
border to `--danger`.

**`<Field>`** is words above a control: a label row with an optional
`counter` on its right (a count, and at most one small action beside it), the control, then its `error` and its `hint`. The
control is the child. `Field` gives it its id, points its
`aria-describedby` at the error and the hint, and sets `aria-invalid` when
there is an error, so a screen reader hears which input a refusal is about.
A refused field keeps its hint; the error sits between the control and the
hint, and the form grows by that one line. A child with something outside
the control (an input and a button) is a function that receives the wiring
as a `FieldControl` (`id`, `describedBy`, `invalid`) and spreads
`controlAttrs(control)` on the control. Two fields on one line go in a
`.field-pair`.

On a settings page, a `<SettingRow>` inside a `.card` lays out title,
description and control; `<SettingsFrame>` is the page around them
([web.md](web.md#the-settings-frame)). It takes the same `error`, drawn
under its control, and its description is the hint. `label.toggle-row` is a
switch or a checkbox beside its words and is not a `Field`.

**`<Switch>`** is an on/off setting: a checkbox with `role="switch"` that
`fields.css` draws as a track and a knob (`input.switch`), off as a hole in
the panel and on in the accent. It stays a native checkbox, so `checked`,
`onChange`, a wrapping label, a `SettingRow` and a form all work as they
do for one, and a spec still calls `check()`. It is the control of every
setting that is on or off: in a `SettingRow` it takes the control column;
in a form it sits in a toggle row before its words. A plain checkbox is
kept for what is not a switch: one of a choose-many set (a token's
permissions, a webhook's events, the people in a new conversation) and a
choice that rides on a submit ("Also revoke my tokens", "Show hidden").

**`<Select>`** is a dropdown: a native `<select>` in a `.select` wrapper
that draws the chevron in `--text-muted`, in from the border. The select is
still the box and takes every prop but `className`, which goes on the
wrapper because the wrapper is what a layout sizes. `check-fields` refuses
a bare `<select>`.

**`<Input>`** is a text input with a `start` and an `end`: an icon, a unit,
a button. The wrapper is the box and the input inside it is bare, so the
focus halo and the danger border go round the slots. Use it when there is
something to put in a slot; a plain `<input>` is still right otherwise.

**`<PasswordInput>`** is an `Input` for a password with Show/Hide
(`button.password-reveal`) filling its end. It keeps its own state, or
takes `shown` and `onToggle` so one toggle also reveals a confirm field.

**`<NumberInput>`** is an `Input` for a number, with an optional `unit` and
the kit's stepper, in place of the browser's spinner, which no theme can
reach. A bare `<input type="number">` still shows the browser's; number
inputs move to `NumberInput` with their forms. The stepper calls the input's own
`stepUp()` and `stepDown()`, so `min`, `max` and `step` hold, and it is out
of the tab order because the arrow keys already step.

**`<DateTimeField>`** picks a date and a time from the kit's own panel, in
place of the browser's date-and-time popup, which no theme can reach. Its
value is what the native field holds: `""` until a day and a time are both
chosen, then a local reading, `2026-12-12T10:00`; `min` and `max` take the
same form and bound it by day (days outside are dimmed and can't be
chosen; the time in them is not read, so a form keeps its own check of the
time). The field is a button drawn as a field, showing the choice in the
reader's format; it opens a panel fixed to the viewport on
`--z-modal-popover`, so a dialog's clipping does not cut it. The panel is a
month grid, Sunday first for everyone, beside a time field that reads any
minute typed ("7pm", "19:30", "7.30", or the locale's own way of writing
it) over a list of every half hour; the
date is only ever picked from the grid. Month and weekday names and the
12- or 24-hour clock come from `Intl`. Arrows move the day by a day or a
week, Page Up and Down by a month, Home and End to the week's ends; Enter
chooses and goes on to the time; Enter there takes the time and, once a day
is chosen, closes the panel, never submitting the form round it. A typed
time is taken when it is settled (Enter, leaving the field, Done, a press
outside); one that is not a time is said under the month and dropped, so
the value keeps the last time taken. The list is a pointer shortcut,
hidden from screen readers; Up and Down in the time field step by half
hours. While the panel is open, wherever focus is, Tab goes round its few
stops (one day at a time is in the order) and Escape closes it and puts
the value back as it opened; both are taken at the window before anything
else hears them, so a `Modal` round it stays open and a form's Tab trap
never moves focus behind it. Enter in the panel is not stopped, so a
form's own Cmd or Ctrl with Enter shortcut must stand down while a panel
is open (`.date-time-panel` in the form), or it would post the value as it
was before that keystroke settled. `onOpenChange` tells a form when the
panel opens and closes, so it can wait to announce a problem with the
value until it is settled. A press outside closes the panel; when that
press is on the scrim of the `Modal` the field sits in, the click it ends
in is stopped at the window, so the scrim never hears it, and focus goes
back to the field: the first click on the scrim closes the panel, the
next the `Modal`. A press anywhere else (a button of the form, a confirm
raised over it) keeps its click. Its
rules (the grid, the bounds, reading a typed time, the words) are
`DateTimeField/calendar.ts`, unit-tested; its sheet is
`styles/date-time-field.css`.

A form holds its refusals with `useFieldErrors` (`hooks/`): `errors` by
field name, `formError` for what belongs to no field, `begin()` at the top
of a submit, `fail(err)` for a refused one, `set(field, message)` for a
client-side check. `fail` puts the sentence on the field the server named
([contracts.md](contracts.md#a-refusal-that-is-about-one-field)) when the
form has that field, and on `formError` otherwise; a form with one field
gives it every refusal, so such a form sends one that is about no field
(the limit on confirmation emails) to `failForm(err)`. Errors clear at the next submit, and after a refusal
focus goes to the first invalid control.

Every form field in the app is one of these two, and
`scripts/check-fields.mjs` refuses a hand-built one. What is not a field
stays as it is: a toggle row (a `Switch` or a checkbox beside its words),
a picker (image, permissions, spaces), and a search box, which is an
`Input` with no label.

### Tables

Anything with columns is a `<DataTable>` ([web.md](web.md#tables)).
`data-table.css` owns the toolbar, the box, headers, the pager, the
expanding row, the drag handle and the row error. A feature declares
columns and cells; it does not style a `<table>`.

### Feedback

| Situation | Pattern |
| --------- | ------- |
| A submit failed | The `error` of the `Field` or `SettingRow` it is about. What belongs to no field (a rate limit, the network, a permission) is a `.error` line above the buttons. Both are rendered conditionally with `role="alert"` so they are announced. The form stays open with what was typed still in it; a failed submit is never reported by closing the form and raising a `notice`. A `prompt` does this through its `submit` option. |
| A field's standing note in danger colour | A static `.error`, no role. |
| Something the user should keep in mind while here | `.callout` / `.callout.warn`. |
| A question, or an error with no form to carry it | `confirm`, `prompt` or `notice` from `stores/dialogs.ts`. They return promises, queue, and render through `DialogHost` on the `Modal` frame. A destructive `confirm` focuses Cancel. |
| Copying | `<CopyButton text>`: "Copied!" for a moment, a `notice` if the clipboard refuses. |
| An action on a table row failed | `rowError` on the `DataTable`; the message appears on that row. |

Loading and empty states are plain text, shaped by where they sit:

- **A whole pane**: `<div className="centered muted">Loading…</div>`. An
  empty pane is `.centered` around an `.empty-state`.
- **A scrolling pane**: the message sits where the content would, muted
  (`.muted.empty-state` in Activity and Search). The channel view is the
  exception: its edges draw skeleton rows (`MessageSkeleton`) whenever
  more messages lie beyond them, pulsing while a page is out.
- **A list, form section or popover**: one `.muted` line (`.muted.small` in
  a dense list).
- **A table**: `rows` undefined draws skeleton rows; an empty array shows
  the section's `empty` line. The bar both skeletons draw is
  `.skeleton-bar` in `base.css`; each sizes it for its place.

## How a part gets into the kit

**A control the second feature wants moves to the kit before the second
feature uses it.** Not earlier. The kit is what the app already does twice,
not what it might need.

In practice that has meant *not* building several parts that looked
obvious on paper:

- A quiet text button. Every Cancel already was a `.chip`.
- A generic skeleton, a structured empty state with an action, and a
  Loading component. The shapes above were already consistent, and a
  component would have wrapped one line of markup. (A status line was on
  this list too, until three readings on the Hosting tab each drew their
  own; `StatusLine` is a component so that its dot is always hidden from
  screen readers.)

So, before adding a part:

1. **Read the adopters.** Find every place the pattern occurs and see what
   they really share. Often the answer is an existing class.
2. **Adopt a class only when the feature rule shrinks to layout or
   disappears.** If the feature still overrides most of it, the part is
   wrong for that use.
3. **Keep a deliberate difference as an override** — a denser padding, a
   muted colour — in the feature's sheet, beside the class. The kit does
   not grow a modifier for one caller.
4. **Make it a component only for behaviour**: focus handling, measuring,
   a timer, a clipboard call. Looks alone stay a class.

## What holds it

Four scripts, all line-based and run by `make lint` and by CI's Web job
(`pnpm check:themes`, `check:styles`, `check:tsx-styles`, `check:fields`):

- **`scripts/check-themes.mjs`** — every theme block passes WCAG contrast
  for text, muted text and accent on `--surface` and `--panel`, and for
  `--on-accent` on `--accent`.
- **`scripts/check-styles.mjs`** — every sheet under `styles/` builds on
  the tokens: no literal radius, font family, size, weight, line height,
  opacity, z-index, duration or colour; `gap` and `padding` on the spacing
  scale; no `text-transform: uppercase` outside `base.css` and
  `controls.css`; no `box-shadow: var(--shadow)` outside `surfaces.css`.
- **`scripts/check-tsx-styles.mjs`** — an inline `style` object in a
  `.tsx` file sets computed geometry and custom properties only.
- **`scripts/check-fields.mjs`** — a form field is a `<Field>` or a
  `<SettingRow>`: no `className="field"` outside `Field.tsx`, and no
  `<label>` without `htmlFor` or a class of its own.

**The escape is a comment containing `off-scale:` and the reason**, on the
line before the declaration or on it. It is legitimate when the value is
forced by something the scale cannot know: a gutter that must equal an
avatar plus its gaps, an indent that lines up under a checkbox, a keyframe
opacity, the black behind video, a pseudo-element that cannot take a
class. It is not for "this looked better at 10px". The reason is read in
review.

**Storybook** (`make storybook`, http://localhost:6006, dev only) is where
a kit part is built and reviewed in isolation. Its toolbar has two
switches: the theme, stamped on the root element as the app does it, and
the ground (`--surface`, `--panel`, `--canvas`), because a part is judged
on what it sits on. The accessibility panel runs axe on the story in view.
A change to a kit sheet is checked there, in several themes of each tier,
before it ships.

Stories sit beside their component (`components/Avatar.stories.tsx`); a
part that is only a class has its stories under `src/kit/`. The config is
`web/.storybook/`; its layout sheet, `styles/kit.css`, is imported by the
preview and never reaches the binary, and neither does a story, since no
app module imports one. CI's Web job runs `pnpm build-storybook`, so a
story that stops compiling fails the pull request. Nothing is hosted.

Two rules live in the docs only, because a line-based script cannot check
them honestly: a feature sheet must not redeclare the avatar's shape, and
a conditionally rendered `.error` must carry `role="alert"`. Both are
review items.

## Known gaps

- The rail's space pill and the voice stage's tile also carry the class
  name `avatar`, for their own reasons. The kit selector excludes them
  (`.avatar:where(:not(.space-pill, .stage-tile))`). Tracked as STOOP-319.
- "Saved" feedback is two patterns: a `.hint` reading "Saved." beside the
  button (Server admin, About, Hosting) and the button's own label turning
  to "Saved" (Profile, space rename).
- Most failed queries render no failure state; the pane stays on
  "Loading…" or shows nothing. Only a few places read a query's error (the
  user card, the storage section, the invite preview on login).
- `NewInviteModal` calls the clipboard itself, without a button: it puts a
  new invite's link there on create. The row's Copy link is a `CopyButton`.
- `--z-sticky` is on the ladder but no sheet uses it yet.
