import { expect, test, type Page } from '@playwright/test';

const USERNAME = 'e2e-admin';
const PASSWORD = 'e2e-password-123';
const REPLY = 'E2E_MARKER';

function transcript(page: Page) {
  return page.getByRole('region', { name: 'Conversation transcript' });
}

function savedAnchor(page: Page): Promise<string | null> {
  return page.evaluate(() => {
    const key = Object.keys(window.sessionStorage).find((name) =>
      name.startsWith('chatds.scroll:'),
    );
    return key ? window.sessionStorage.getItem(key) : null;
  });
}

async function settledScrollTop(page: Page, view: ReturnType<typeof transcript>): Promise<number> {
  let previous = -1;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const current = await view.evaluate((element) => element.scrollTop);
    if (current === previous && current > 0) return current;
    previous = current;
    await page.waitForTimeout(100);
  }
  return previous;
}

async function signIn(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('input[name="username"]').fill(USERNAME);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Where should we begin?')).toBeVisible();
}

/**
 * A reload must never show a blank page: the frame is in the document, so it
 * paints before the bundle runs. Blocking the bundle is the closest a test gets
 * to a cold reload on a slow machine.
 */
test('paints the app frame before the bundle runs', async ({ page }) => {
  await page.route('**/assets/*.js', (route) => route.abort());
  await page.goto('/');

  const shell = page.locator('.app-shell--boot');
  await expect(shell).toBeVisible();
  await expect(shell).toHaveAttribute('aria-busy', 'true');

  // The wordmark sits in the rail, not centred on an empty page: the frame
  // looks like the app, only without its content.
  await expect(page.locator('.sidebar__brand-name')).toHaveText('ChatDS');
  const brand = await page.locator('.sidebar__brand-name').boundingBox();
  expect(brand).not.toBeNull();
  expect(brand!.x).toBeLessThan(320);

  await expect(page.locator('.titlebar__title')).toHaveText('ChatDS');
  await expect(page.getByRole('status')).toHaveText('Loading ChatDS…');
});

test('paints the theme canvas before the stylesheet arrives', async ({ page }) => {
  // Empty stylesheets stand in for stylesheets that have not arrived yet: the
  // paint below must come from the inline style alone.
  await page.route('**/*.css', (route) => route.fulfill({ status: 200, body: '' }));
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');

  const linkedRules = await page.evaluate(() =>
    [...document.styleSheets]
      .filter((sheet) => sheet.href)
      .reduce((total, sheet) => total + sheet.cssRules.length, 0),
  );
  expect(linkedRules).toBe(0);

  // A white flash here is the reload flicker the recordings show.
  const background = await page.evaluate(
    () => getComputedStyle(document.documentElement).backgroundColor,
  );
  expect(background).toBe('rgb(15, 15, 15)');
  const scheme = await page.evaluate(() => document.documentElement.style.colorScheme);
  expect(scheme).toBe('dark');
});

test('keeps the reader where they were across a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 360 });
  await signIn(page);
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await expect(page.getByLabel('Message', { exact: true })).toBeEnabled();

  for (const [index, prompt] of [
    'First long prompt from the browser test.',
    'Second prompt.',
  ].entries()) {
    await page.getByLabel('Message', { exact: true }).fill(prompt);
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(transcript(page).getByText(REPLY)).toHaveCount(index + 1, { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();
  }

  const view = transcript(page);
  const bottom = () => view.evaluate((element) => element.scrollHeight - element.clientHeight);
  await view.focus();
  await page.keyboard.press('PageUp');
  await expect
    .poll(() => view.evaluate((element) => element.scrollTop))
    .toBeLessThan(await bottom());
  // PageUp scrolls smoothly, so wait for the position to stop moving before
  // reading it; the anchor is written from the same scroll events.
  const saved = await settledScrollTop(page, view);
  expect(saved).toBeGreaterThan(0);
  expect(await savedAnchor(page)).not.toBeNull();

  await page.reload();
  await expect(transcript(page).getByText(REPLY)).toHaveCount(2, { timeout: 30_000 });
  await expect
    .poll(() => transcript(page).evaluate((element) => element.scrollTop), { timeout: 10_000 })
    .toBeGreaterThan(saved - 24);
  const restored = await transcript(page).evaluate((element) => element.scrollTop);
  expect(Math.abs(restored - saved)).toBeLessThan(24);
  // Reading mid-transcript: the newest turn is off screen, so the app offers
  // the way back rather than pretending the reader is at the bottom.
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeVisible();
});
