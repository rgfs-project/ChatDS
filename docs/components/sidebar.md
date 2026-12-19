# Sidebar

`src/components/Sidebar.tsx`

The conversation and account navigation rail. It is fixed within the app shell
and never participates in document scrolling.

## API

```tsx
<Sidebar collapsed={sidebarCollapsed} onNavigate={closeMobileDrawer} />
```

| Prop | Type | Notes |
| --- | --- | --- |
| `collapsed` | `boolean` | Desktop rail mode. Hides labels and the conversation list. |
| `onNavigate` | `() => void` | Called after a conversation link or settings link is activated; used to close the mobile drawer. |
| `onToggleSidebar` | `() => void` | Desktop only; renders the brand row with the collapse control. |

`SidebarContent` is the same content without the `<aside>` wrapper; the mobile
shell reuses it inside a focus-trapped drawer.

## Layout states

### Expanded (desktop, ≥768px)

- 288px wide (`--sidebar-w`), `--bg-subtle`.
- “New chat” action, Search, optional Administration link for admins, then a
  scrollable conversation list.
- Rows are 40px high with 15px labels; conversation rows are 38px.
- Conversation title truncates with an ellipsis but keeps the full title in its
  `title` attribute.

### Collapsed (desktop)

- 60px wide (`--sidebar-w-collapsed`).
- Shows the New chat icon, Search, the admin shield (admins), and the docked
  avatar with Settings and Sign out. All labels and the conversation list are
  hidden.
- Every icon action retains an accessible name and title.
- Width transitions with `--duration-slow`; reduced motion removes the
  transition.

### Mobile drawer (<768px)

- The shell renders the same content in a modal drawer with a scrim.
- Opening traps focus and makes the background inert; Escape, the backdrop, or
  activating a destination closes it.
- Focus returns to the sidebar toggle. The body remains locked while open.
- Touch targets are at least 44×44px and the drawer respects safe-area insets.

## Conversation row states

- **Rest** – transparent, title in `--text-secondary`, relative update time.
- **Hover** – `--surface-2` row fill, rename/delete actions fade in.
- **Focus-within** – actions remain visible; the row shows the global focus
  ring on the focused control.
- **Active** – `--accent-soft` fill, primary title, `aria-current="page"` on the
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

The bottom of the rail holds three things and no popover menu:

- **Identity** – avatar with the username initial, the username, and the role
  caption. Not interactive; it names the account the dock acts on.
- **Settings** – a link to `#/settings/profile` that opens the shared settings
  and administration dialog. Marked `aria-current="page"` while an account
  section is open.
- **Sign out** – ends the session, notifies “Signed out.”, and flips the auth
  state. It is the only dock row that changes colour on hover.

The avatar and the icon rows share a 30px gutter so every dock label starts on
one vertical line.

## Accessibility

- The rail is an `<aside aria-label="Conversations and account">`.
- Settings, Administration, and Sign out are reachable by keyboard; the dock
  exposes Settings as a link, so it answers to Enter, not Space.
- Closing the settings dialog returns focus to the Settings link that opened it,
  and only falls back to the main heading when the dialog was reached by URL.
- The admin destination is inside `<nav aria-label="Primary">`.
- The New conversation button is the initial focus target when the mobile
  drawer opens.
- Relative times are visual metadata; the full ISO timestamp is available in
  the row's `title` where present, and times never replace the conversation
  title as the accessible name.
- No hover-only action is keyboard-inaccessible: `:focus-within` reveals the
  rename/delete controls, and each is a labelled button.
