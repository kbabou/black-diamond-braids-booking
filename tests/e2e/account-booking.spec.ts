import { expect, test } from '@playwright/test';

import {
  beforeEachTest,
  chooseBookingDate,
  chooseTime,
  completeBookingFlow,
  getNextBookableDate,
  loginAs,
  openAccountModal,
  openBookingModal,
} from './helpers';

test.beforeEach(async ({ request, page }) => {
  await beforeEachTest(request, page);
});

test('authenticated booking is linked to the customer account', async ({ page }) => {
  await loginAs(page, 'customer', { email: 'booked-customer@example.com', name: 'Booked Customer' });

  const bookingDate = await getNextBookableDate(page);
  await completeBookingFlow(page, {
    serviceName: '6–7 Stitch Cornrows',
    date: bookingDate,
    time: '10:00 AM',
    name: 'Booked Customer',
    email: 'booked-customer@example.com',
    phone: '4045550102',
  });

  await openAccountModal(page);
  const bookingCard = page.getByTestId('account-booking-card').filter({ hasText: '6–7 Stitch Cornrows' });
  await expect(bookingCard).toContainText('6–7 Stitch Cornrows');
  await expect(bookingCard.getByTestId('account-booking-status')).toHaveText(/confirmed/i);
});

test('guest booking is claimed when the customer later logs in with the same email', async ({ page }) => {
  const customerEmail = 'claimable-guest@example.com';
  const bookingDate = await getNextBookableDate(page);

  await completeBookingFlow(page, {
    serviceName: '2 Stitch Cornrows',
    date: bookingDate,
    time: '09:00 AM',
    name: 'Claimable Guest',
    email: customerEmail,
    phone: '4045550199',
  });

  await loginAs(page, 'customer', { email: customerEmail, name: 'Claimable Guest' });
  await openAccountModal(page);

  const bookingCard = page.getByTestId('account-booking-card').filter({ hasText: '2 Stitch Cornrows' });
  await expect(bookingCard).toContainText('2 Stitch Cornrows');
  await expect(bookingCard.getByTestId('account-booking-status')).toHaveText(/confirmed/i);
});

test('overlapping slot is unavailable after an existing booking is created', async ({ page }) => {
  const bookingDate = await getNextBookableDate(page);

  await completeBookingFlow(page, {
    serviceName: '2 Stitch Cornrows',
    date: bookingDate,
    time: '09:00 AM',
    name: 'First Guest',
    email: 'first-guest@example.com',
    phone: '4045550103',
  });

  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await openBookingModal(page);
  await page.getByTestId('booking-modal').getByRole('button', { name: /2 Stitch Cornrows/i }).click();
  await page.getByTestId('booking-continue-service').click();
  await chooseBookingDate(page, bookingDate);

  const overlappingTime = page.getByRole('button', { name: '09:00 AM', exact: true });
  await expect(overlappingTime).toBeDisabled();
  const backToBackTime = page.getByRole('button', { name: '10:00 AM', exact: true });
  await expect(backToBackTime).toBeDisabled();
});

test('hair length changes availability for long services', async ({ page }) => {
  const bookingDate = await getNextBookableDate(page);

  await openBookingModal(page);
  await page.getByTestId('booking-modal').getByRole('button', { name: /^Medium Knotless Braids\b/i }).click();
  await expect(page.getByTestId('booking-continue-service')).toBeDisabled();
  await page.getByTestId('booking-length-mid-back').click();
  await page.getByTestId('booking-continue-service').click();
  await chooseBookingDate(page, bookingDate);
  await expect(page.getByRole('button', { name: '02:00 PM', exact: true })).toBeVisible();

  await page.getByTestId('booking-back-to-service').click();
  await page.getByTestId('booking-length-butt-length').click();
  await page.getByTestId('booking-continue-service').click();

  await expect(page.getByRole('button', { name: '12:00 PM', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '01:00 PM', exact: true })).toHaveCount(0);
});

test('hair length options show the extra charge for configured styles', async ({ page }) => {
  await openBookingModal(page);
  await page.getByTestId('booking-modal').getByRole('button', { name: /^Medium Boho Knotless\b/i }).click();
  await expect(page.getByTestId('booking-continue-service')).toBeDisabled();
  await expect(page.getByTestId('booking-length-mid-back')).toContainText('Starting price');
  await expect(page.getByTestId('booking-length-waist-length')).toContainText('+$30');
  await expect(page.getByTestId('booking-length-waist-length')).toContainText('+1h');
  await expect(page.getByTestId('booking-length-butt-length')).toContainText('+$60');
  await expect(page.getByTestId('booking-length-butt-length')).toContainText('+2h');
});

test('custom consultation requests remain pending in customer account', async ({ page }) => {
  await loginAs(page, 'customer', { email: 'custom-customer@example.com', name: 'Custom Customer' });

  const bookingDate = await getNextBookableDate(page);
  await completeBookingFlow(page, {
    serviceName: 'Custom / Other Style',
    date: bookingDate,
    time: '11:00 AM',
    name: 'Custom Customer',
    email: 'custom-customer@example.com',
    phone: '4045550104',
  });

  await expect(page.getByTestId('booking-success-modal')).toContainText('Request Received!');
  await openAccountModal(page);

  const bookingCard = page.getByTestId('account-booking-card').filter({ hasText: 'Custom / Other Style' });
  await expect(bookingCard.getByTestId('account-booking-status')).toHaveText(/pending/i);
});

test('client can only reschedule once and a second reschedule is rejected per salon policy', async ({ page, request }) => {
  const customerEmail = 'reschedule-limit@example.com';
  await loginAs(page, 'customer', { email: customerEmail, name: 'Reschedule Tester' });

  const bookingDate = await getNextBookableDate(page);
  const nextBookingDate = await page.evaluate(async (currentDate) => {
    const response = await fetch('/api/settings');
    const settings = await response.json();
    const businessHours = settings.business_hours || {};
    const candidate = new Date(`${currentDate}T12:00:00`);

    for (let i = 1; i <= 21; i += 1) {
      const next = new Date(candidate);
      next.setDate(candidate.getDate() + i);
      const dayConfig = businessHours[next.getDay()];
      if (dayConfig?.active) {
        return next.toLocaleDateString('en-CA');
      }
    }

    throw new Error('No second active business day found in the next 21 days');
  }, bookingDate);

  await completeBookingFlow(page, {
    serviceName: '2 Stitch Cornrows',
    date: bookingDate,
    time: '09:00 AM',
    name: 'Reschedule Tester',
    email: customerEmail,
    phone: '4045550188',
  });

  const myBookingsResponse = await page.request.get('/api/my-bookings');
  expect(myBookingsResponse.ok()).toBeTruthy();
  const bookings = await myBookingsResponse.json();
  const myBooking = bookings.find((b: any) => b.customer_email === customerEmail);
  expect(myBooking).toBeTruthy();
  expect(myBooking.manage_token).toBeTruthy();

  // Navigate to manage booking page
  await page.goto(`/manage?token=${myBooking.manage_token}`);
  await expect(page.getByRole('button', { name: 'Reschedule Appointment' })).toBeVisible();
  await expect(page.getByText('one courtesy reschedule')).toBeVisible();

  // First reschedule via API
  const newSlotDate = new Date(`${nextBookingDate}T10:00:00`).toISOString();
  const firstReschedule = await page.request.post(`/api/manage-booking/${myBooking.manage_token}/reschedule`, {
    data: { date: newSlotDate },
  });
  expect(firstReschedule.ok()).toBeTruthy();
  const firstResult = await firstReschedule.json();
  expect(firstResult.success).toBe(true);
  expect(firstResult.reschedule_count).toBe(1);

  // Attempting second reschedule via API fails with 400
  const thirdDate = new Date(`${nextBookingDate}T11:00:00`).toISOString();
  const secondReschedule = await page.request.post(`/api/manage-booking/${myBooking.manage_token}/reschedule`, {
    data: { date: thirdDate },
  });
  expect(secondReschedule.status()).toBe(400);
  const secondResult = await secondReschedule.json();
  expect(secondResult.error).toContain('already been rescheduled once');
  expect(secondResult.error).toContain('forfeiting the deposit');

  // Reload manage page and verify UI shows the limit reached banner and disables rescheduling
  await page.goto(`/manage?token=${myBooking.manage_token}`);
  await expect(page.getByText('Grace Reschedule Used')).toBeVisible();
  await expect(page.getByText('This appointment has already been rescheduled once')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reschedule Appointment' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Book New Appointment' })).toBeVisible();
});

