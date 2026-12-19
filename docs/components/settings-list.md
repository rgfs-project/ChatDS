# Settings list

The grouping primitives every settings and administration pane is built from.
They imitate macOS System Settings: a small group label above a rounded inset
panel, one row per item, and hairline dividers inset from the left edge.

`src/components/settings/SettingsList.tsx`

```tsx
<SettingsGroup title="Capabilities" footer="Image attachments need vision.">
  <SettingsToggleRow label="Vision" checked={vision} onChange={setVision} />
  <SettingsNavRow label="Limits…" onClick={openLimits} />
  <SettingsActionRow label="Remove provider…" centered danger onClick={remove} />
</SettingsGroup>
```

## Group

| Prop | Type | Notes |
| --- | --- | --- |
| `title` | `string` | Group label above the panel, never inside it. Labels the section for assistive tech. |
| `footer` | `ReactNode` | Small secondary text under the panel. Use it instead of a per-row description when the note applies to the whole group. |
| `children` | `ReactNode` | Rows, or a `settings-form` block for labelled form fields. |

The panel is a rounded `--surface-1` block with a single hairline border. It has
no shadow: elevation belongs to true overlays only.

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
| `SettingsActionRow` | Optional value, optional chevron-free label | Hover, loading (`aria-busy`), danger, centered |

`SettingsActionRow` with `centered` is the macOS convention for a standalone
action such as **Sign out** or **Delete user…**; `danger` paints it in the danger
colour and gives it a soft danger hover.

Rows that open more detail use `SettingsNavRow` and a sub-page, never an inline
expansion.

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
44 × 22 px track and an animated knob. It replaces checkboxes in settings rows;
`prefers-reduced-motion` removes the knob transition with the rest of the app.

## Accessibility

- The group is a `<section>` labelled by its title.
- Controls carry their row label as the accessible name (`<label for>` for the
  select and input, `aria-label` for the switch, the button's own text for rows).
- Errors are `role="alert"` and referenced with `aria-describedby`.
- Nothing is conveyed by colour alone: the provider status dot sits next to the
  word (Available / Stale / Unavailable).
