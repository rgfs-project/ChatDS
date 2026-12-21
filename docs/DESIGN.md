# ChatDS Design Decisions

> This document captures the visual and interaction design direction for ChatDS.
> It synthesizes reference interfaces, technical research, and architectural principles.

---

## Preview

Captured from a running build with a local provider, so the reply text is real
markdown rather than fixture content. Dark is the primary theme; light mirrors the
same geometry.

| | |
|---|---|
| ![Chat, dark](preview/chat-dark.png) | ![Chat, light](preview/chat-light.png) |
| Conversation with a code block and the docked account chip | The same conversation in the light theme |
| ![Settings](preview/settings-dark.png) | ![Administration](preview/admin-dark.png) |
| Settings and administration share one dialog and one set of URLs | An admin section rendered in the same dialog |

---

## 1. Design Philosophy

**Calm, minimal, content-first.** The interface gets out of the way. Nothing competes for attention. The conversation is the hero — everything else is quiet infrastructure.

> "If you want to build an app that is used by everyone you have to keep the UI as simple as possible. Function over form."
> — Analysis of ChatGPT's design system

ChatDS shares this philosophy. Our constraints (self-hosted, privacy-focused, local-first) point to the same conclusion as OpenAI's (billion users, every device): **the interface should disappear, leaving only the conversation.**

---

## 2. Flat Design Principles

### Failure Is Part of the Surface

A failure or a dead end is not a dialog that floats over the app: it is text in
the reading column, at the same left edge, measure and leading as an assistant
message. One shape covers all of them (`ProblemView`): a two-word state label,
a short sentence saying what happened, a second saying what it cost, the actions,
and the stack folded into “What happened”.

- The column starts where the conversation starts — near the top of the reading
  column, never dead centre, and never inside a bordered card.
- The title is a sentence, and it says what stopped: “There is no page at this
  address.”, not “Oops!”. The body names the consequence, usually that nothing
  was lost, because the conversations are files this server keeps.
- The full-window variant (a crash before the shell exists) is the same column
  with a page-sized title; the pane variant keeps the panel title size; the
  sidebar variant collapses to one sentence and a retry.

### No Depth Cues
- **Zero box-shadows** — nothing floats above anything else
- **Zero gradients** — flat, solid colors only
- **Zero borders** — no `1px solid` lines separating elements
- **Zero 3D effects** — no inset, no emboss, no bevel

Depth and hierarchy are communicated **exclusively** through:
- Spacing (margins, padding)
- Subtle background color differences
- Typography (size, weight, color)

### Color Philosophy
- **One accent color**, used sparingly — links, active states, primary actions
- **Greys do the heavy lifting** — hierarchy through lightness, not lines
- **Surfaces whisper, text speaks** — backgrounds are felt, not seen
- Dark theme: near-black background, barely-lighter surfaces
- Light theme: warm off-white, subtle grey lifts

### Reference Points
| Reference | What We Take |
|-----------|-------------|
| **Mistral Le Chat** | Primary reference — ultra-flat, icon rail, message asymmetry |
| **ChatGPT** | Radical simplicity, system fonts, function over form |
| **Arena (LMArena)** | Editorial serif headings, suggestion rows, approachable sidebar |
| **Linear** | Calm productivity aesthetic, attention to detail |
| **Uber** | Geometric confidence, pill buttons, spot illustrations |

---

## 3. Typography

### Font Stack — System Fonts Only

> "The fastest font is the one already installed on the device."
> — ChatGPT architecture analysis

```
-ui-sans-serif: -apple-system-body, ui-sans-serif, -apple-system,
                "system-ui", "Segoe UI", Helvetica, Arial, sans-serif;
-ui-mono: ui-monospace, "SF Mono", "Cascadia Code",
          "Roboto Mono", monospace;
```

- **No webfonts for UI text** — zero font downloads
- SF Pro on Apple, Segoe UI on Windows, Roboto on Android
- Monospace only for code blocks and inline code
- KaTeX fonts load on-demand only when math appears

### Type Scale
One scale, five steps. Nothing in the app is set outside them.

| Use | Token | Size | Weight |
|-----|-------|------|--------|
| Display | `--text-2xl` | 24px | 600 (semibold) |
| Title | `--text-lg` | 17px | 600 |
| Reading text | `--text-md` | 15px | 400 (regular) |
| Chrome | `--text-sm` | 13px | 400-500 |
| Meta | `--text-2xs` | 11px | 400 (mono for code) |

Chrome is every button, row label, input, menu item, nav link and conversation
title: one 13px size, so nothing in the frame reads louder than its neighbour.
Reading text is the conversation itself, the composer and the wordmark.

**Sans-serif only.** No serif display fonts. Technical, timeless, zero fatigue.

---

## 4. Message Design

### Asymmetry Is Intentional

**User messages** are *objects* (you placed them there):
- Right-aligned
- Soft rounded rectangle, barely lighter than background
- No avatar — alignment and color say "this is you"
- No border — background difference is sufficient

**Assistant messages** are *words* (they just appear):
- Left-aligned
- No bubble at all — text sits directly on background
- No avatar — or very subtle one
- Plain text, maximum readability
- The absence of a bubble IS the design

### Meta Information
- "Worked for 5s", "Thought for 12s" — small (11px), muted grey
- Positioned above the message it describes
- No icon, no badge, no background — just text

### Message Actions
- Appear on hover
- Copy, regenerate, thumbs up/down, more
- Subtle grey, brighten on hover
- 32×32px minimum hit area

### No Virtualization
> "Every message in your conversation stays in the DOM."
> — ChatGPT architecture analysis

- Find-in-page (Ctrl+F) must work
- Virtualization carries complexity and accessibility costs
- Optimize for the broad audience, not edge cases

---

## 5. Layout

### Sidebar — Expandable Panel

- 248px open, collapses to a 64px icon rail
- Brand row: wordmark, collapse control
- New chat as the primary row, with a single line icon and no icon container
- Search row under New chat that opens the palette, then a Chats label and large conversation rows with one overflow menu
- Divider above the account chip: avatar and name, opening one popover with Settings and Sign out
- Administration is a gated group inside Settings, never a second top-level destination

### Composer
- Floating at bottom, centered, max-width constrained
- Rounded rectangle, same subtle surface lift as user messages
- No border — background difference is sufficient
- Placeholder whispers: "Send a message..."
- Icons quiet until needed: attach (+), model selector, send
- **The composer is the #1 priority** — every performance decision serves "can you type yet?"

### Transcript
- Independently scrolling (never body scroll)
- Generous vertical gap between messages (~24-32px)
- Max-width constrained for readability (~65-75ch for prose)

---

## 6. Components — Off-the-Shelf

> "Don't reinvent the wheel with components."
> — ChatGPT architecture analysis

| Component | Library | Notes |
|-----------|---------|-------|
| Icons | Lucide | One 16px size at stroke 1.8 inside every row and button; 20-22px only for empty and error illustrations |
| Menus/Popovers | Radix UI | Accessible primitives |
| Composer | ProseMirror or contenteditable | Rich text, not plain textarea |
| Code blocks | CodeMirror 6 or highlight.js | Syntax highlighting + copy |
| Math | KaTeX | With hidden MathML for accessibility |
| Markdown | react-markdown + remark-gfm | Raw HTML disabled, sanitized |

**Principle**: Spend engineering on what makes ChatDS different (privacy, local-first, Markdown storage), not on rebuilding dropdowns.

---

## 7. Motion

### Minimal by Default
> "There are barely any animations, dropdowns open instantly."
> — ChatGPT architecture analysis

| Element | Animation | Reduced Motion |
|---------|----------|----------------|
| Thinking text | Subtle shimmer, 1.4s | Static grey |
| Message appear | Fade, 150-200ms | Instant |
| Dropdown open | Instant or 100ms fade | Instant |
| Button hover | Brightness shift, 100ms | Instant |
| Sidebar toggle | Slide, 200ms | Instant |

- All animations respect `prefers-reduced-motion`
- No bounce, no elastic, no attention-seeking motion
- Things fade, they don't jump

---

## 8. Theme System

### Before-Paint Theme Resolution

> Inline script in `<head>` reads localStorage and applies theme before first paint — zero flash.
> — ChatGPT architecture analysis

```javascript
// Runs before first paint, prevents theme flash
(function() {
  var theme = localStorage.getItem('theme');
  if (theme === 'system' || !theme) {
    theme = window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark' : 'light';
  }
  document.documentElement.classList.add(theme);
  document.documentElement.style.colorScheme = theme;
})();
```

### Semantic Tokens
- CSS custom properties for all colors
- Theme swapping = variable value changes, never component re-renders
- `data-theme="dark"` or `data-theme="light"` on `<html>`

---

## 9. Accessibility

### Math
> KaTeX renders formulas twice: visual version + hidden MathML tree.
> — ChatGPT architecture analysis

ChatDS does not render math. Markdown arrives through `react-markdown` with
`remark-gfm`, so a formula survives as the text the model wrote; there is no
KaTeX pass and no hidden MathML tree. Writing that down matters, because a
formula a screen reader has to spell out character by character is a real gap
for a maths-heavy conversation, not a detail. Closing it means adding a math
plugin plus the double render the reference describes — not something to
approximate with a styled `<span>`.

### WCAG 2.2 AA Requirements
- Color contrast ≥ 4.5:1 for text, ≥ 3:1 for UI components
- All interactive elements keyboard accessible
- Visible focus indicators
- Touch targets ≥ 44×44px
- Screen reader announcements for streaming (polite live region)
- No information conveyed by color alone

---

## 10. Performance as Design

> "The whole boot sequence is organized around one question: can you type yet?"
> — ChatGPT architecture analysis

Design decisions driven by performance:

| Decision | Rationale |
|----------|-----------|
| System fonts | Zero font download time |
| No virtualization | Simpler, find-in-page works |
| One stylesheet | Layers are imported once in order; the build ships a single CSS file, so there is no override sheet to out-cascade and no route-split stylesheet to wait for |
| Theme before paint | No flash, no layout shift — an inline `<head>` script resolves the stored preference before the bundle runs, sets `color-scheme` so the browser's own canvas and controls are themed too, and an inline rule gives `html` the matching background, so a reload never paints the browser's white |
| Memoized messages | Completed messages keep their object identity while a reply streams, so only the live turn re-parses markdown. Measured on a 20-message history: streaming a reply dropped from 159 ms to 87 ms of main-thread task time (92 ms → 26 ms of script) |
| Minimal animations | Less JS, less CPU, faster feel. On send the new turn is pushed to the top of the transcript with a smooth scroll — instant under `prefers-reduced-motion` — and the spacer maths below it keep the view still while the reply streams; a restored reading place cuts back in one frame rather than animating. A dialog is either there or it is not: a settings or admin deep link paints with its panel already open, at full strength, and dismissals still fade out |
| Off-the-shelf components | Battle-tested, accessible, small |
| Typing before history | The composer accepts text the moment it paints; only an in-flight send disables it, and the draft is keyed by conversation so it survives the switch. Loading blocks the send, never the input |
| Frame in the document | `index.html` carries the same shell `BootShell` renders — rail with the wordmark, titlebar, empty main, a screen-reader note — plus a small critical stylesheet, so the first paint after a reload is the app's frame and not a blank page, before a byte of JavaScript or CSS runs. The app's stylesheet normally arrives with the bundle in development; without that copy the frame painted as three lines of raw text in the corner. It claims no identity: no account row, no conversations, no composer, because a signed-out reader must never see a signed-in-looking shell. A test renders the component and compares it to the document, so the two cannot drift |
| A sent turn is followed | Sending a message scrolls to the newest turn and keeps following the reply as it streams, so a slow model writes into a view the reader is already watching. The transcript used to reserve a blank viewport below the sent turn to hold the view still; on a slow answer that left the reply under an empty screen, and the reserved height snapped away the moment the response settled, moving everything the reader was reading. A reader who scrolls up mid-answer takes over: following stops, and "Jump to latest" offers the way back |
| Where the reader was | A reload reopens the transcript where the reader left it, and the anchor is a turn rather than a pixel offset: `scrollTop` means the same place only if the transcript lays out to exactly the same height, which it never does. The turn is named by its place in the transcript, because the id a message carries is a client id until the reload and its stored id afterwards. Held in session storage, so a tab opened tomorrow still starts at the newest turn, and a conversation opened fresh does too |
| Delayed loading states | The transcript skeleton, the "Loading conversation…" note, the sidebar's conversation rows, and the model list note and trigger label all wait 200 ms before they appear, so a fast switch never paints a loading frame that disappears again. An admin section paints its skeleton at once instead, because it only reaches that state with no cached answer to show: an empty panel under the heading is the worse flicker |
| Restored before paint | The open conversation is read from storage into the chat state's initial value, so a reload lands on the conversation rather than flashing the welcome view; a settings or admin section keeps its last answer keyed by path and by session, so reopening one paints its rows in the first frame and refreshes behind them instead of flashing an empty pane; a session check the server never answered is retried behind the boot frame, which paints the app's own rail and titlebar rather than a centred wordmark and never animates, so a reload against a warm server paints only the frame the page already had; it names the wait after 1.2 s and then offers Retry, instead of showing the sign-in form for a sign-out nobody reported |

---

## 11. Locked Design Decisions

These decisions are finalized. **AI company references (Le Chat, ChatGPT) win every time.**

| # | Choice | Decision | Reference |
|---|--------|----------|-----------|
| 1 | Sidebar | **Icon rail**, expandable on demand | Le Chat |
| 2 | Headings | **Sans-serif** throughout | ChatGPT, Le Chat |
| 3 | Empty states | **Simple text** — "Where should we begin?" | ChatGPT, Le Chat |
| 4 | Buttons | **Subtle ghost** — all whisper, send brightens when active | Le Chat, ChatGPT |
| 5 | Background | **Pure flat** — no texture, no grid | Le Chat, ChatGPT |

**The pattern**: Le Chat and ChatGPT are the North Star. Arena is interesting but softer — not for a daily-use tool. Uber's consumer aesthetic is explicitly out.

**Why**: Optimize for daily use, not first impression. A marketing site can afford to be striking. A tool you open 50 times a day needs to be invisible.

---

## 12. What This Design Is NOT

- Not sterile — warmth through typography and spacing
- Not empty — whitespace is intentional, not absent
- Not a wireframe — it's a finished, opinionated aesthetic
- Not trendy — it's timeless, focused on function
- Not complex — simplicity is the feature

---

## 13. Graphite Interface (Implemented)

The shipped interface resolves the earlier tension between the flat-only notes and
the reference-aligned layer in favour of a single, layered system. There is no
override stylesheet: every rule lives where it belongs, and each layer is imported
once, in order, by `src/styles/app.css`.

| Layer | File | Owns |
|---|---|---|
| Tokens | `tokens.css` | Palette, type scale, spacing, radii, motion, elevation |
| Primitives + shell | `base.css` | Reset, buttons, inputs, badges, skeletons, frame, sidebar, auth |
| Chat | `chat.css` | Welcome, transcript, messages, markdown, composer |
| Overlays | `overlays.css` | Drawer, menus, modal dialogs, toasts |
| Admin | `admin.css` | Administration surfaces |
| Responsive | `responsive.css` | Narrow-window layout, reduced motion |

**Palette.** Three fills and one outline colour, in both themes.

The canvas is the whole window — sidebar, chat, dialog bodies — so no seam ever
runs down the page. The card fill is one step off it for the composer, menus,
panels and bubbles. The third value is the state fill, used for a hover, a
selection, a chip and every outline and hairline, so no line introduces a fourth
shade. Dark is graphite; light is cream. Text is one ink plus one muted ink.

| Token | Dark | Light | Where it goes |
|---|---|---|---|
| `--bg` | `#0f0f0f` | `#faf7f0` | The canvas: window, sidebar, chat, dialog body and rail |
| `--surface-1` | `#1b1b1b` | `#fffdf7` | One step off the canvas: composer, menu, popover, panel, bubble |
| `--surface-2` | `#282828` | `#f0ebe1` | The state fill: hover, selection, pressed, chip, switch track |
| `--border` | `= --surface-2` | `= --surface-2` | Every hairline and outline: dividers, panel edges, menus, dialogs, the focused composer |
| `--text-primary` | `#ededed` | `#1b1917` | Reading text and every label |
| `--text-secondary` | `#a8a8a8` | `#5b564e` | Everything quieter: values, row details, group headings, counts |

The accent and the three status tones are the only colours left that are not one
of those values. There are no per-component colours: `--bg-subtle`,
`--panel-surface`, `--panel-hover`, `--user-bubble`, `--surface-3`,
`--border-light`, `--border-regular`, `--border-darker` and `--text-tertiary` are
all gone, so a component asks for one of three fills or for ink and cannot
introduce a shade of its own.

**Radii.** One radius for every box — `.composer`, rows, cards, panels, menus,
dialogs, the palette and code blocks are all `--radius` (10px). Inline chips
(`code`, `kbd`, badges) take `--radius-sm` (6px) because 10px would round them
into lozenges at their height, and circles and pills take `--radius-full`. There
is no size ladder: a big surface and a small one share the same corner.

| Element | Implemented choice |
|---|---|
| Surfaces | One canvas for the window, the sidebar and the chat, divided by a single hairline; raised objects lift exactly one step, panels two, hovers three |
| Sidebar | Brand row with the wordmark, New chat and Search rows with bare 16px line icons, a Chats label and the chat list with one overflow row menu per chat, then the docked account chip that opens a popover with Settings and Sign out; collapses to a 60px icon rail |
| Accent | One system blue (`#0a84ff`, `#0071e3` in light), only for the focus ring, selection, switches, check marks, links and selected rows; primary actions are inverted monochrome |
| Composer | Rounded panel on the raised surface, hairline border, plus / model / circular send that fills the text colour when active |
| Messages | Right-aligned neutral user bubble, assistant text directly on the canvas across a 68ch measure |
| Welcome | Centered heading, subtitle, composer and two starter chips, with the self-hosted footnote below |
| Suggestions | Two starter chips under the welcome composer that fill the input |
| Mobile | Slim header that trades the brand for the current conversation title; the composer and chips are shared with desktop |
| Login | Floating card on the canvas with the monochrome primary action |
| Settings | One dialog, not a page: a rail of account sections (Profile, Preferences, Security) and administration tabs, built like macOS System Settings — rounded inset panels of 40px rows, hairlines inset from the left, the value or control right-aligned and chromeless, no caption under a panel and no second heading over it, a chevron on rows that open a sub-page with a back button in the header, and one right-aligned Cancel/Save bar per form. `#/settings/<section>` and `#/admin/<tab>` are both first-class links, so a reload reopens the same pane |
| Elevation | Layout is flat; only true overlays (menus, modals, toasts) carry shadow |
| Accessibility | Every surface/text pair meets WCAG AA (4.5:1); focus ring, hairline ring on scrolling panes, and reduced-motion fallbacks preserved |

Settings and administration share the same surface: the dialog keeps the
conversation mounted behind it, so opening a section never costs the reader their
place in a transcript. Every pane is a set of groups, and the page title lives in
the dialog header — a section never repeats it as a heading in the body. The
account menu that used to sit at the bottom of the sidebar is gone; its theme
choice became the Preferences pane and its password form became Security, both of
which now have a URL.

Backdrops, `background-clip`, `color-mix`, and `:has()` are the only modern CSS
features relied on; the first two degrade to a flat surface rather than broken
layout, and `:has()` only adds the segmented-control focus ring.

## References

- [Reverse Engineering ChatGPT Web](https://performance.dev/chatgpt) — Technical and design analysis
- Mistral Le Chat — Primary visual reference
- Arena (LMArena) — Editorial minimalism reference
- Linear — Calm productivity aesthetic
- Uber — Geometric flat design reference
