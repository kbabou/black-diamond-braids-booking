import { expect, test } from '@playwright/test';

import {
  acceptDepositPolicyIfVisible,
  chooseBookingDate,
  chooseTime,
  fillBookingDetails,
  getNextBookableDate,
  openBookingModal,
  resetTestData,
} from './helpers';

test.beforeEach(async ({ request, page }) => {
  await resetTestData(request);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
});

test('guest can book a standard paid service through the full booking modal', async ({ page }) => {
  const bookingDate = await getNextBookableDate(page);
  const bookingDetails = {
    serviceName: '2 Stitch Cornrows',
    date: bookingDate,
    time: '09:00 AM',
    name: 'Guest Booking',
    email: 'guest-booking@example.com',
    phone: '4045550101',
  };

  await openBookingModal(page);
  const serviceOption = page.getByTestId('booking-modal').getByRole('button', { name: /2 Stitch Cornrows/i });
  await expect(serviceOption).toContainText('$50');
  await expect(serviceOption).toContainText('~1h');

  await serviceOption.click();
  await page.getByTestId('booking-continue-service').click();
  await chooseBookingDate(page, bookingDetails.date);
  await chooseTime(page, bookingDetails.time);
  await page.getByTestId('booking-continue-date').click();
  await fillBookingDetails(page, bookingDetails);
  await expect(page.getByTestId('booking-submit')).toBeDisabled();
  await acceptDepositPolicyIfVisible(page);
  await page.getByTestId('booking-submit').click();

  await expect(page.getByTestId('booking-success-modal')).toContainText('Booking Confirmed!');
  await expect(page.getByTestId('booking-success-modal')).toContainText('deposit was received');
  await expect(page.getByTestId('booking-success-modal')).toContainText('Zelle, cash, or Cash App');
});
