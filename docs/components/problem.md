# Problem view

`src/components/ProblemView.tsx`

The one shape for every failure and dead end: a crash caught by an error
boundary, a conversation that will not load, a malformed stored file, and a path
that names no page. It is prose in the reading column — never a card, never a
dialog — so a failure lands where the conversation would be.

```tsx
<ProblemView
  label="Error"
  title="This conversation could not be loaded."
  details={chat.error?.message ?? null}
  actions={
    <>
      <Button variant="primary" leadingIcon={<RefreshCw size={16} />} onClick={reload}>
        Try again
      </Button>
      <Button onClick={startNew}>New conversation</Button>
    </>
  }
>
  <p>The stored file on the server is unchanged.</p>
</ProblemView>
```

| Prop | Type | Notes |
| --- | --- | --- |
| `label` | `string` | Two words at most: `Error`, `Not found`. Rendered as a `Badge`. |
| `tone` | `BadgeTone` | `danger` by default; `neutral` for a dead end that is not a failure. |
| `title` | `string` | One sentence, in the app's voice, naming what stopped. |
| `children` | `ReactNode` | The body: what happened and what it cost. Keep it to one or two short paragraphs. |
| `actions` | `ReactNode` | The row of `Button`s. The primary action is the thing a person would try first. |
| `details` | `string \| null` | Technical text (message and stack) folded into “What happened”. |

## Surfaces

| Class | Where | Geometry |
| --- | --- | --- |
| `.problem-page` | A crash with no shell left: the outermost boundary, the shell boundary | Whole window, canvas fill, column starting near the top third |
| `.problem-pane` | Inside the shell: chat failures, transcript boundary, 404 | Takes the reading column; the rail and page frame stay |
| `.problem-pane--inset` | Inside a settings section | Same column, no scroll container of its own |
| `.problem-inline` | The sidebar | One sentence and a retry link; the rail has no room for a column |

The column is `--content-max` wide and centred like the transcript, so its left
edge is the same 484px (at 1440) as the composer and the assistant text. The
measure inside it is 54ch, and the title wraps at 24ch so it does not run across
the page.

## Copy rules

- Title: a full sentence, period included, in the passive-free voice of the
  interface. “There is no page at this address.”, not “Oops! Something went
  wrong.”
- Body: say what the reader lost, and say when the answer is nothing — every
  conversation in ChatDS is a Markdown file the server keeps, so that is usually
  the true sentence and the reassuring one.
- Never a middle dot meta string, never an exclamation mark, never an emoji.
- The 404 names the address it received (`#/no-such-page`) in a `<code>` chip and
  offers the two places a person could have meant.

## Accessibility

- The error variants live in a `role="alert"` region, so a crash is announced
  once when it replaces the pane.
- The label is decoration on top of the title for a sighted reader; the title is
  the heading (`h2`), and every surface that can stand alone ships an `h1`.
- The technical text is inside `<details>`, closed by default: it is available,
  not shouted.
- Actions are ordinary `Button`s with their own labels; nothing is conveyed by
  the label's colour.
