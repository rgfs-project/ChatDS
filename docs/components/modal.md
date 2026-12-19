# Modal

`src/components/ui/Modal.tsx`

Portal-rendered dialog used for confirmations, the settings and administration
surface, and other blocking tasks. It owns focus trapping, Escape handling,
backdrop dismissal, and focus restoration.

## API

```tsx
<Modal
  open={open}
  onClose={() => setOpen(false)}
  title="Delete conversation?"
  description="This cannot be undone."
  size="sm"
  footer={
    <div className="modal__actions">
      <Button onClick={() => setOpen(false)}>Cancel</Button>
      <Button variant="danger" onClick={confirm}>Delete</Button>
    </div>
  }
>
  <p>…</p>
</Modal>
```

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `open` | `boolean` | – | Drives presence and the closing animation. |
| `onClose` | `() => void` | – | Called by Escape, the backdrop, the close button, and the focus trap. |
| `title` | `string` | – | Required; becomes the dialog's accessible name. |
| `description` | `ReactNode` | – | Optional; becomes `aria-describedby`. |
| `children` | `ReactNode` | – | Body content. |
| `footer` | `ReactNode` | – | Usually `.modal__actions`. |
| `rail` | `ReactNode` | – | Left column for a two-pane layout; see below. |
| `size` | `'sm' \| 'md' \| 'lg' \| 'xl'` | `'md'` | Width cap; all sizes remain viewport-constrained. |
| `className` | `string` | – | Extra panel classes. |
| `closeLabel` | `string` | `'Close dialog'` | Accessible name for the X button. |

## Two-pane variant

Passing `rail` turns the panel into a fixed-height two-column layout: the rail
fills the left edge top to bottom and the header, body, and footer stack in the
right column. `SettingsDialog` is the only caller; it uses `size="xl"` with
`className="modal--settings"` for the 1040px cap and `min(82dvh, 820px)` height.

- The rail scrolls on its own; the body scrolls separately, so a long admin
  table never moves the section list.
- The first focus target is the active rail link, marked `data-autofocus`, so the
  dialog opens on the section the URL names.
- The account and administration groups are separated by a rule, and the active
  link is scrolled into view when a deep link lands outside the visible rail.
- The rail search repaints the field's own border and ring on `:focus-within`
  (the input itself suppresses its outline) and keeps a `role="status"` line in
  the DOM so the filtered count is announced rather than only shown.
- Rail rows are 36px tall, or 40px where a label needs the extra line, to keep
  the desktop list dense.

## States

- **Closed** – renders nothing; the portal is not mounted.
- **Opening** – `usePresence(open)` mounts the panel for the enter animation.
  On mount the focus trap moves focus into the dialog, preferring an element
  marked `data-autofocus`, then the first focusable control.
- **Open / visible** – backdrop covers the viewport with `--overlay`; the panel
  sits at `--z-modal`. Background scrolling is locked by the focus-trap owner.
- **Focused body** – a scrolling `.modal__body` that holds focus paints a 1px
  inset hairline instead of a 2px frame around the whole pane.
- **Closing** – `open` becomes false but the panel remains mounted with
  `is-closing` for the short exit animation. It is `aria-hidden` and `inert`,
  then unmounts. Focus returns to the element that opened it.
- **Mobile (≤767px)** – the panel becomes a bottom sheet: full width, anchored
  to the bottom, `max-height` in `dvh`, safe-area padding, and a scrollable
  body. It remains usable at 390px wide.
- **Reduced motion** – enter/exit animations collapse to effectively zero
  duration; focus behaviour is unchanged.

## Dismissal rules

- **Escape** closes via the focus trap's document listener.
- **Backdrop pointer-down** closes only when the press starts on the backdrop
  itself, not when a drag ends there from inside the panel.
- **Close button** is a labelled icon button.
- A caller may make `onClose` conditional (for example, while a destructive
  request is in flight) to prevent accidental dismissal; the dialog stays open
  and focus remains trapped.

## Focus management

- `role="dialog"` + `aria-modal="true"`.
- `aria-labelledby` points at the rendered title; `aria-describedby` points at
  the description only when present.
- The panel itself is focusable (`tabIndex={-1}`) as a fallback.
- Tab and Shift+Tab cycle within the panel. Shift+Tab from the first control
  wraps to the last; Tab from the last wraps to the first.
- Focus is captured when opened and restored to the previously focused trigger
  when closed, including when the close came from a nested action.
- The background is made inert while open, so pointer and assistive-technology
  navigation cannot escape without closing the dialog.

## Content guidance

- Use one primary action; destructive confirmations use `variant="danger"`.
- Put explanatory text in `description` or at the top of the body, not only in
  the title.
- Long admin content lives in the body and scrolls independently; header and
  footer stay fixed. In the two-pane variant the pane wants the full width, so
  administration sections drop the account column cap.
- Do not nest modals. Use a menu or a section swap instead.
