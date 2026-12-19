// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Modal } from '../../src/components/ui/Modal';

/**
 * jsdom has no layout, so every element reports zero client rects. Pretend
 * elements are visible so the focus trap's visibility filter keeps them.
 */
afterEach(cleanup);

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({
    length: 1,
    item: () => null,
  } as unknown as DOMRectList);
});

function Harness() {
  const [open, setOpen] = useState(false);

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open settings
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Settings"
        description="Preferences for this account"
        footer={
          <button type="button" onClick={() => setOpen(false)}>
            Save
          </button>
        }
      >
        <button type="button">First</button>
        <button type="button">Second</button>
      </Modal>
    </div>
  );
}

describe('overlay focus management (INV-30)', () => {
  it('moves focus into the dialog, traps Tab, and restores focus on close', async () => {
    render(<Harness />);
    const trigger = screen.getByRole('button', { name: 'Open settings' });
    trigger.focus();

    fireEvent.click(trigger);

    const dialog = await screen.findByRole('dialog');
    const close = screen.getByRole('button', { name: 'Close dialog' });
    const save = screen.getByRole('button', { name: 'Save' });

    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(document.activeElement).toBe(close);

    // Tab from the last focusable wraps to the first.
    save.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(close);

    // Shift+Tab from the first wraps to the last.
    close.focus();
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(save);

    // Escape closes and hands focus back to the trigger.
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  });

  it('labels the dialog from its title and description', async () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Open settings' }));

    const dialog = await screen.findByRole('dialog');
    const labelId = dialog.getAttribute('aria-labelledby');
    const descriptionId = dialog.getAttribute('aria-describedby');

    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(labelId ?? '')?.textContent).toBe('Settings');
    expect(document.getElementById(descriptionId ?? '')?.textContent).toBe(
      'Preferences for this account',
    );
  });
});
