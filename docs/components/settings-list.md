# Settings list

The grouping primitives every settings and administration pane is built from.
They imitate macOS System Settings: a rounded inset panel of 44 px rows,
hairline dividers inset from the left edge, and an optional small caption under
the panel.

`src/components/settings/SettingsList.tsx`

```tsx
<SettingsGroup footer="Image attachments need vision.">
  <SettingsToggleRow label="Vision" checked={vision} onChange={setVision} />
  <SettingsNavRow label="Limits…" onClick={openLimits} />
</SettingsGroup>

<SettingsGroup>
  <SettingsActionRow label="Remove provider…" danger icon={<Trash2 />} onClick={remove} />
</SettingsGroup>
```

## Group

| Prop | Type | Notes |
| --- | --- | --- |
| `footer` | `ReactNode` | Small secondary text under the panel. Use it instead of a per-row description when the note applies to the whole group. |
| `children` | `ReactNode` | Rows, or a `settings-form` block for labelled form fields. |

There is no group title: the page title in the dialog header already names the
pane, and a label above every panel is a second heading for the same thing. A
pane that needs to say what a panel holds puts that in the caption under it.

The panel is a rounded `--surface-1` block with a single hairline border. It has
no shadow: elevation belongs to true overlays only. Panels are 24 px apart; the
caption sits 6 px under its panel and its text aligns with the row labels.

## Rows

Every row is 44 px tall, label on the left, value or control right-aligned, with
the divider drawn by a pseudo-element so it starts at the label and reaches the
right edge.

| Component | Right side | States |
| --- | --- | --- |
| `SettingsValueRow` | Secondary text (`value`) | Static |
| `SettingsNavRow` | Optional value + chevron | Hover, focus, active — it is a `<button>` |
| `SettingsToggleRow` | `Switch` | On, off, disabled |
| `SettingsSelectRow` | Native `<select>`, right-aligned | Enabled, disabled |
| `SettingsInputRow` | Native input, right-aligned | Enabled, disabled, invalid |
| `SettingsActionRow` | Optional value | Hover, loading (`aria-busy`), danger |

Row controls are chromeless: no border, no fill, and no hover fill, so a row
reads as one line of text and not as a box inside a box. The hairline appears
only on `:focus-visible`.

`SettingsActionRow` is the row-shaped button. Give it a leading lucide icon so
it reads as an action rather than as a value, and keep it left-aligned. Danger
rows (`Sign out`, `Delete user…`, `Remove provider…`) keep the same geometry,
painted in the danger colour with a soft danger hover, in a panel of their own
at the end of the pane.

`SettingsToggleRow` takes an optional `controlLabel` for switches whose row
label names a thing rather than a setting, such as `Show mock-model` on the
Models pane.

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
- Errors are `role="alert"` and referenced with `aria-describedby`.
- Nothing is conveyed by colour alone: the provider status dot sits next to the
  word (Available / Stale / Unavailable).
