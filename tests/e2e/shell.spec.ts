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

test('paints a styled frame with no app stylesheet at all', async ({ page }) => {
  // In development the app's stylesheet arrives with the bundle, so the frame
  // in index.html has to paint itself. Empty stylesheets stand in for one that
  // has not landed yet.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.route('**/*.css', (route) => route.fulfill({ status: 200, body: '' }));
  await page.goto('/');

  const geometry = await page.evaluate(() => {
    const box = (selector: string) => {
      const element = document.querySelector(selector);
      if (!element) throw new Error(`missing ${selector}`);
      return element.getBoundingClientRect();
    };
    return {
      sidebar: box('.sidebar').width,
      titlebar: box('.titlebar').height,
      wordmark: box('.sidebar__brand-name').left - box('.sidebar').left,
      note: box('.boot-shell__note').width,
      bodyMargin: getComputedStyle(document.body).marginTop,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
    };
  });

  expect(geometry.sidebar).toBe(288);
  expect(geometry.titlebar).toBe(64);
  expect(geometry.wordmark).toBeCloseTo(20, 0);
  // The note nobody announced yet is clipped, not painted as raw text.
  expect(geometry.note).toBeLessThanOrEqual(1);
  expect(geometry.bodyMargin).toBe('0px');
  expect(geometry.bodyBackground).toBe('rgb(15, 15, 15)');

  // The app must paint the same frame the document left on screen: a wordmark
  // that moves, or a title bar that changes height, is the flicker itself.
  await page.unrouteAll();
  await page.goto('/');
  await page.locator('input[name="username"]').fill(USERNAME);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Where should we begin?')).toBeVisible();

  const after = await page.evaluate(() => {
    const sidebar = document.querySelector('.sidebar')?.getBoundingClientRect();
    const wordmark = document.querySelector('.sidebar__brand-name')?.getBoundingClientRect();
    const titlebar = document.querySelector('.titlebar')?.getBoundingClientRect();
    if (!sidebar || !wordmark || !titlebar) throw new Error('frame not painted');
    return {
      sidebar: sidebar.width,
      titlebar: titlebar.height,
      wordmark: wordmark.left - sidebar.left,
    };
  });

  expect(after.sidebar).toBe(geometry.sidebar);
  expect(after.titlebar).toBe(geometry.titlebar);
  expect(after.wordmark).toBeCloseTo(geometry.wordmark, 0);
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

test('sending keeps the conversation on screen and follows the reply', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 520 });
  await signIn(page);
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await expect(page.getByLabel('Message', { exact: true })).toBeEnabled();

  for (const [index, prompt] of ['First prompt before the slow one.', 'Second prompt.'].entries()) {
    await page.getByLabel('Message', { exact: true }).fill(prompt);
    await page.getByRole('button', { name: 'Send message' }).click();
    await expect(transcript(page).getByText(REPLY)).toHaveCount(index + 1, { timeout: 30_000 });
  }

  const view = transcript(page);
  const turnCount = () => view.locator('[data-client-key]').count();
  const before = await turnCount();
  expect(before).toBe(4);

  await page.getByLabel('Message', { exact: true }).fill('Third prompt, watched closely.');
  await page.getByRole('button', { name: 'Send message' }).click();

  // The transcript used to be emptied for a round trip here, leaving a blank
  // pane with a lone "Responding…"; and a reserved blank viewport used to snap
  // the whole transcript up when the answer settled.
  for (const wait of [50, 120, 250, 500, 900]) {
    await page.waitForTimeout(wait);
    expect(await turnCount()).toBeGreaterThanOrEqual(before + 2);
    await expect(view.getByText('Third prompt, watched closely.')).toBeVisible();
    const distance = await view.evaluate(
      (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
    );
    expect(distance).toBeLessThan(80);
  }

  await expect(view.getByText(REPLY)).toHaveCount(3, { timeout: 30_000 });
  const distance = await view.evaluate(
    (element) => element.scrollHeight - element.scrollTop - element.clientHeight,
  );
  expect(distance).toBeLessThan(80);
});
