# Sidebar

`src/components/Sidebar.tsx`

The conversation and account rail. It is a fixed-width column inside the app
shell and never participates in document scrolling. The shell is desktop-only:
there is no drawer and no phone layout.

## API

```tsx
<Sidebar collapsed={sidebarCollapsed} onToggleSidebar={toggleSidebar} />
```

| Prop | Type | Notes |
| --- | --- | --- |
| `collapsed` | `boolean` | Rail mode. Narrows the column to 60px; the wordmark, the labels and the conversation list leave, the rows keep their expanded geometry. |
| `onToggleSidebar` | `() => void` | Renders the brand row with the collapse control; also passed down so the toggle works in both states. |

`SidebarContent` is the same content without the `<aside>` wrapper.

## Layout states

### Expanded

- 288px wide (`--sidebar-w`) on the same `--bg` canvas as the chat, with one
  `--divider` hairline down its trailing edge — a seam, not a border: it sits at
  ~1.5:1, where the panel outlines and fields are 3:1. The dock gets the same
  hairline across the rail above the account chip.
- Brand row: the `ChatDS` wordmark links to `#/` (`aria-label="ChatDS home"`) and
  the collapse control sits on the trailing edge. There is no brand mark: the
  wordmark is the brand.
- `New chat` row: bare 18px pencil at stroke 1.8, no icon container, 48px
  min-height, label at `--text-md`.
- `Search` row: same geometry as `New chat`, directly under it, because search is
  a primary action and not a decoration on the list. It opens the search palette
  (see `SearchPalette`); `Cmd`/`Ctrl` + `K` opens it from anywhere in the app,
  and it stays available with no conversations at all.
- Conversation rows directly under the nav, with no section label: the list is
  the only list in the rail, so `Chats` was a heading over one thing.
- Conversation rows are 36px minimum, title in `--text-sm`, relative time in
  `--text-2xs`.

### Geometry

One gutter, one column. The inner padding is 10px, row fills span that gutter,
and every leading glyph starts on the same 21px line: the `New chat` pencil, the
`Search` magnifier, every row-action menu, and the account avatar. Glyphs are all 16px, so labels follow their own glyph and the
`New chat` and `Search` text sit at 50px (16px icon + 13px gap) while the
account name follows its 30px avatar.

On the trailing edge the collapse control is the only button in the brand row,
inset 15px from the sidebar's inner edge.

Every glyph in a row or button is 16px at stroke 1.8, so the nav icons, the
collapse control, the row action icons and the menu icons all draw the same ink
box; only the empty/error illustrations step up to 20-22px and the avatar stays
30px.

Row fills stay inside the gutter, and the dock's divider is the only element
that bleeds edge to edge.

### Collapsed

- 60px wide (`--sidebar-w-collapsed`).
- The rail keeps the expanded geometry: the same 10px inner padding, the same
  36px brand row, the same 36px nav rows and the same dock.
  Every glyph therefore holds the exact row it occupies when expanded (the
  pencil at y=92, the magnifier at y=143, the avatar on the dock line), so the
  toggle reads as a slide instead of a reflow.
- Everything that leaves collapses instead of unmounting: the wordmark, both
  labels and the account name go to zero width and fade, and the conversation
  list keeps its box and fades. That is what keeps the dock and the nav rows
  from moving while the column narrows.
- The wordmark link is `visibility: hidden` while collapsed, so it is not an
  empty focusable target even though it stays mounted for the transition.
- Collapse control, `New chat`, `Search` and the account chip share one vertical
  axis at the rail's centre, 29px from the left edge - the same 20px glyph
  column the expanded rows use. The avatar keeps its 30px size here, so it does
  not shrink when the rail collapses.
- Every icon action keeps an accessible name and `title`.
- Width and label geometry transition with `--duration-slow`, opacity with
  `--duration-base`; reduced motion removes the transitions.

## Conversation row states

- **Rest** – transparent, title in `--text-secondary`.
- **Hover** – `--surface-2` row fill, rename/delete actions fade in.
- **Focus-within** – actions remain visible; the row shows the global focus
  ring on the focused control.
- **Active** – `--surface-2` fill, primary title, `aria-current="page"` on the
  open button.
- **Malformed** – warning icon plus “Needs attention”; rename is unavailable
  because the stored conversation cannot be edited safely. Delete remains.
- **Renaming** – inline input with Save/Cancel icon buttons. Enter submits;
  Escape cancels. A validation error appears below the field and is announced.
- **Deleting** – the shared confirmation modal names the conversation and warns
  that messages and attachments are permanent. The destructive button shows a
  loading state.

## List states

| State | Rendering |
| --- | --- |
| Loading | Five fixed-size skeleton rows; no layout shift. |
| Empty | “No conversations yet.” |
| Error | “Could not load conversations.” plus an in-place **Try again** button, wrapped by the sidebar error boundary. |
| Populated | Native `<ul aria-label="Conversations">`; rows are `<li>` elements. |

## Dock

Below a divider that spans the full sidebar width sits one control: the account
chip. It is a `Menu` trigger, not a set of rows.

- **Chip** – 30px avatar with the username initial, the username, and nothing
  else: no role caption, no chevron, no border, no container. `aria-haspopup="menu"`,
  `aria-expanded` and `aria-controls` carry the affordance for assistive tech.
  Hover and open states use `--surface-2`.
- **Popover** – anchored above the chip, 268px wide, pinned by its bottom edge
  so it never drifts from the chip. It holds two groups — **Settings**, then a
  separated **Sign out** in the danger colour — and does not repeat the account
  identity the chip already shows.
- **Settings** opens `#/settings/profile`. Administration is not a sidebar
  destination: it is a rail group inside that dialog, rendered only for users
  whose role is `admin`.
- **Sign out** ends the session, notifies “Signed out.”, and flips the auth
  state.

## Accessibility

- The rail is an `<aside aria-label="Conversations and account">`; `New chat`
  is the initial focus target.
- The chip is a native button, so it answers to Enter and Space. Settings and
  Sign out are `menuitem`s inside the popover.
- Opening the popover moves focus to its first item; Arrow keys, Home and End
  move, Tab cycles inside, and Escape closes and returns focus to the chip.
  Closing the settings dialog also returns focus to the chip.
- Closing a dialog opened directly by URL falls back to the main heading.
- Relative times are visual metadata; the full ISO timestamp is available in the
  row's `title` where present, and times never replace the conversation title as
  the accessible name.
- No hover-only action is keyboard-inaccessible: `:focus-within` reveals the
  rename/delete controls, and each is a labelled button.
