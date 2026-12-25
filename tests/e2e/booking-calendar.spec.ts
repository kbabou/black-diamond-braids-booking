import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { beforeEachTest } from './helpers';

const phones = [320, 360, 375, 390];

async function openCalendar(page: Page, service = /2 Stitch Cornrows/i) {
  await page.getByRole('button', { name: 'Schedule Appointment' }).first().click();
  await page.getByTestId('booking-modal').getByRole('button', { name: service }).click();
  await page.getByTestId('booking-continue-service').click();
  await expect(page.locator('.react-datepicker')).toBeVisible();
}

function studioDate(daysFromToday: number) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromToday);
  return date;
}

const dateKey = (date: Date) => date.toLocaleDateString('en-CA');

async function block(request: APIRequestContext, date: Date, startHour: number, hours: number) {
  await request.get('/api/test/login?role=admin');
  const start = new Date(date);
  start.setHours(startHour, 0, 0, 0);
  const response = await request.post('/api/admin/blocked-slots', {
    data: { booking_date: start.toISOString(), duration: hours * 60, label: 'Test block' },
  });
  expect(response.ok()).toBeTruthy();
}

async function saveSetting(request: APIRequestContext, key: string, value: unknown) {
  await request.get('/api/test/login?role=admin');
  expect((await request.post('/api/admin/settings', { data: { key, value } })).ok()).toBeTruthy();
}

function day(page: Page, date: Date) {
  return page.locator('.react-datepicker__day:not(.react-datepicker__day--outside-month)', {
    has: page.getByTestId(`booking-day-${dateKey(date)}`),
  });
}

async function showMonthOf(page: Page, date: Date) {
  const title = date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  for (let i = 0; i < 3 && !(await page.getByRole('heading', { name: title }).count()); i += 1) {
    await page.getByRole('button', { name: 'Next Month' }).click();
  }
}

const openHours = { start: '09:00', latest_start: '16:00', end: '22:00', active: true };
const openEveryDay = Object.fromEntries(Array.from({ length: 7 }, (_, weekday) => [weekday, openHours]));
let originalHours: unknown;

test.beforeEach(async ({ page, request }) => {
  originalHours = (await (await request.get('/api/settings')).json()).business_hours;
  await saveSetting(request, 'business_hours', openEveryDay);
  await beforeEachTest(request, page);
});

test.afterEach(async ({ request }) => saveSetting(request, 'business_hours', originalHours));

for (const width of phones) {
  test(`every weekday fits and can be tapped on a ${width}px phone`, async ({ page }) => {
    await page.setViewportSize({ width, height: 780 });
    await openCalendar(page);

    const cells = await page.locator('.react-datepicker').evaluate((calendar) => {
      const box = calendar.getBoundingClientRect();
      const week = calendar.querySelectorAll('.react-datepicker__week')[2];
      return [...week.children].map((cell) => {
        const rect = cell.getBoundingClientRect();
        const middle = rect.top + rect.height / 2;
        const reachable = [rect.left + 2, rect.right - 2].every((x) => {
          const target = document.elementFromPoint(x, middle);
          return Boolean(target && cell.contains(target));
        });
        return { inside: rect.left >= box.left && rect.right <= box.right, reachable, width: Math.round(rect.width) };
      });
    });

    expect(cells).toHaveLength(7);
    for (const cell of cells) {
      expect(cell).toMatchObject({ inside: true, reachable: true });
      expect(cell.width).toBeGreaterThanOrEqual(28);
    }
  });
}

test('closed and fully blocked days are grey and cannot be picked, open days can', async ({ page, request }) => {
  const full = studioDate(2);
  const partlyBooked = studioDate(3);
  const closed = studioDate(4);
  await saveSetting(request, 'business_hours', {
    ...openEveryDay, [closed.getDay()]: { ...openHours, active: false },
  });
  await block(request, full, 0, 24);
  await block(request, partlyBooked, 9, 2);
  await page.reload();
  await openCalendar(page);

  await showMonthOf(page, partlyBooked);
  const open = day(page, partlyBooked);
  await expect(open).toHaveAttribute('aria-disabled', 'false');
  const openColor = await open.evaluate((element) => getComputedStyle(element).color);

  await open.click();
  await expect(page.getByTestId('booking-time-09-00')).toBeDisabled();
  await expect(page.getByTestId('booking-time-13-00')).toBeEnabled();

  for (const date of [full, closed]) {
    await page.getByTestId('booking-back-to-service').click();
    await page.getByTestId('booking-continue-service').click();
    await showMonthOf(page, date);
    const unavailable = day(page, date);
    await expect(unavailable).toHaveAttribute('aria-disabled', 'true');
    expect(await unavailable.evaluate((element) => getComputedStyle(element).color)).not.toBe(openColor);
    await unavailable.click({ force: true });
    await expect(unavailable).toHaveAttribute('aria-selected', 'false');
  }
});

test('days that have passed are grey and cannot be picked', async ({ page }) => {
  // Mid-month, so the day before and the day after are always on screen.
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth() + 1, 15, 8);
  await page.clock.setFixedTime(today);
  await page.reload();
  await openCalendar(page);

  const yesterday = day(page, new Date(today.getFullYear(), today.getMonth(), 14));
  const tomorrow = day(page, new Date(today.getFullYear(), today.getMonth(), 16));
  await expect(yesterday).toHaveAttribute('aria-disabled', 'true');
  await expect(tomorrow).toHaveAttribute('aria-disabled', 'false');
  const color = (element: HTMLElement | SVGElement) => getComputedStyle(element).color;
  expect(await yesterday.evaluate(color)).not.toBe(await tomorrow.evaluate(color));
});

test('a day that is too short for the chosen style is closed for that style only', async ({ page, request }) => {
  const date = studioDate(2);
  await block(request, date, 0, 16);
  await page.reload();

  await openCalendar(page, /2 Stitch Cornrows/i);
  await showMonthOf(page, date);
  await expect(day(page, date)).toHaveAttribute('aria-disabled', 'false');

  await page.getByTestId('booking-back-to-service').click();
  const list = page.getByRole('button', { name: /show (all|list)|change/i });
  if (await list.count()) await list.first().click();
  await page.getByTestId('booking-modal').getByRole('button', { name: /Boho Bob/i }).click();
  await page.getByTestId('booking-continue-service').click();
  await showMonthOf(page, date);
  await expect(day(page, date)).toHaveAttribute('aria-disabled', 'true');
});

test('the calendar opens on the first month with an opening', async ({ page, request }) => {
  const now = new Date();
  const daysLeft = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate();
  for (let offset = 0; offset <= daysLeft; offset += 1) await block(request, studioDate(offset), 0, 23);
  await page.reload();
  await openCalendar(page);
  const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  await expect(page.getByRole('heading', {
    name: nextMonth.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
  })).toBeVisible();
});

test('a day that fills up while the client is choosing explains itself', async ({ page, request }) => {
  const date = studioDate(2);
  await openCalendar(page);
  await showMonthOf(page, date);
  await day(page, date).click();
  await page.getByTestId('booking-time-10-00').click();
  await expect(page.getByTestId('booking-continue-date')).toBeEnabled();

  await block(request, date, 0, 24);
  await expect(page.getByText('This day is now full. Please pick another day.')).toBeVisible();
  await expect(page.getByTestId('booking-continue-date')).toBeDisabled();
});

test('times inside the minimum notice are not offered', async ({ page, request }) => {
  await saveSetting(request, 'min_lead_time_hours', 48);
  await page.reload();
  await openCalendar(page);
  await showMonthOf(page, studioDate(1));
  await expect(day(page, studioDate(1))).toHaveAttribute('aria-disabled', 'true');
  await showMonthOf(page, studioDate(3));
  await expect(day(page, studioDate(3))).toHaveAttribute('aria-disabled', 'false');
});
