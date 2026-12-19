// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Markdown, safeHref } from '../../src/components/Markdown';
import { ToastProvider } from '../../src/state/toast';

afterEach(cleanup);

function hrefs(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('a')).map(
    (anchor) => anchor.getAttribute('href') ?? '',
  );
}

describe('safeHref', () => {
  it('allows relative, fragment, http(s) and mailto links', () => {
    expect(safeHref('/conversations/1')).toBe('/conversations/1');
    expect(safeHref('#section')).toBe('#section');
    expect(safeHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(safeHref('mailto:person@example.com')).toBe('mailto:person@example.com');
  });

  it('rejects script-capable schemes, including obfuscated ones', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('JaVaScRiPt:alert(1)')).toBeNull();
    expect(safeHref('java\tscript:alert(1)')).toBeNull();
    expect(safeHref(' javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html;base64,PHNjcmlwdD4=')).toBeNull();
    expect(safeHref('vbscript:msgbox(1)')).toBeNull();
    expect(safeHref('file:///etc/passwd')).toBeNull();
    expect(safeHref('')).toBeNull();
    expect(safeHref(null)).toBeNull();
  });
});

describe('Markdown rendering (INV-22)', () => {
  it('never renders script elements or executes raw HTML from a message', () => {
    const content = [
      'before',
      '',
      '<script>window.__xss = 1;</script>',
      '',
      '<b>bold</b>',
      '',
      'after',
    ].join('\n');
    const { container } = render(<Markdown content={content} />);

    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
    expect(container.textContent).toContain('before');
    expect(container.textContent).toContain('after');
  });

  it('drops img tags and their event handlers', () => {
    const content = ['<img src=x onerror="window.__xss = 1">', '', 'text'].join('\n');
    const { container } = render(<Markdown content={content} />);

    expect(container.querySelector('img')).toBeNull();
    expect(container.innerHTML).not.toContain('onerror');
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
  });

  it('renders a javascript: link as inert text', () => {
    const { container } = render(<Markdown content={'[click me](javascript:alert(1))'} />);

    expect(container.textContent).toContain('click me');
    for (const href of hrefs(container)) {
      expect(href.toLowerCase()).not.toContain('javascript:');
      expect(href).not.toBe('');
    }
  });

  it('keeps HTML inside a fenced code block as text', () => {
    const content = ['```html', '<script>alert(1)</script>', '```'].join('\n');
    const { container } = render(
      <ToastProvider>
        <Markdown content={content} />
      </ToastProvider>,
    );

    expect(container.querySelector('script')).toBeNull();
    expect(container.textContent).toContain('<script>alert(1)</script>');
  });

  it('marks external links noopener noreferrer and opens them in a new tab', () => {
    const { container } = render(<Markdown content={'[docs](https://example.com/docs)'} />);
    const anchor = container.querySelector('a');

    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute('href')).toBe('https://example.com/docs');
    expect(anchor?.getAttribute('rel')).toBe('noopener noreferrer');
    expect(anchor?.getAttribute('target')).toBe('_blank');
  });

  it('renders GFM tables inside a labelled scroll container', () => {
    const { container } = render(<Markdown content={'| a | b |\n| - | - |\n| 1 | 2 |'} />);
    const table = container.querySelector('table');
    const wrapper = table?.parentElement;

    expect(table).not.toBeNull();
    expect(wrapper?.getAttribute('role')).toBe('group');
    expect(wrapper?.getAttribute('tabindex')).toBe('0');
  });
});
