# Button

`src/components/ui/Button.tsx`

The single button primitive for ChatDS. It renders a real `<button>` with a
consistent focus ring, label wrapper, optional leading icon, loading spinner,
and an icon-only form (`IconButton`).

## API

```tsx
<Button
  variant="primary"
  size="md"
  loading={false}
  leadingIcon={<Plus size={16} aria-hidden="true" />}
  type="button"
>
  New conversation
</Button>
```

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `variant` | `'ghost' \| 'primary' \| 'danger' \| 'subtle'` | `'ghost'` | Visual emphasis. |
| `size` | `'sm' \| 'md'` | `'md'` | Every button is 36px tall (`--control-h`); `sm` only tightens the horizontal padding. Coarse pointers enlarge the target to 44px. |
| `loading` | `boolean` | `false` | Swaps the leading visual for a spinner, sets `aria-busy`, disables the button, and keeps its label for assistive technology. |
| `leadingIcon` | `ReactNode` | – | Decorative icon rendered before the label. Mark it `aria-hidden="true"`. |
| `iconOnly` | `boolean` | `false` | Square control. `aria-label` is required at the call site. |
| `children` | `ReactNode` | – | Visible label for normal buttons; icon for `iconOnly` buttons. |
| `disabled` | `boolean` | `false` | Native disabled state. |
| `type` | `'button' \| 'submit' \| 'reset'` | `'button'` | Defaults to `button` so no accidental form submissions. |

`IconButton` wraps `Button` with `iconOnly` and requires `label`. It sets both
`aria-label` and, by default, `title` (disable the tooltip with
`tooltip={false}` when an adjacent visible label already names the action).

## Variants

| Variant | Rest | Hover | Active | Use |
| --- | --- | --- | --- | --- |
| `ghost` | Transparent surface, primary text | `--surface-2` | `--surface-3` | Toolbar actions, cancel, secondary navigation. |
| `primary` | `--text-primary` background, `--bg` text | Same background at 90% opacity | 82% opacity | The one confirming action in a dialog or form. |
| `subtle` | `--surface-2` background | `--surface-3` | `--surface-3` | Filters, chips-style actions, low-emphasis affordances. |
| `danger` | `--danger` background, `--text-on-accent` text | `--danger-hover` | `--danger-hover` | Destructive confirmation. Never use for a safe action. |

## States

- **Rest** – transparent (or variant background), `--text-primary`, 10px radius.
- **Hover** – surface step; primary darkens through opacity; danger moves to
  `--danger-hover`.
- **Active/pressed** – one surface step darker, giving a flat pressed response.
- **Focus-visible** – the global 2px `--focus-ring` outline with 2px offset.
  It is visible on every variant and never removed.
- **Disabled** – 42% opacity, no hover response, native disabled semantics.
- **Loading** – disabled, `aria-busy="true"`, spinner replaces the leading
  visual, label remains. The spinner animation is removed under
  `prefers-reduced-motion: reduce`.
- **Coarse pointer** – `.btn` gets a minimum 44×44px target at
  `(pointer: coarse)`, while the visual density remains unchanged.

## Accessibility

- Button text is wrapped in `.btn__label` so truncation does not remove the
  accessible name.
- Icon-only buttons must pass `label`; the label is exposed through
  `aria-label`.
- Loading keeps the accessible name and adds `aria-busy`; it does not replace
  the label with a spinner glyph.
- Disabled uses the native attribute, so keyboard and screen-reader semantics
  match the visual state.
- Buttons never carry `role="button"` — they are native buttons.
