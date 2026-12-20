# Toast

`src/state/toast.tsx`

Transient, non-blocking notifications rendered in a portal at the bottom-right.
Toasts never take focus and are safe to trigger from any component inside
`ToastProvider`.

## API

```tsx
const toast = useToast();

toast.notify('Signed out.');
toast.notify({
  variant: 'success',
  title: 'Password changed',
  message: 'Other devices have been signed out.',
});
const id = toast.notify({ variant: 'error', message: 'Upload failed.' });
toast.dismiss(id);
```

### `notify(input | string)`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `message` | `string` | – | Required body text. A bare string is shorthand for this. |
| `title` | `string` | – | Optional short heading. |
| `variant` | `'info' \| 'success' \| 'error'` | `'info'` | Sets icon, tint, and ARIA role. |
| `durationMs` | `number` | 5000; errors 8000 | Time before auto-dismiss. |

Returns the toast id. `dismiss(id)` starts the exit animation immediately.
At most four toasts are kept; adding a fifth drops the oldest.

## Variants

| Variant | Background | Icon | Role |
| --- | --- | --- | --- |
| `info` | `--surface-2` | Info | `status` |
| `success` | `--success-soft` | Check circle | `status` |
| `error` | `--danger-soft` | Alert circle | `alert` |

All variants keep text at primary/secondary contrast; error body text uses
`--danger` and is paired with an icon, so meaning is not colour-only.

## States

- **Placement** – the viewport is anchored to the top right of the window
  (`top: max(16px, var(--safe-top))`), above the scrim and every dialog, and
  stacks downward as new banners arrive.
- **Entering** – `toast-in` slides the card down from above the window edge and
  fades it in over `--duration-slow`, the way a macOS notification arrives.
- **Visible** – stays until its timer elapses, the close button is activated,
  or the parent dismisses it.
- **Paused** – hovering or focusing anywhere inside the card clears the
  auto-dismiss timer; leaving/blurring restarts the remaining duration.
- **Exiting** – `toast--leaving` slides the card back up out of the window and
  fades it over `--duration-base`, then the item is removed from state.
- **Reduced motion** – transitions and animations are disabled; content still
  appears and disappears.

## Accessibility

- The viewport is a fixed, labelled group (`aria-label="Notifications"`) but
  is not a live region itself. Each card carries `role="status"` (polite) or
  `role="alert"` (assertive for errors), so messages are announced once.
- Focus is never moved to a toast. If the currently focused element is removed
  by the action that created the toast, focus returns through that flow's own
  focus management rather than jumping to the notification.
- The close button has the accessible name “Dismiss notification” and a 30px
  visual target (44px on coarse pointers).
- Toasts are limited and short-lived, and pointer-events pass through the
  viewport gap so they do not block the composer.
- Pausing on focus/hover gives keyboard and screen-reader users time to read
  and dismiss.
