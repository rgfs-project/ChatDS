# Input

`src/components/ui/Input.tsx`

Form controls share one field shell so labels, hints, errors, required markers,
and descriptions are wired consistently.

## Components

### `TextInput`

```tsx
<TextInput
  label="Username"
  hint="3–32 characters."
  error={errors.username}
  autoComplete="username"
  value={username}
  onChange={(event) => setUsername(event.target.value)}
/>
```

Accepts every native `<input>` attribute plus:

| Prop | Type | Notes |
| --- | --- | --- |
| `label` | `string` | Required. Rendered as a real `<label>` for the input. |
| `hint` | `ReactNode` | Optional helper text, referenced by `aria-describedby`. |
| `error` | `string \| null` | Error text; sets `aria-invalid` and `aria-describedby`. |
| `trailing` | `ReactNode` | Optional control inside the field (for example a reveal button). |
| `containerClassName` | `string` | Classes for the outer `.field`. |

### `PasswordInput`

Wraps `TextInput` with `type="password"` and a show/hide button. The button
uses `aria-pressed` and toggles its accessible name between “Show password”
and “Hide password”.

### `SelectInput`

A labelled native `<select>` with the same hint/error contract. Use it for
short, fixed lists where a native picker is appropriate; use `Menu` for
model/provider selection that needs grouping and extra metadata.

### `Checkbox`

```tsx
<Checkbox
  label="Allow image attachments"
  hint="Only applies to providers with vision."
  checked={allowed}
  onChange={(event) => setAllowed(event.target.checked)}
/>
```

Render a native checkbox with a clickable label and optional hint.

## States

| State | Visual |
| --- | --- |
| Rest | `--bg` fill (the field is the canvas colour, cut into the surface), 1px `--border-regular` outline, 8px radius, 40px min height. |
| Hover | Outline stays `--border-regular`; the fill does not change. |
| Focus-visible | 2px `--focus-ring` outline with 2px offset; the fill lifts one step to `--surface-1`. |
| Filled | Same as rest; the value is always `--text-primary`. |
| Placeholder | `--text-tertiary`, not used as a substitute for a label. |
| Required | Visible asterisk in the label plus native `required`. |
| Error | `aria-invalid="true"` adds a `--danger-soft` fill; the message is red and has `role="alert"`. |
| Disabled | 55% opacity; hover and focus have no effect. |
| Read-only | Native read-only semantics; style follows rest. |

Hints and errors receive generated IDs (`<id>-hint`, `<id>-error`) and are
listed in `aria-describedby` in that order. The label is always present, even
when the design uses a placeholder.

## Accessibility

- Every control has a visible `<label>`; generated IDs come from `useId`, so
  repeated forms do not collide.
- Error copy is programmatically associated, not colour-only. The message text
  starts with an action (“Enter…”, “Use at least…”).
- The password reveal control is a native button with a 36px target and an
  accessible name that reflects the next action.
- Checkbox labels are wrapped by `<label htmlFor>`, making the text a larger
  pointer target.
- Focus rings are never removed; the global reduced-motion rule only removes
  transitions, not focus affordances.
