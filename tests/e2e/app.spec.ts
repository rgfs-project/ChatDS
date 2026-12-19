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

test('opens the admin section for an admin', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Administration' }).click();
  await expect(page.getByRole('heading', { name: 'Administration' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Users' })).toBeVisible();
  await page.getByRole('link', { name: 'Providers' }).click();
  await expect(page.getByText('Mock provider').first()).toBeVisible();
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
