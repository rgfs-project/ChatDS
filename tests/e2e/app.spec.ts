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

async function glyphGeometry(page: Page) {
  const read = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((element) => {
        const box = element.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2, size: box.width };
      });
  return {
    toggle: await read('.sidebar .sidebar__collapse svg'),
    newChat: await read('.sidebar__new svg'),
    search: await read('.sidebar__search svg'),
    avatar: await read('.sidebar .avatar'),
    newChatRow: await page
      .locator('.sidebar__new')
      .evaluate((element) => element.getBoundingClientRect().height),
  };
}

test('the rail holds every glyph on the row it occupies when expanded', async ({ page }) => {
  await signIn(page);
  const expanded = await glyphGeometry(page);

  await page.getByRole('button', { name: 'Collapse sidebar' }).click();
  await expect(page.getByRole('button', { name: 'Expand sidebar' })).toBeVisible();
  await page.waitForTimeout(500);
  const collapsed = await glyphGeometry(page);

  for (const key of ['toggle', 'newChat', 'search', 'avatar'] as const) {
    expect(collapsed[key].y, `${key} moved vertically`).toBeCloseTo(expanded[key].y, 0);
    expect(collapsed[key].size, `${key} changed size`).toBe(expanded[key].size);
  }
  expect(collapsed.newChatRow, 'nav rows must not shrink').toBe(expanded.newChatRow);

  await page.getByRole('button', { name: 'Expand sidebar' }).click();
  await page.waitForTimeout(500);
  const restored = await glyphGeometry(page);
  for (const key of ['toggle', 'newChat', 'search', 'avatar'] as const) {
    expect(restored[key].y, `${key} did not return`).toBeCloseTo(expanded[key].y, 0);
  }
});

test('every line in the app draws the same tone', async ({ page }) => {
  await signIn(page);
  const seams = () =>
    page.evaluate(() => {
      const read = (selector: string) => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const style = window.getComputedStyle(element);
        return {
          right: style.borderRightWidth,
          rightColor: style.borderRightColor,
          top: style.borderTopWidth,
          topColor: style.borderTopColor,
        };
      };
      return { sidebar: read('.sidebar'), dock: read('.sidebar__dock') };
    });

  for (const theme of ['dark', 'light']) {
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    await page.waitForTimeout(300);
    const { sidebar, dock } = await seams();
    expect(sidebar?.right, `${theme}: the rail lost its edge`).toBe('1px');
    expect(dock?.top, `${theme}: the dock lost its edge`).toBe('1px');
    expect(sidebar?.rightColor, `${theme}: the rail and the dock drifted apart`).toBe(
      dock?.topColor,
    );
  }

  await openSettings(page);
  const rail = page.locator('.modal__rail');
  await expect(rail).toHaveCSS('border-right-width', '1px');
  const railColor = await rail.evaluate(
    (element) => window.getComputedStyle(element).borderRightColor,
  );
  const sidebarColor = await page
    .locator('.sidebar')
    .evaluate((element) => window.getComputedStyle(element).borderRightColor);
  expect(railColor, 'the settings rail and the sidebar use the same line').toBe(sidebarColor);
});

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

test('regenerates the last reply and edits the last prompt in place', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('First prompt from the browser.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible();

  const reply = transcript(page).getByRole('article', { name: 'Assistant message' }).last();
  await reply.hover();
  await reply.getByRole('button', { name: 'Regenerate reply' }).click();
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(transcript(page).getByText(REPLY)).toHaveCount(1);
  await expect(transcript(page).getByText('First prompt from the browser.')).toHaveCount(1);
  await expect(transcript(page).getByRole('article', { name: 'Assistant message' })).toHaveCount(1);

  const prompt = transcript(page).getByRole('article', { name: 'Your message' }).last();
  await prompt.hover();
  await prompt.getByRole('button', { name: 'Edit message' }).click();
  const field = page.getByLabel('Edit your message');
  await expect(field).toBeFocused();
  await field.fill('Edited prompt from the browser.');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(transcript(page).getByText('Edited prompt from the browser.')).toBeVisible();
  await expect(transcript(page).getByText('First prompt from the browser.')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send message' })).toBeVisible({
    timeout: 30_000,
  });
  await expect(transcript(page).getByRole('article', { name: 'Assistant message' })).toHaveCount(1);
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
  // The generation is server-owned: it outlives the reload, and the next test
  // must not send while it is still running (one reply per conversation, one
  // budget per user).
  await expect(page.getByRole('button', { name: 'Stop response' })).toBeHidden({
    timeout: 30_000,
  });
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

test('opens an image from a message in the viewer and closes back onto its thumbnail', async ({
  page,
}) => {
  await signIn(page);
  await newConversation(page);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'dot-one.png', mimeType: 'image/png', buffer: png },
    { name: 'dot-two.png', mimeType: 'image/png', buffer: png },
  ]);
  await page.getByLabel('Message', { exact: true }).fill('Two dots.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });

  const thumbnail = transcript(page).getByRole('button', { name: 'Open image dot-one.png' });
  await thumbnail.click();
  await expect(page.getByRole('dialog', { name: 'Image 1 of 2: dot-one.png' })).toBeVisible();

  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('dialog', { name: 'Image 2 of 2: dot-two.png' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(thumbnail).toBeFocused();
});

test('reaches administration through settings only', async ({ page }) => {
  await signIn(page);
  const sidebar = page.locator('.sidebar');
  await expect(sidebar.getByRole('link', { name: 'Administration' })).toHaveCount(0);
  await openSettings(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('link', { name: 'Users' }).click();
  await expect(dialog.getByRole('heading', { level: 2, name: 'Users' })).toBeVisible();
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
  await expect(dialog.getByRole('heading', { level: 2, name: 'Profile' })).toBeVisible();

  await dialog.getByRole('link', { name: 'Preferences' }).click();
  await expect(page).toHaveURL(/#\/settings\/preferences$/);
  await expect(dialog.getByLabel('Theme')).toBeVisible();
  await expect(dialog.getByLabel('Theme').locator('option')).toHaveCount(3);

  await page.reload();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByLabel('Theme')).toBeVisible();

  // The dialog is restored, not arriving: it must not fade in over the app.
  const entrance = await page
    .locator('.modal')
    .evaluate((element) => getComputedStyle(element).animationName);
  expect(entrance).toBe('none');

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page).toHaveURL(/#\/$/);
  await expect(page.getByText('Where should we begin?')).toBeVisible();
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

test('searches chats from the palette', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('Palette probe.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });

  await page.getByRole('button', { name: 'Search chats' }).click();
  const palette = page.getByRole('dialog', { name: 'Search chats' });
  await expect(palette).toBeVisible();

  const field = palette.getByRole('combobox', { name: 'Search chats' });
  await expect(field).toBeFocused();
  await field.fill('Palette probe');
  await expect(palette.getByRole('option', { name: /Palette probe/ })).toBeVisible();

  await page.keyboard.press('Enter');
  await expect(palette).toBeHidden();
  await expect(transcript(page).getByText('Palette probe.')).toBeVisible();

  await page.keyboard.press('Control+k');
  await expect(palette).toBeVisible();
  await palette.getByRole('combobox', { name: 'Search chats' }).fill('no-such-chat-xyz');
  await expect(
    palette.getByRole('listbox', { name: 'Results' }).getByText('No chats match'),
  ).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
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

test('an unknown address explains itself and keeps the rail', async ({ page }) => {
  await signIn(page);
  await page.goto('/#/no-such-page');
  await expect(
    page.getByRole('heading', { name: 'There is no page at this address.' }),
  ).toBeVisible();
  await expect(page.locator('.problem__path')).toHaveText('#/no-such-page');
  await expect(page.getByRole('button', { name: 'New chat' }).first()).toBeVisible();

  await page.getByRole('button', { name: 'Back to chats' }).click();
  await expect(page.getByText('Where should we begin?')).toBeVisible();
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

test('the search button and the keyboard shortcut open the palette and restore focus', async ({
  page,
}) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('Search trigger probe.');
  await page.getByRole('button', { name: 'Send message' }).click();
  await expect(transcript(page).getByText(REPLY)).toBeVisible({ timeout: 30_000 });

  const trigger = page.locator('#app-sidebar').getByRole('button', { name: 'Search chats' });
  const palette = page.getByRole('dialog', { name: 'Search chats' });

  await expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');

  await trigger.click();
  await expect(palette).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(palette.getByRole('combobox')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
  await expect(trigger).toBeFocused();

  await page.keyboard.press('Control+k');
  await expect(palette).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(palette).toBeHidden();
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

test('names the open chat in the title bar and renames it from there', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('Title bar chat');
  await page.keyboard.press('Enter');
  await expect(page.getByText(REPLY).first()).toBeVisible();

  const title = page.locator('.titlebar__title');
  await expect(title).toHaveText('Title bar chat');

  await page.getByRole('button', { name: 'Conversation menu' }).click();
  await page.getByRole('menuitem', { name: 'Rename' }).click();
  await page.getByRole('dialog').getByLabel('Title').fill('Renamed from the title bar');
  await page.getByRole('button', { name: 'Save' }).click();

  await expect(title).toHaveText('Renamed from the title bar');
  await expect(page).toHaveTitle('Renamed from the title bar · ChatDS');
  await expect(page.getByRole('list', { name: 'Conversations' })).toContainText(
    'Renamed from the title bar',
  );
});

test('answers from the offline library and keeps the lookup on reload', async ({ page }) => {
  await signIn(page);
  await newConversation(page);
  await page.getByLabel('Message', { exact: true }).fill('USE_LIBRARY What is the Pont du Gard?');
  await page.keyboard.press('Enter');

  const transcript = page.getByRole('region', { name: 'Conversation transcript' });
  await expect(transcript.getByText('Searched the library for “aqueduct”')).toBeVisible();
  await expect(transcript.getByText(REPLY)).toBeVisible();

  await page.reload();
  await expect(transcript.getByText('Searched the library for “aqueduct”')).toBeVisible();
});
