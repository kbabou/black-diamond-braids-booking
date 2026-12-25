import { expect, test, type Page } from '@playwright/test';

import { beforeEachTest, chooseBookingDate, chooseTime, getNextBookableDate } from './helpers';

test.beforeEach(async ({ page, request }) => beforeEachTest(request, page));

async function openDateStep(page: Page) {
  await page.getByRole('button', { name: 'Schedule Appointment' }).first().click();
  await page.getByTestId('booking-modal').getByRole('button', { name: /2 Stitch Cornrows/i }).click();
  await page.getByTestId('booking-continue-service').click();
}

const unnamedButtons = (page: Page) => page.locator('button:visible').evaluateAll((buttons) => buttons
  .filter((button) => !button.getAttribute('aria-label') && !(button as HTMLElement).innerText.trim())
  .map((button) => button.outerHTML.slice(0, 120)));

test('buttons have names and booking boxes have labels', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 });
  expect(await unnamedButtons(page)).toEqual([]);
  await page.getByRole('button', { name: 'Open menu' }).click();
  expect(await unnamedButtons(page)).toEqual([]);
  await page.getByRole('button', { name: 'Close menu' }).click();

  const date = await getNextBookableDate(page);
  await openDateStep(page);
  expect(await unnamedButtons(page)).toEqual([]);
  await chooseBookingDate(page, date);
  await chooseTime(page, '10:00 AM');
  await page.getByTestId('booking-continue-date').click();

  await page.getByLabel('Full Name').fill('Jane Doe');
  await page.getByLabel('Email Address').fill('jane@example.com');
  await page.getByLabel('Phone Number').fill('4045550123');
  await expect(page.getByTestId('booking-phone')).toHaveValue('4045550123');
  expect(await unnamedButtons(page)).toEqual([]);
});

test('the calendar is not shown until the booked times load, and can be retried', async ({ page }) => {
  await page.route('**/api/booked-slots', (route) => route.abort());
  await page.reload();
  await openDateStep(page);
  await expect(page.getByRole('alert').filter({ hasText: "We couldn't load the open times" })).toBeVisible();
  await expect(page.locator('.react-datepicker')).toHaveCount(0);
  await expect(page.getByTestId('booking-continue-date')).toBeDisabled();

  await page.unroute('**/api/booked-slots');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('.react-datepicker')).toBeVisible();
});

test('search engines get a real robots file and sitemap', async ({ request }) => {
  const robots = await request.get('/robots.txt');
  expect(await robots.text()).toContain('Sitemap: https://blackdiamondbraids.com/sitemap.xml');
  expect(await (await request.get('/sitemap.xml')).text()).toContain('<loc>https://blackdiamondbraids.com/</loc>');
});
