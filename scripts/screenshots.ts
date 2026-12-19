import { chromium } from '@playwright/test';

const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:4310';

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on('console', (message) => {
    if (message.type() === 'error') console.log('console error:', message.text());
  });
  page.on('pageerror', (error) => console.log('page error:', error.message));

  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.screenshot({ path: 'screenshots/login.png', fullPage: false });
  await page.locator('input[name="username"]').fill('e2e-admin');
  await page.locator('input[name="password"]').fill('e2e-password-123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByText('Where should we begin?').waitFor();
  await page.getByText('mock-model').first().waitFor();
  await page.screenshot({ path: 'screenshots/empty.png' });

  await page.getByRole('button', { name: 'New chat' }).first().click();
  await page
    .getByLabel('Message', { exact: true })
    .fill('Hello from the screenshot script. How are you?');
  await page.getByLabel('Send message').click();
  await page.getByText('The mock provider answers').waitFor({ timeout: 20_000 });
  await page.screenshot({ path: 'screenshots/chat.png' });

  await page.getByRole('link', { name: 'Administration' }).click();
  await page.getByRole('heading', { name: 'Administration' }).waitFor();
  await page.screenshot({ path: 'screenshots/admin.png' });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${BASE}/#/`, { waitUntil: 'networkidle' });
  await page.screenshot({ path: 'screenshots/mobile.png' });

  await browser.close();
  console.log('screenshots written');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
