// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AttachmentRefDto } from '@shared/api';
import { MessageAttachments } from '../../src/components/MessageAttachments';

function image(id: string, filename: string): AttachmentRefDto {
  return { id, filename, mediaType: 'image/png', kind: 'image', size: 1024, missing: false };
}

const images = [image('a1', 'one.png'), image('a2', 'two.png')];

afterEach(cleanup);

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({
    length: 1,
    item: () => null,
  } as unknown as DOMRectList);
});

describe('image viewer', () => {
  it('opens from a thumbnail, steps through the message images, and closes on Escape', async () => {
    render(<MessageAttachments attachments={images} />);

    const first = screen.getByRole('button', { name: 'Open image one.png' });
    first.focus();
    fireEvent.click(first);

    const dialog = await screen.findByRole('dialog', { name: 'Image 1 of 2: one.png' });
    expect(dialog).toBeTruthy();
    expect(dialog.querySelector('.viewer__image')?.getAttribute('src')).toContain('/a1/content');

    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    await waitFor(() =>
      expect(screen.getByRole('dialog').getAttribute('aria-label')).toBe('Image 2 of 2: two.png'),
    );
    expect(
      screen.getByRole('dialog').querySelector('.viewer__image')?.getAttribute('src'),
    ).toContain('/a2/content');

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(first);
  });

  it('closes from the backdrop and keeps a single image free of arrows', async () => {
    render(<MessageAttachments attachments={[image('b1', 'only.png')]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open image only.png' }));
    const dialog = await screen.findByRole('dialog', { name: 'only.png' });
    expect(screen.queryByRole('button', { name: 'Next image' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Previous image' })).toBeNull();

    fireEvent.mouseDown(dialog);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});
