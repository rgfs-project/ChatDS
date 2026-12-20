// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import { ProblemView } from '../../src/components/ProblemView';

afterEach(cleanup);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

function Explode(): never {
  throw new Error('boom in the interface');
}

describe('ProblemView', () => {
  it('keeps the technical text folded away until it is asked for', () => {
    render(
      <ProblemView label="Error" title="Something failed." details="Error: boom">
        <p>The stored file is unchanged.</p>
      </ProblemView>,
    );

    expect(screen.getByText('Error')).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Something failed.' })).toBeVisible();
    expect(screen.getByText('The stored file is unchanged.')).toBeVisible();
    const details = screen.getByText('What happened');
    expect(details.closest('details')?.open).toBe(false);
    fireEvent.click(details);
    expect(screen.getByText('Error: boom')).toBeVisible();
  });
});

describe('ErrorBoundary', () => {
  it('replaces a crashed pane with the failure column and offers recovery', () => {
    render(
      <ErrorBoundary level="transcript">
        <Explode />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(
      screen.getByRole('heading', { name: 'These messages could not be displayed.' }),
    ).toBeVisible();
    expect(screen.getByText(/Your stored messages are unchanged\./)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(screen.getByText('What happened')).toBeVisible();
  });

  it('gives the whole window a page with the reload as its primary action', () => {
    render(
      <ErrorBoundary level="shell">
        <Explode />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('heading', { name: 'ChatDS stopped rendering.' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Reload the app' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again without reloading' })).toBeVisible();
    expect(document.querySelector('.problem-page')).toBeTruthy();
  });

  it('ships the message without the stack in a production build', () => {
    vi.stubEnv('DEV', false);
    render(
      <ErrorBoundary level="transcript">
        <Explode />
      </ErrorBoundary>,
    );

    const disclosure = document.querySelector('.problem__details pre');
    expect(disclosure?.textContent ?? '').toContain('boom in the interface');
    expect(disclosure?.textContent ?? '').not.toContain('problem.test.tsx');
    vi.unstubAllEnvs();
  });

  it('keeps the sidebar failure to one line', () => {
    render(
      <ErrorBoundary level="sidebar">
        <Explode />
      </ErrorBoundary>,
    );

    expect(screen.getByText('The chat list failed to load.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeVisible();
    expect(document.querySelector('.problem-page')).toBeNull();
  });
});
