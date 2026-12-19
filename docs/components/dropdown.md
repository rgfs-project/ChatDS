# Dropdown menu

`src/components/ui/Menu.tsx`

Portal-rendered popover menu for the model selector, the account chip and the
conversation row actions. One presentation only: a floating panel anchored to
its trigger.

## API

```tsx
<Menu
  label="Theme"
  align="start"
  items={[
    {
      id: 'light',
      label: 'Light',
      icon: <Sun size={16} aria-hidden="true" />,
      checked: preference === 'light',
      onSelect: () => setPreference('light'),
    },
    {
      id: 'dark',
      label: 'Dark',
      checked: preference === 'dark',
      onSelect: () => setPreference('dark'),
    },
  ]}
  trigger={<><Sun size={17} aria-hidden="true" /><span>Theme</span></>}
/>
```

| Prop | Type | Default | Notes |
| --- | --- | --- | --- |
| `label` | `string` | – | Accessible name for the trigger and, by default, the panel. |
| `trigger` | `ReactNode` | – | Visual content of the trigger button. |
| `items` | `MenuItem[]` | – | See below. |
| `align` | `'start' \| 'end'` | `'start'` | Preferred horizontal alignment on desktop. |
| `triggerClassName` | `string` | – | Extra trigger classes. |
| `panelClassName` | `string` | – | Extra panel classes. |
| `panelWidth` | `number` | `380` | Preferred panel width, clamped to the viewport. |
| `header` | `ReactNode` | – | Pinned block above the items, outside the scroller. |
| `triggerRef` | `RefObject<HTMLButtonElement \| null>` | – | Lets the owner move focus back to the trigger later. |
| `disabled` | `boolean` | `false` | Disables the trigger. |

### `MenuItem`

| Field | Type | Notes |
| --- | --- | --- |
| `id` | `string` | Stable React key. |
| `label` | `string` | Visible and accessible item name. |
| `meta` | `string` | Optional second line (for example context size or provider). |
| `icon` | `ReactNode` | Optional decorative icon. |
| `group` | `string` | Items with the same group are rendered together, separated from the previous group by a hairline. The value doubles as the heading text. |
| `groupLabel` | `string` | Heading text for that group; pass `''` for a divider with no heading. |
| `groupHint` | `string` | Optional right-aligned hint on the group heading. |
| `checked` | `boolean` | Turns the group into a radio menu; adds a check and `aria-checked`. |
| `disabled` | `boolean` | Native disabled; skipped by keyboard navigation. |
| `danger` | `boolean` | Danger colour and hover tint. |
| `onSelect` | `() => void` | Called before the menu closes. |

If any item in a group has `checked` defined, items in that group use
`role="menuitemradio"`; otherwise they use `role="menuitem"`.

## States

- **Closed** – only the trigger is rendered. It exposes
  `aria-haspopup="menu"` and `aria-expanded="false"`.
- **Open** – trigger sets `aria-expanded="true"` and `aria-controls`; the panel
  is positioned in a portal, anchors by its bottom edge when it opens above the
  trigger (so a short panel stays next to it), and is clamped to an 8px viewport
  gutter. It scrolls internally with a capped height.
- **Hover** – menu items step to `--surface-3`; checked items use accent-soft.
- **Focus-visible** – the global 2px ring on the trigger; menu items use the
  same ring inset by 2px so it is never clipped by the scrolling panel.
- **Selected / checked** – `--accent-soft` background, accent check icon, and
  `aria-checked="true"`.
- **Disabled** – 45% opacity, native disabled, skipped by arrow navigation.
- **Danger** – danger text/icon; hover uses `--danger-soft`.
- **Closing** – selection or dismissal closes immediately; focus returns to the
  trigger unless the menu was closed by an outside pointer press.

## Keyboard

| Key | Behaviour |
| --- | --- |
| `Enter` / `Space` on trigger | Toggles the menu. |
| `ArrowDown` on closed trigger | Opens the menu and focuses the first item. |
| `ArrowDown` / `ArrowUp` | Moves to the next/previous enabled item, wrapping. |
| `Home` / `End` | Moves to the first/last enabled item. |
| `Enter` / `Space` on item | Activates `onSelect` and closes. |
| `Escape` | Closes and returns focus to the trigger. |
| `Tab` / `Shift+Tab` | Cycles within the menu instead of leaving it. |

On open, focus moves to the checked item if present, otherwise the first
enabled item. Outside pointer-down closes without stealing focus back.

## Accessibility notes

- The trigger is a native `<button>`; the panel has `role="menu"` and a
  labelled accessible name.
- The menu never contains a nested interactive control. For arbitrary content,
  use `Modal` instead.
- Menu item metadata is supplementary; the action name remains the first text
  in the item and is what screen readers announce.
- The model selector uses group headings by provider and marks stale,
  unavailable, or non-vision models with text in `meta` as well as styling.
