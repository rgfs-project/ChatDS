# Tool activity

`src/components/ToolActivity.tsx`, rendered inside `MessageBubble`

A reply that looked something up says so, one muted line per call, above the answer
and below the reasoning row. The rows are the durable record of the calls: they come
from the message's `tools` array, which the server fills from the `tool` blocks in the
conversation's Markdown.

## Behaviour

| Input | Result |
| --- | --- |
| A finished reply with lookups | One row per call, in the order they ran |
| A reply still streaming | Rows appear as each call finishes, before the text it produced |
| Call that failed | The row is tinted with the danger colour and uses the alert glyph |
| Reload or reopen the conversation | The same rows, read back from the file |
| A reply with no lookups | Nothing renders; the component returns `null` |

## Anatomy

Each row is an icon in a 16px slot, then the label the tool produced ("Searched the
library for “aqueduct”"). The label is the tool's own words, not the model's, so it
cannot be talked into claiming a lookup that did not happen.

## Accessibility

The list is labelled `Lookups`, so a screen reader announces it as a group rather
than four stray lines. The icon is decorative and hidden; the label carries the
meaning, and an error row says so in words as well as colour.

## Related

- Labels and results are produced in `server/tools/kiwix.ts`.
- The blocks are written by `GenerationManager.persistAssistant()`; see
  `ARCHITECTURE.md` §5a and INV-33.
