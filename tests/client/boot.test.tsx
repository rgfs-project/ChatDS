// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { AuthProvider } from '../../src/state/auth';
import { BootScreen } from '../../src/components/BootScreen';
import { BootShell } from '../../src/components/BootShell';

/** Structure, text and attributes of a subtree: what a paint would show. */
function shape(node: Element | null): string {
  if (!node) return 'none';
  const attributes = [...node.attributes]
    .filter((attribute) => attribute.name !== 'class')
    .map((attribute) => `${attribute.name}=${attribute.value}`)
    .sort()
    .join(';');
  const own = [...node.childNodes]
    .filter((child) => child.nodeType === 3)
    .map((child) => (child.textContent ?? '').trim())
    .filter(Boolean)
    .join(' ');
  const children = [...node.children].map(shape).join(',');
  return `${node.tagName.toLowerCase()}.${node.getAttribute('class') ?? ''}[${own}]{${attributes}}(${children})`;
}

function staticShell(): Element | null {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const document_ = new DOMParser().parseFromString(html, 'text/html');
  return document_.getElementById('root')?.firstElementChild ?? null;
}

function renderedShell(): Element {
  const container = window.document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<BootShell />);
  const shell = container.firstElementChild;
  if (!shell) throw new Error('BootShell rendered nothing');
  return shell;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the boot frame', () => {
  it('paints the frame the document already showed', () => {
    // index.html carries the same shell so the first paint is the app, not a
    // blank page. The two copies drift silently; this is what notices.
    expect(shape(staticShell())).toBe(shape(renderedShell()));
  });

  it('styles the frame from the document, with values that match the tokens', () => {
    // In development the app's stylesheet arrives with the bundle, so the
    // document's own rules are all that paint the first frame. They are a copy
    // of the design, and this is what stops the copy drifting.
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const inline = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1];
    expect(inline).toBeTruthy();
    const css = inline ?? '';
    const tokens = readFileSync(resolve(process.cwd(), 'src/styles/tokens.css'), 'utf8');

    // Values are read straight out of tokens.css: the copy is only honest if
    // it is the same number.
    const block = (header: string): string => {
      const from = tokens.indexOf(header);
      if (from < 0) throw new Error(`no ${header} block in tokens.css`);
      return tokens.slice(from + header.length, tokens.indexOf('}', from));
    };
    const root = block(':root {');
    const dark = block(":root[data-theme='dark'] {");
    const light = block(":root[data-theme='light'] {");
    const value = (source: string, name: string): string => {
      // Line-at-a-time, so the test does not have to know about escaping.
      const entry = `--${name}:`;
      const line = source
        .split('\n')
        .map((row) => row.trim())
        .find((row) => row.startsWith(entry));
      if (!line) throw new Error(`no ${name} in tokens.css`);
      return line.slice(entry.length, line.endsWith(';') ? -1 : undefined).trim();
    };

    expect(css).toContain(`width: ${value(root, 'sidebar-w')};`);
    expect(css).toContain(`height: ${value(root, 'titlebar-h')};`);
    expect(css).toContain(`background: ${value(dark, 'bg')};`);
    expect(css).toContain(`--boot-bg: ${value(light, 'bg')};`);
    expect(css).toContain(`--boot-border: ${value(dark, 'surface-2')};`);
    expect(css).toContain(`--boot-border: ${value(light, 'surface-2')};`);
    expect(css).toContain(`--boot-text: ${value(dark, 'text-primary')};`);
    expect(css).toContain(`--boot-text-dim: ${value(light, 'text-secondary')};`);

    // Every class the shell uses must have a rule: one missing rule is a line
    // of black-on-black text in the corner.
    for (const className of [
      'app-shell',
      'app-body',
      'sidebar',
      'sidebar__inner',
      'sidebar__brand',
      'sidebar__brand-link',
      'sidebar__brand-name',
      'sidebar__brand-actions',
      'boot-shell__spacer',
      'app-main',
      'titlebar',
      'titlebar__title',
      'boot-shell__body',
      'boot-shell__note',
      'sr-only',
    ]) {
      expect(css, className).toContain(`.${className} {`);
    }
  });

  it('tells the browser which canvas to paint before any CSS arrives', () => {
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');

    // The attribute needs the stylesheet; color-scheme is what paints the
    // canvas and the browser's own controls before the stylesheet lands.
    expect(html).toMatch(/document\.documentElement\.style\.colorScheme\s*=/);
  });

  it('keeps the wait quiet, then names it, then offers the way out', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );

    render(
      <AuthProvider>
        <BootScreen />
      </AuthProvider>,
    );

    // Nothing is claimed while the answer may still be instant.
    expect(screen.getByRole('status')).toHaveClass('sr-only');
    expect(screen.getByRole('status')).toHaveTextContent('Loading ChatDS…');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_300);
    });

    expect(screen.getByRole('status')).toHaveTextContent('Waiting for the server…');
    expect(screen.getByRole('status')).not.toHaveClass('sr-only');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(8_000);
    });
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });
});
