# Message bubble

`src/components/MessageBubble.tsx`

Renders one transcript entry. The component is presentational: streaming
merges, optimistic reconciliation, and generation state live in
`src/state/chat.tsx`. It delegates Markdown, reasoning, attachments, and code
copying to their own components.

## API

```tsx
<MessageBubble
  message={message}
  canRegenerate={idle && !message.streaming}
  onRegenerate={handleRegenerate}
  onEdit={handleEdit}
/>
```

`onRegenerate` and `onEdit` are optional: the transcript passes them only to the
last reply and the last prompt, so older turns stay read-only. `canRegenerate`
keeps the regenerating control in place but disabled while a reply is running.

`message` is a `ChatMessage` from the client state layer:

| Field | Purpose |
| --- | --- |
| `role` | `'user' \| 'assistant' \| 'system'`. |
| `content` | Markdown answer or user text. |
| `reasoning` | Raw reasoning text; rendered in a collapsed `<details>`. |
| `tools` | Lookups the reply made; rendered by `ToolActivity` above the answer. |
| `streaming` | Shows the status badge and the live/collapsed reasoning behaviour. |
| `status` | Terminal status: `complete`, `cancelled`, `failed`, `timed_out`, `interrupted`. |
| `generationError` | Human-readable failure shown beneath the content. |
| `optimistic` | Dimmed state with “Sending…” until the server confirms the user message. |
| `attachments` | Message attachment DTOs plus a missing flag for unavailable files. |
| `provider`, `model` | Provenance, still stored and in the DTO, no longer printed: the meta line is the status badge alone. |
| `thoughtMs` | Duration used for “Thought for Ns”. |
| `clientKey` | Stable DOM id (`message-<clientKey>`) for scroll targeting. |

## Variants and states

### User

- Right-aligned `.message--user`, content inside a `--surface-2` bubble.
- Markdown is still parsed, so line breaks and inline code survive.
- Optimistic: `message--optimistic` lowers opacity and appends “Sending…”.
  On failure the state layer rolls the bubble back and surfaces an error.
- Attachments sit above the bubble, right-aligned; image thumbnails use the
  authenticated `/api/attachments/:id/content` URL.
- Copy action appears on hover/focus and announces “Message copied”.
- Edit action on the last prompt replaces the bubble with an inline textarea
  (`Edit your message`) and Cancel/Save buttons. Save is disabled while the text
  is empty or unchanged; Escape cancels; Command/Ctrl+Enter saves. Saving calls
  `editLast`, which rewinds the conversation to that prompt. The editor owns no
  conversation state, so a failed save leaves the transcript to the state layer.

### Assistant

- Full-width reading column (`.message--content`) with no decorative bubble.
- Header metadata shows the provider/model (when known) and a status badge:
  - “Responding” while streaming,
  - “Cancelled”, “Failed”, “Timed out”, or “Interrupted” for terminal states.
- While only reasoning exists, the reasoning `<details>` summary reads
  **Thinking** with the CSS-only letter shimmer. It is collapsed by default.
  The first answer token switches it to **Thought for Ns**, collapses it, and
  stops the animation. See `src/styles/chat.css` (`.thinking-shimmer`).
- Empty streaming content shows “Responding…”. Reasoning and answer can stream
  independently; the answer is never replayed from scratch by this component.
- `generationError` renders in `.message__error` with `role="note"`.
- The last reply carries a Regenerate action (Copy, then Rotate) that calls
  `regenerateLast`; it is disabled while a reply is streaming.
- The message stays focusable-independent: completing a generation does not
  steal focus.

### System

- Centred, small caption-like system label and muted content.
- Used for local notices; it has no composer or generation actions.

### Attachments

- `MessageAttachments` renders images as thumbnails and other files as named
  chips with size metadata.
- A missing attachment renders a placeholder chip instead of a broken image.
- Transcript attachments are read-only; removal happens only in the composer.

### Reasoning

- Always initialised collapsed.
- User can open it while thinking to read live reasoning.
- On the first answer token it collapses again and the label becomes
  “Thought for Ns” (or “Thought” when the duration is unavailable).
- Opening/closing reasons does not change transcript pinning; the scroll
  container uses `overflow-anchor: none` and the state layer owns scroll intent.

## Markdown and safety

- `react-markdown` + `remark-gfm`, raw HTML disabled (`skipHtml`).
- GFM tables, task lists, strikethrough, and fenced code.
- Fenced code has horizontal scrolling inside the block and a copy button.
- Links get `target="_blank"` and `rel="noopener noreferrer"`. Unsafe
  `javascript:`, `data:`, and `vbscript:` URLs are removed by the URL
  transform.
- Images and HTML from model output are not executed.

## Accessibility

- Each entry is an `<article>` with an accessible name (“Your message”,
  “Assistant message”, or “System message”).
- Status is conveyed by text inside the badge, not colour alone.
- Copy, Edit, and Regenerate are native buttons with `aria-label`s (“Copy
  message”, “Edit message”, “Regenerate reply”) and a 44px coarse-pointer target.
- The inline editor is a labelled `<textarea>` that takes focus on open, and its
  Save/Cancel pair are buttons in a form, so Enter submits without a mouse.
- Code-block copy buttons are labelled and keep their focus while copying.
- The transcript live region announces only “Assistant is responding” and the
  final outcome; the bubble itself does not announce every token.
