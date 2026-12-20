# Image viewer

`src/components/MediaViewer.tsx`, opened from `MessageAttachments`

Images in a message render as thumbnails capped at 240px. Clicking one opens a
full-window viewer: the image at up to `100dvh - 140px`, a scrim over the
transcript, and three controls — close, previous, next. It is an overlay, not a
page, so closing lands back on the thumbnail that was clicked.

## Behaviour

| Input | Result |
| --- | --- |
| Click a thumbnail | Opens at that image; the thumbnail is the focus-restore target |
| `→` / `←` | Next / previous image **in the same message** (wraps) |
| `Escape` | Closes and returns focus to the thumbnail |
| Click the scrim | Closes; clicks on the image itself do not |
| `Open original` | Full URL in a new tab, for saving or downloading |

The arrows only render when the message has more than one image; a single image
gets no navigation and its dialog label is just the filename.

## Implementation notes

- Keyboard handling is a `keydown` listener on the document while open, not a
  handler on the overlay: the focus trap focuses the close button on a
  `requestAnimationFrame`, and a key pressed before that settles would otherwise
  land on the body and do nothing.
- `useFocusTrap` gives the viewer its Escape key, the background `inert` lock and
  focus restoration; the close button carries `data-autofocus`.
- `usePresence` keeps it mounted for the 140ms exit fade, so the closing frame
  shows the same image rather than jumping back to the first one.
- The dialog label names the position: `Image 2 of 3: diagram.png`. The image
  keeps the filename as its `alt`, which is what the attachment has to describe
  it.
- Reduced motion removes the fade with the rest of the app.

## Accessibility

- `role="dialog" aria-modal="true"` with an accessible name, so a screen reader
  announces the image and its position once on open.
- Every control is a native button or link with a label: `Close image`,
  `Previous image`, `Next image`, `Open original`.
- The thumbnail is a real `<button>` (not a link to a new tab), which is what
  makes keyboard open → view → Escape → back work without leaving the page.
