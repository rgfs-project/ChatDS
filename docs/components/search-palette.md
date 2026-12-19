# Search palette

`src/components/SearchPalette.tsx`

Chat search: `Cmd`/`Ctrl` + `K` anywhere in the app, or the `Search` row under
`New chat` in the sidebar. It is one overlay that finds a conversation; it is
not a search field embedded in the rail, and it carries no group headings, no
action list and no keyboard legend — the field and the matching chats are the
whole surface.

## API

```tsx
<SearchPalette open={open} onClose={close} />
```

| Prop | Type | Notes |
| --- | --- | --- |
| `open` | `boolean` | Renders in a portal while true; `usePresence` keeps the exit animation. |
| `onClose` | `() => void` | Escape, the backdrop, or opening a result. Focus returns to whatever opened it. |

## Behaviour

- Every chat matches by title; an empty query lists the most recent eight.
- `↑`/`↓` move the active option, `Enter` opens it, `Escape` closes. The listbox
  is driven by `aria-activedescendant` while the input keeps focus, so typing
  never leaves the field.
- The active option is marked with the row fill, and the pointer moving over a
  row moves the active option with it.
- A `role="status"` line announces the match count or the empty state to screen
  readers; visible copy stays limited to the result labels.
- Focus is trapped, the backdrop is inert to clicks outside, and the exit
  transition is removed under `prefers-reduced-motion` with the rest of the app.
