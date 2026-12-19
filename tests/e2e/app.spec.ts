import { expect, test, type Page } from '@playwright/test';

const USERNAME = 'e2e-admin';
const PASSWORD = 'e2e-password-123';
const REPLY = 'E2E_MARKER';

async function signIn(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('input[name="username"]').fill(USERNAME);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByText('Where should we begin?')).toBeVisible();
}

function transcript(page: Page) {
  return page.getByRole('region', { name: 'Conversation transcript' });
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Account menu' }).click();
  await page.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}

async function newConversation(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await expect(page.getByLabel('Message', { exact: true })).toBeEnabled();
}

test.describe.configure({ mode: 'serial' });

test('signs in and shows the empty state', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Sign in to ChatDS' })).toBeVisible();
  await signIn(page);
  await expect(page.getByRole('button', { name: 'New chat' }).first()).toBeVisible();
});

test('sends a message, streams a reply, and persists it across a reload', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('Hello from the browser test.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(transcript(page).getByText('Hello from the browser test.')).toBeVisible();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(transcript(page).getByText('Hello from the browser test.')).toBeVisible();
  await expect(transcript(page).getByText(REPLY)).toHaveCount(1);
  await expect(page.getByLabel('Message', { exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Jump to latest' })).toBeHidden();
});

test('reloading during a response resumes the stream without duplicating text', async ({
  page,
}) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('Reload in the middle please.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(page.getByRole('button', { name: 'Stop response' })).toBeVisible();
  await page.waitForTimeout(250);
  await page.reload();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });
  await expect(transcript(page).getByText(REPLY)).toHaveCount(1);
  await expect(transcript(page).getByText('Reload in the middle please.')).toHaveCount(1);
});

test('cancels a response from the composer', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('Please stop this one.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await page.getByRole('button', { name: 'Stop response' }).click();
  await expect(transcript(page).getByText('Cancelled', { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByLabel('Message', { exact: true })).toBeEnabled();
});

test('attaches a text file, sends it, and shows it after a reload', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.locator('input[type="file"]').setInputFiles({
    name: 'e2e-notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('E2E ATTACHMENT BODY'),
  });
  await expect(page.getByText('e2e-notes.txt')).toBeVisible();
  await page.getByLabel('Message', { exact: true }).fill('Read the attachment.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(transcript(page).getByText('e2e-notes.txt')).toBeVisible();
});

test('reaches administration through settings only', async ({ page }) => {
  await signIn(page);
  const sidebar = page.locator('.sidebar');
  await expect(sidebar.getByRole('link', { name: 'Administration' })).toHaveCount(0);
  await openSettings(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('link', { name: 'Users' }).click();
  await expect(page.getByRole('heading', { name: 'Administration' })).toBeVisible();
  await expect(page).toHaveURL(/#\/admin\/users$/);
  await dialog.getByRole('link', { name: 'Providers' }).click();
  await expect(dialog.getByText('Mock provider').first()).toBeVisible();
  await expect(page).toHaveURL(/#\/admin\/providers$/);
});

test('opens settings from the sidebar and survives a reload deep link', async ({ page }) => {
  await signIn(page);
  await openSettings(page);
  const dialog = page.getByRole('dialog');
  await expect(page).toHaveURL(/#\/settings\/profile$/);
  await expect(dialog.getByRole('heading', { name: 'Profile' })).toBeVisible();

  await dialog.getByRole('link', { name: 'Preferences' }).click();
  await expect(page).toHaveURL(/#\/settings\/preferences$/);
  await expect(dialog.getByRole('radio', { name: 'Light' })).toBeVisible();

  await page.reload();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Light' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByText('Where should we begin?')).toBeVisible();
});

test('mobile drawer opens, traps focus, and closes with Escape', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.getByRole('button', { name: /navigation/i }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole('button', { name: 'Close navigation' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('has no horizontal page scroll with a wide code block', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('```\n' + 'x'.repeat(400) + '\n```');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
});

test('filters chats from the sidebar search', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: 'Search chats' }).click();
  const search = page.getByLabel('Search conversations');
  await search.fill('Reload in the middle');
  await expect(page.getByRole('list', { name: 'Conversations' })).toContainText(
    'Reload in the middle please.',
  );
  await search.fill('no-such-chat-xyz');
  await expect(page.getByText('No chats match')).toBeVisible();
});

test('settings dialog returns focus to its trigger and announces filter results', async ({
  page,
}) => {
  await signIn(page);
  const trigger = page.getByRole('button', { name: 'Account menu' });
  await openSettings(page);
  const dialog = page.getByRole('dialog');

  await dialog.getByLabel('Search settings').fill('sec');
  await expect(dialog.getByRole('status')).toHaveText('1 section matches “sec”.');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(page).toHaveURL(/#\/$/);
});

test.describe('touch targets', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('settings rail rows stay at least 44px tall', async ({ page }) => {
    await signIn(page);
    await page.evaluate(() => {
      window.location.hash = '#/settings/profile';
    });
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const heights = await dialog
      .locator('.settings-rail__link')
      .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));

    expect(heights.length).toBeGreaterThan(0);
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
  });
});

test('renames a chat from its row menu', async ({ page }) => {
  await signIn(page);
  const list = page.getByRole('list', { name: 'Conversations' });
  const item = list
    .getByRole('listitem')
    .filter({ hasText: 'Hello from the browser test.' })
    .first();
  await item.hover();
  await item.getByRole('button', { name: /^Actions for/ }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  const input = page.getByLabel(/^Rename /);
  await input.fill('Renamed from the row menu');
  await page.getByRole('button', { name: 'Save title' }).click();
  await expect(list).toContainText('Renamed from the row menu');
});

test('signing out of settings leaves the chat URL for the next sign-in', async ({ page }) => {
  await signIn(page);
  await page.evaluate(() => {
    window.location.hash = '#/settings/security';
  });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await dialog.getByRole('link', { name: 'Profile', exact: true }).click();
  await dialog.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in to ChatDS' })).toBeVisible();
  await expect(page).toHaveURL(/#\/$/);

  await signIn(page);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('Where should we begin?')).toBeVisible();
});

test('the chat search toggle only references its field while open', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('Search toggle probe.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });

  const toggle = page.locator('#app-sidebar').getByRole('button', { name: 'Search chats' });
  await expect(toggle).not.toHaveAttribute('aria-controls');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-controls', 'sidebar-search');
  await expect(page.locator('#sidebar-search')).toBeVisible();
});

test('pressing New chat does not create empty conversations', async ({ page }) => {
  await signIn(page);
  const count = () =>
    page.evaluate(async () => {
      const response = await fetch('/api/conversations', { credentials: 'include' });
      const payload = (await response.json()) as { conversations: unknown[] };
      return payload.conversations.length;
    });

  const before = await count();
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await expect(page.getByText('Where should we begin?')).toBeVisible();
  await page.getByRole('button', { name: 'New chat' }).first().click();
  await expect(page.getByText('Where should we begin?')).toBeVisible();

  expect(await count()).toBe(before);
});
