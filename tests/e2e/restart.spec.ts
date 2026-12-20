import { expect, test, type Page } from '@playwright/test';

const USERNAME = 'e2e-admin';
const PASSWORD = 'e2e-password-123';

async function signIn(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('input[name="username"]').fill(USERNAME);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Where should we begin?')).toBeVisible();
}

/**
 * A dev server restarting under a reload, a laptop waking, a proxy in between:
 * the session check gets no answer. That is not a sign-out, so the boot screen
 * has to hold the window and say what it is waiting for. Recorded from the page
 * itself, across the reload, so a single painted frame cannot slip by.
 */
test('a server that does not answer never paints the sign-in form', async ({ page }) => {
  await signIn(page);

  await page.addInitScript(() => {
    const painted: string[] = [];
    (window as unknown as { __painted: string[] }).__painted = painted;
    const sample = (): void => {
      const text = document.body ? document.body.innerText : '';
      if (text.includes('Sign in to ChatDS')) painted.push('sign-in');
      if (text.includes('Could not reach the server')) painted.push('unreachable-banner');
      if (text.includes('Waiting for the server')) painted.push('waiting');
      window.requestAnimationFrame(sample);
    };
    window.requestAnimationFrame(sample);
  });

  await page.route('**/api/auth/session', (route) => route.abort('failed'));
  await page.reload();

  // The app's own frame stays, and names the wait instead of handing over to
  // the form; the rail and title bar never move.
  await expect(page.locator('.app-shell--boot')).toBeVisible();
  await expect(page.locator('.boot-shell__note')).toHaveText('Waiting for the server…');
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Sign in to ChatDS' })).toHaveCount(0);

  // Nothing on that frame animates: a slow boot must not pulse.
  const animation = await page
    .locator('.app-shell--boot')
    .evaluate((element) => getComputedStyle(element).animationName);
  expect(animation).toBe('none');

  // The cookie was never in question: the next retry lands in the same window.
  await page.unroute('**/api/auth/session');
  await expect(page.getByText('Where should we begin?')).toBeVisible({ timeout: 15_000 });

  const painted = await page.evaluate(
    () => (window as unknown as { __painted: string[] }).__painted ?? [],
  );
  expect(painted).toContain('waiting');
  expect(painted).not.toContain('sign-in');
  expect(painted).not.toContain('unreachable-banner');
});
