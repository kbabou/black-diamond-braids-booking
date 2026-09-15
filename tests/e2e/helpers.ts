import { expect, type APIRequestContext, type Page } from '@playwright/test';

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function resetTestData(request: APIRequestContext) {
  const response = await request.post('/api/test/reset');
  expect(response.ok()).toBeTruthy();
}

export async function beforeEachTest(request: APIRequestContext, page: Page) {
  await page.route(/postimg\.cc/, (route) => route.abort());
  await page.route(/accounts\.google\.com/, (route) => route.abort());
  await resetTestData(request);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
}

export async function loginAs(
  page: Page,
  role: 'customer' | 'admin',
  options?: { email?: string; name?: string },
) {
  const params = new URLSearchParams({
    role,
    email: options?.email || (role === 'admin' ? 'admin@example.com' : 'customer@example.com'),
    name: options?.name || (role === 'admin' ? 'Salon Admin' : 'Salon Customer'),
    redirect: '/',
  });

  await page.goto(`/api/test/login?${params.toString()}`, { waitUntil: 'domcontentloaded' });
}

export async function openBookingModal(page: Page) {
  await page.getByTestId('open-booking').click();
  await expect(page.getByTestId('booking-modal')).toBeVisible();
}

export async function getNextBookableDate(page: Page) {
  return page.evaluate(async () => {
    const response = await fetch('/api/settings');
    const settings = await response.json();
    const businessHours = settings.business_hours || {};
    const candidate = new Date();
    candidate.setHours(12, 0, 0, 0);

    for (let i = 1; i <= 21; i += 1) {
      const next = new Date(candidate);
      next.setDate(candidate.getDate() + i);
      const dayConfig = businessHours[next.getDay()];
      if (dayConfig?.active) {
        return next.toLocaleDateString('en-CA');
      }
    }

    throw new Error('No active business day found in the next 21 days');
  });
}

export async function chooseBookingDate(page: Page, dateString: string) {
  await page.getByTestId(`booking-day-${dateString}`).click();
}

export async function chooseTime(page: Page, label: string) {
  await page.getByRole('button', { name: label, exact: true }).click();
}

export async function fillBookingDetails(
  page: Page,
  details: { name: string; email: string; phone: string },
) {
  await page.getByTestId('booking-name').fill(details.name);
  await page.getByTestId('booking-email').fill(details.email);
  await page.getByTestId('booking-phone').fill(details.phone);
}

export async function acceptDepositPolicyIfVisible(page: Page) {
  const policyCheckbox = page.getByTestId('booking-deposit-policy');
  if (await policyCheckbox.count()) {
    await policyCheckbox.check();
  }
}

export async function acceptCustomStyleConfirmationIfVisible(page: Page) {
  const customCheckbox = page.getByTestId('booking-custom-style-confirmed');
  if (await customCheckbox.count()) {
    await customCheckbox.check();
  }
}

export async function completeBookingFlow(
  page: Page,
  details: { serviceName: string; date: string; time: string; name: string; email: string; phone: string; hairLength?: 'Mid Back' | 'Waist Length' | 'Butt Length' },
) {
  await openBookingModal(page);
  await page.getByTestId('booking-modal').getByRole('button', {
    name: new RegExp(`^${escapeRegExp(details.serviceName)}\\b`, 'i'),
  }).click();
  if (details.hairLength) {
    await page.getByTestId(`booking-length-${details.hairLength.toLowerCase().replace(/\s+/g, '-')}`).click();
  }
  await page.getByTestId('booking-continue-service').click();
  await chooseBookingDate(page, details.date);
  await chooseTime(page, details.time);
  await page.getByTestId('booking-continue-date').click();
  await fillBookingDetails(page, details);
  await acceptDepositPolicyIfVisible(page);
  await acceptCustomStyleConfirmationIfVisible(page);
  await page.getByTestId('booking-submit').click();
  await expect(page.getByTestId('booking-success-modal')).toBeVisible();
}

export async function openAccountModal(page: Page) {
  if (await page.getByTestId('booking-success-modal').count()) {
    await page.getByTestId('booking-success-modal').getByRole('button', { name: /great, thanks!/i }).click();
    await expect(page.getByTestId('booking-success-modal')).toHaveCount(0);
  }
  await page.getByTestId('open-account').click();
  await expect(page.getByTestId('account-modal')).toBeVisible();
}

export async function openAdminPanel(page: Page) {
  await page.getByTestId('open-admin').click();
  await expect(page.getByTestId('admin-panel')).toBeVisible();
}
