import { expect, test } from '@playwright/test';

import {
  acceptDepositPolicyIfVisible,
  chooseBookingDate,
  chooseTime,
  fillBookingDetails,
  getNextBookableDate,
  openBookingModal,
  beforeEachTest,
} from './helpers';

test.beforeEach(async ({ request, page }) => {
  await beforeEachTest(request, page);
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

test('guest can select Small/Medium Knotless Braids, choose length, add boho for $20, and see remaining balance', async ({ page }) => {
  const bookingDate = await getNextBookableDate(page);
  const bookingDetails = {
    serviceName: 'Small/Medium Knotless Braids',
    date: bookingDate,
    time: '09:00 AM',
    name: 'Boho Client',
    email: 'boho-client@example.com',
    phone: '4045550199',
  };

  await openBookingModal(page);
  const serviceOption = page.getByTestId('booking-modal').getByRole('button', { name: /Small\/Medium Knotless Braids/i });
  await expect(serviceOption).toBeVisible();
  await serviceOption.click();

  // Select Waist Length (+ $30 -> $250)
  const lengthOption = page.getByTestId('booking-length-waist-length');
  await expect(lengthOption).toBeVisible();
  await lengthOption.click();

  // Verify Boho add-on card appears
  const bohoAddonButton = page.getByTestId('booking-addon-boho');
  await expect(bohoAddonButton).toBeVisible();
  await expect(bohoAddonButton).toContainText('+ Add (+$20)');

  // Toggle Boho add-on on (+$20 -> $270 total)
  await bohoAddonButton.click();
  await expect(bohoAddonButton).toContainText('Added (+$20)');

  await page.getByTestId('booking-continue-service').click();
  await chooseBookingDate(page, bookingDetails.date);
  await chooseTime(page, bookingDetails.time);
  await page.getByTestId('booking-continue-date').click();

  // Verify Step 3 price breakdown
  const modal = page.getByTestId('booking-modal');
  await expect(modal.getByText('Total Service Price')).toBeVisible();
  await expect(modal.getByText('$270')).toBeVisible();
  await expect(modal.getByText('Boho Curls Add-on')).toBeVisible();
  await expect(modal.getByText('+$20')).toBeVisible();
  await expect(modal.getByText('Remaining Balance Due at Service')).toBeVisible();
  await expect(modal.getByText('$240')).toBeVisible(); // $270 total - $30 base deposit = $240 balance

  await fillBookingDetails(page, bookingDetails);
  await acceptDepositPolicyIfVisible(page);
  await page.getByTestId('booking-submit').click();

  // Verify Success Modal
  const successModal = page.getByTestId('booking-success-modal');
  await expect(successModal).toBeVisible();
  await expect(successModal).toContainText('Booking Confirmed!');
  await expect(successModal).toContainText('Boho Curls (+$20.00)');
  await expect(successModal).toContainText('$240.00');
});

test('Large Boho Knotless charges $200 for Mid Back ($170 balance due) and Passion Twist renders required intake question', async ({ page }) => {
  const bookingDate = await getNextBookableDate(page);

  await openBookingModal(page);
  const largeBohoOption = page.getByTestId('booking-modal').getByRole('button', { name: /Large Boho Knotless/i });
  await expect(largeBohoOption).toContainText('$200');
  await largeBohoOption.click();

  const midBackBtn = page.getByTestId('booking-length-mid-back');
  await expect(midBackBtn).toContainText('$200');
  await midBackBtn.click();

  await page.getByTestId('booking-continue-service').click();
  await chooseBookingDate(page, bookingDate);
  await chooseTime(page, '09:00 AM');
  await page.getByTestId('booking-continue-date').click();

  const modal = page.getByTestId('booking-modal');
  await expect(modal.getByText('Total Service Price')).toBeVisible();
  await expect(modal.getByText('$200')).toBeVisible();
  await expect(modal.getByText('$170')).toBeVisible();

  // Go back to Step 1 and select Passion Twist to verify required intake checkbox
  await page.getByTestId('booking-back-to-date').click();
  await page.getByTestId('booking-back-to-service').click();

  const passionTwistOption = page.getByTestId('booking-modal').getByRole('button', { name: /Passion Twist/i });
  await passionTwistOption.click();
  await page.getByTestId('booking-continue-service').click();
  await chooseBookingDate(page, bookingDate);
  await chooseTime(page, '09:00 AM');
  await page.getByTestId('booking-continue-date').click();

  await fillBookingDetails(page, {
    name: 'Passion Client',
    email: 'passion-client@example.com',
    phone: '4045550177',
  });
  await acceptDepositPolicyIfVisible(page);

  const intakeCheckbox = page.getByTestId('booking-intake-bring_hair_confirm');
  await expect(intakeCheckbox).toBeVisible();
  await expect(page.getByTestId('booking-submit')).toBeDisabled();

  await intakeCheckbox.check();
  await expect(page.getByTestId('booking-submit')).toBeEnabled();
  await page.getByTestId('booking-submit').click();

  await expect(page.getByTestId('booking-success-modal')).toContainText('Booking Confirmed!');
});

