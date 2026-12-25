import { expect, test } from '@playwright/test';

import { beforeEachTest, loginAs, openBookingModal } from './helpers';

test.beforeEach(async ({ request, page }) => {
  await beforeEachTest(request, page);
});

test('homepage and booking modal critical surfaces load', async ({ page }) => {
  await expect(page.locator('#services')).toBeVisible();
  await expect(page.locator('#gallery')).toBeVisible();
  await expect(page.locator('#about')).toBeVisible();
  await expect(page.getByText('Our Signature Styles')).toBeVisible();

  await openBookingModal(page);
  await expect(page.getByText('Choose a service')).toBeVisible();

  await page.getByTestId('booking-modal').getByRole('button', { name: /2 Stitch Cornrows/i }).click();
  await page.getByTestId('booking-continue-service').click();
  await expect(page.getByText('Select Date & Time')).toBeVisible();
});

test('admin access is blocked for unauthenticated and non-admin users', async ({ page }) => {
  await expect(page.getByTestId('open-admin')).toHaveCount(0);

  const anonymousStatus = await page.evaluate(async () => {
    const response = await fetch('/api/admin/bookings', { credentials: 'include' });
    return response.status;
  });
  expect(anonymousStatus).toBe(401);

  await loginAs(page, 'customer', { email: 'security-customer@example.com', name: 'Security Customer' });
  await expect(page.getByTestId('open-admin')).toHaveCount(0);

  const customerStatus = await page.evaluate(async () => {
    const response = await fetch('/api/admin/bookings', { credentials: 'include' });
    return response.status;
  });
  expect(customerStatus).toBe(403);
});

test('repeated booking requests from one visitor are limited', async ({ request }) => {
  const statuses: number[] = [];
  for (let i = 0; i < 11; i += 1) {
    statuses.push((await request.post('/api/create-checkout-session', { data: {} })).status());
  }
  expect(statuses.slice(0, 10)).not.toContain(429);
  expect(statuses[10]).toBe(429);
});
