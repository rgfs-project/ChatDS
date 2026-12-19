# Search palette

`src/components/SearchPalette.tsx`

The command palette: `Cmd`/`Ctrl` + `K` anywhere in the app, or the `Chats`
search button in the sidebar. It is one overlay for finding a conversation or
running an action, not a search field embedded in the rail.

## API

```tsx
<SearchPalette open={open} onClose={close} />
```

| Prop | Type | Notes |
| --- | --- | --- |
| `open` | `boolean` | Renders in a portal while true; `usePresence` keeps the exit animation. |
| `onClose` | `() => void` | Escape, the backdrop, or activating a result. Focus returns to whatever opened it. |

## Behaviour

- Empty query lists the recent chats and the `New chat` action; typing filters
  both groups by title or label. At most eight chats are listed.
- `↑`/`↓` move the active option, `Enter` activates it, `Escape` closes. The
  listbox is driven by `aria-activedescendant` while the input keeps focus, so
  typing never leaves the field.
- The active option is scrolled into view and marked with the accent fill.
- A `role="status"` line announces the match count to screen readers; visible
  copy stays limited to the result labels.
- Focus is trapped, the backdrop is inert to clicks outside, and the exit
  transition is removed under `prefers-reduced-motion` with the rest of the app.
