# Settings list

The grouping primitives every settings and administration pane is built from.
They imitate macOS System Settings: a rounded inset panel of 40 px rows and
hairline dividers inset from the left edge. Every row is one line — a label on
the left and its value, control, or chevron on the right. Nothing sits under the
panel, nothing sits above it, and nothing sits under a label.

`src/components/settings/SettingsList.tsx`

```tsx
<SettingsGroup>
  <SettingsToggleRow label="Vision" checked={vision} onChange={setVision} />
  <SettingsNavRow label="Limits…" value="3" onClick={openLimits} />
</SettingsGroup>

<SettingsGroup>
  <SettingsActionRow label="Remove provider…" danger icon={<Trash2 />} onClick={remove} />
</SettingsGroup>
```

## Group

| Prop | Type | Notes |
| --- | --- | --- |
| `children` | `ReactNode` | Rows, or a `settings-form` block for labelled form fields. |

The panel is the whole group. There is no title above it and no caption under
it: the page title in the dialog header names the pane, and an explanatory
sentence under a panel is a second layer of chrome the pane does not need, and
the same goes for a second grey line under a row label: a row is a label and a
value, not a heading with a sub-heading.

The panel is a rounded `--surface-1` block, one step off the dialog canvas, with a
`--border` outline. It has
no shadow: elevation belongs to true overlays only. Panels are 24 px apart.

The one line that stays under a panel is a failure, not a caption: a failed
resource renders `SettingsPanelNote tone="error"` with its Retry control.

## Rows

Every row is 40 px tall (`--row-h`), label on the left, value or control
right-aligned, with the rule drawn by a pseudo-element so it starts at the label
and reaches the right edge. The rule is `--divider`, one weight quieter than the
panel's own `--border` outline: the panel is a boundary, the rows inside it are
not. There is no second line: anything a row has to
say travels in its `value` slot, truncated with an ellipsis when it is long.
Labels and values are both `--text-sm`.

| Component | Right side | States |
| --- | --- | --- |
| `SettingsValueRow` | Secondary text (`value`) | Static |
| `SettingsNavRow` | Optional value + chevron | Hover, focus, active — it is a `<button>` |
| `SettingsToggleRow` | Optional value, then `Switch` | On, off, disabled |
| `SettingsSelectRow` | Native `<select>`, right-aligned | Enabled, disabled |
| `SettingsInputRow` | Native input, right-aligned, plus an optional `hint` after it (`≈ 10.0 MB`) | Enabled, disabled, invalid |
| `SettingsActionRow` | Optional value | Hover, loading (`aria-busy`), danger |

Row controls are chromeless: no border, no fill, and no hover fill, so a row
reads as one line of text and not as a box inside a box. The hairline appears
only on `:focus-visible`.

Number fields drop the browser's stepper (`appearance: textfield`): a row
already has one control, and two tiny arrows next to a right-aligned value read
as damage. Arrow keys still step the value.

A panel of figures (`<SettingsGroup className="settings-group--figures">`) fixes
two columns — `132px` for the number and `96px` for the reading of it — so every
row in the panel ends on the same two edges instead of wherever its own value
happens to stop. Use it for byte counts and other annotated numbers.

A provider's own row (Models pane) is a `SettingsValueRow` carrying the
connection status, not a muted `<div>`: a row that looks disabled but does
nothing is worse than a row that says something.

`SettingsActionRow` is the row-shaped button. Give it a leading lucide icon so
it reads as an action rather than as a value, and keep it left-aligned. Danger
rows (`Sign out`, `Delete user…`, `Remove provider…`) keep the same geometry,
painted in the danger colour with a soft danger hover, in a panel of their own
at the end of the pane.

`SettingsToggleRow` takes an optional `controlLabel` for switches whose row
label names a thing rather than a setting, such as `Show mock-model` on the
Models pane, and an optional `value` for the facts that used to be a `detail`
line — `4,096 tokens · Reasoning` sits before the switch.

A validation error is the one thing allowed to sit under a label, and only while
the field is invalid: it is the message, not a caption.

Rows that open more detail use `SettingsNavRow` and a sub-page, never an inline
expansion.

## Actions

`SettingsActions` is the right-aligned button bar that commits a form — **Cancel**
and **Save** — and it is not a panel: no border, no fill, no empty half. It sits
at the end of the form, after the field panels and before any danger row.

## Sub-pages

`SettingsDialog` owns a stack of pages. A row calls `useSettingsPages().push({
title, content })`; the dialog puts `title` in the header, renders a back
chevron before it, and `pop()` returns to the list. The section itself stays
mounted (hidden) while a page is open, so its data, modals, and toasts keep
working.

Sub-pages own their field state. A page pushed with a snapshot of a record keeps
editing its own copy, and the list reloads when the page closes.

## Switch

`src/components/ui/Switch.tsx` is a `<button role="switch" aria-checked>` with a
38 × 22 px track and an animated knob. It replaces checkboxes in settings rows;
`prefers-reduced-motion` removes the knob transition with the rest of the app.

## Accessibility

- Controls carry their row label as the accessible name (`<label for>` for the
  select and input, `aria-label` for the switch, the button's own text for rows).
- Errors are referenced with `aria-describedby` and rendered as the row's own
  error line in the danger colour, with `aria-invalid` on the field.
- Nothing is conveyed by colour alone: the provider status dot sits next to the
  word (Available / Stale / Unavailable).
