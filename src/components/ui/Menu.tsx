import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode, RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Check, X } from 'lucide-react';
import { cx } from '../../lib/cn';
import { useFocusTrap } from '../../lib/useFocusTrap';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { IconButton } from './Button';

export interface MenuItem {
  id: string;
  label: string;
  meta?: string;
  icon?: ReactNode;
  group?: string;
  groupLabel?: string;
  groupHint?: string;
  checked?: boolean;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

export interface MenuProps {
  label: string;
  trigger: ReactNode;
  items: MenuItem[];
  align?: 'start' | 'end';
  triggerClassName?: string;
  panelClassName?: string;
  panelWidth?: number;
  sheetTitle?: string;
  disabled?: boolean;
  header?: ReactNode;
  triggerRef?: RefObject<HTMLButtonElement | null>;
}

interface Coordinates {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

function focusableItems(panel: HTMLElement | null): HTMLButtonElement[] {
  if (!panel) return [];
  return Array.from(
    panel.querySelectorAll<HTMLButtonElement>('[data-menuitem="true"]:not([disabled])'),
  );
}

/**
 * Accessible popover menu.
 *
 * Desktop: fixed, portal-rendered panel anchored to the trigger.
 * Below 768px: bottom sheet with a scrim and focus trap.
 * Keyboard: Arrow keys / Home / End move, Enter/Space select, Escape closes and
 * returns focus to the trigger, Tab cycles inside the menu.
 */
export function Menu({
  label,
  trigger,
  items,
  align = 'start',
  triggerClassName,
  panelClassName,
  panelWidth = 380,
  sheetTitle,
  disabled = false,
  header,
  triggerRef: externalTriggerRef,
}: MenuProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const setTriggerRef = useCallback(
    (node: HTMLButtonElement | null) => {
      triggerRef.current = node;
      if (externalTriggerRef) externalTriggerRef.current = node;
    },
    [externalTriggerRef],
  );
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<Coordinates | null>(null);
  const isMobile = useMediaQuery('(max-width: 767px)');

  const close = useCallback((restoreFocus = true) => {
    setOpen(false);
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus());
    }
  }, []);

  useFocusTrap(panelRef, open && isMobile, () => close());

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(panelWidth, viewportWidth - 16);
    const below = viewportHeight - rect.bottom - 12;
    const above = rect.top - 12;
    const placeBelow = below >= 240 || below >= above;
    const maxHeight = Math.max(180, Math.min(480, placeBelow ? below : above));
    let left = align === 'end' ? rect.right - width : rect.left;
    left = Math.min(Math.max(8, left), Math.max(8, viewportWidth - width - 8));
    const top = placeBelow ? Math.min(rect.bottom + 6, viewportHeight - maxHeight - 8) : undefined;
    const bottom = placeBelow ? undefined : Math.max(8, viewportHeight - rect.top + 6);
    setCoords({ top, bottom, left, width, maxHeight });
  }, [align, panelWidth]);

  useLayoutEffect(() => {
    if (!open || isMobile) return;
    updatePosition();
  }, [open, isMobile, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onWindowChange = () => {
      if (!isMobile) updatePosition();
    };
    window.addEventListener('resize', onWindowChange);
    window.addEventListener('scroll', onWindowChange, true);
    window.visualViewport?.addEventListener('resize', onWindowChange);
    return () => {
      window.removeEventListener('resize', onWindowChange);
      window.removeEventListener('scroll', onWindowChange, true);
      window.visualViewport?.removeEventListener('resize', onWindowChange);
    };
  }, [open, isMobile, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      const panel = panelRef.current;
      const selected = panel?.querySelector<HTMLButtonElement>(
        '[data-menuitem="true"][aria-checked="true"]:not([disabled])',
      );
      (selected ?? focusableItems(panel)[0])?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close(false);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open, close]);

  const groups = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, { label: string; hint?: string; items: MenuItem[] }>();
    for (const item of items) {
      const key = item.group ?? '';
      let group = map.get(key);
      if (!group) {
        group = { label: item.groupLabel ?? item.group ?? '', hint: item.groupHint, items: [] };
        map.set(key, group);
        order.push(key);
      }
      group.items.push(item);
    }
    return order
      .map((key) => map.get(key))
      .filter((group): group is NonNullable<typeof group> => Boolean(group));
  }, [items]);

  const onPanelKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const nodes = focusableItems(panelRef.current);
    if (nodes.length === 0) return;
    const active = document.activeElement;
    const index = nodes.findIndex((node) => node === active);

    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const next = event.shiftKey
        ? nodes[(index <= 0 ? nodes.length : index) - 1]
        : nodes[(index + 1) % nodes.length];
      next?.focus();
      return;
    }
    if (
      event.key === 'ArrowDown' ||
      event.key === 'ArrowUp' ||
      event.key === 'Home' ||
      event.key === 'End'
    ) {
      event.preventDefault();
      let nextIndex = 0;
      if (event.key === 'End') nextIndex = nodes.length - 1;
      else if (event.key === 'ArrowDown') nextIndex = index < 0 ? 0 : (index + 1) % nodes.length;
      else if (event.key === 'ArrowUp') nextIndex = index <= 0 ? nodes.length - 1 : index - 1;
      nodes[nextIndex]?.focus();
    }
  };

  const triggerButton = (
    <button
      ref={setTriggerRef}
      type="button"
      className={cx('menu-trigger', triggerClassName)}
      aria-label={label}
      aria-haspopup="menu"
      aria-expanded={open}
      aria-controls={open ? panelId : undefined}
      disabled={disabled}
      onClick={() => {
        if (disabled) return;
        if (!open) updatePosition();
        setOpen((value) => !value);
      }}
      onKeyDown={(event) => {
        if (disabled) return;
        if (event.key === 'ArrowDown' && !open) {
          event.preventDefault();
          updatePosition();
          setOpen(true);
        }
      }}
    >
      {trigger}
    </button>
  );

  const panel = open ? (
    <div
      ref={panelRef}
      id={panelId}
      className={cx(
        'menu-panel',
        isMobile ? 'menu-panel--sheet' : 'menu-panel--floating',
        panelClassName,
      )}
      role="menu"
      aria-label={sheetTitle ?? label}
      tabIndex={-1}
      style={
        isMobile || !coords
          ? undefined
          : {
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
            }
      }
      onKeyDown={onPanelKeyDown}
    >
      {isMobile ? (
        <div className="menu-sheet__bar">
          <span className="menu-sheet__title">{sheetTitle ?? label}</span>
          <IconButton label="Close menu" size="sm" onClick={() => close()}>
            <X size={18} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
      {header ? <div className="menu-panel__header">{header}</div> : null}
      <div className="menu-panel__scroll">
        {groups.length === 0 ? <p className="menu-empty">No options</p> : null}
        {groups.map((group, groupIndex) => {
          const headingId = `${panelId}-group-${groupIndex}`;
          return (
            <div
              key={group.label || `group-${groupIndex}`}
              className="menu-group"
              role="group"
              aria-labelledby={group.label ? headingId : undefined}
            >
              {group.label ? (
                <div className="menu-group__heading" id={headingId}>
                  <span>{group.label}</span>
                  {group.hint ? <span className="menu-group__hint">{group.hint}</span> : null}
                </div>
              ) : null}
              {group.items.map((item) => {
                const radio = item.checked !== undefined;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-menuitem="true"
                    role={radio ? 'menuitemradio' : 'menuitem'}
                    aria-checked={radio ? item.checked : undefined}
                    aria-disabled={item.disabled ? true : undefined}
                    disabled={item.disabled}
                    className={cx(
                      'menu-item',
                      item.danger && 'menu-item--danger',
                      radio && item.checked && 'is-checked',
                    )}
                    onClick={() => {
                      if (item.disabled) return;
                      item.onSelect();
                      close();
                    }}
                  >
                    {item.icon ? (
                      <span className="menu-item__icon" aria-hidden="true">
                        {item.icon}
                      </span>
                    ) : null}
                    <span className="menu-item__text">
                      <span className="menu-item__label">{item.label}</span>
                      {item.meta ? <span className="menu-item__meta">{item.meta}</span> : null}
                    </span>
                    {radio && item.checked ? (
                      <Check
                        className="menu-item__check"
                        size={16}
                        strokeWidth={2}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <>
      {triggerButton}
      {open && typeof document !== 'undefined'
        ? createPortal(
            <>
              {isMobile ? (
                <div className="menu-scrim" aria-hidden="true" onClick={() => close(false)} />
              ) : null}
              {panel}
            </>,
            document.body,
          )
        : null}
    </>
  );
}
