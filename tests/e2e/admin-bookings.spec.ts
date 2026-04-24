import { expect, test } from '@playwright/test';

import {
  completeBookingFlow,
  getNextBookableDate,
  loginAs,
  openAccountModal,
  openAdminPanel,
  resetTestData,
} from './helpers';

test.beforeEach(async ({ request, page }) => {
  await resetTestData(request);
  await page.goto('/');
  await page.waitForLoadState('networkidle');
});

test('admin sees a new booking and customer reflects admin status updates', async ({ page }) => {
  const customerEmail = 'admin-visibility-customer@example.com';
  const bookingDate = await getNextBookableDate(page);

  await loginAs(page, 'customer', { email: customerEmail, name: 'Visibility Customer' });
  await completeBookingFlow(page, {
    serviceName: '2 Stitch Cornrows',
    date: bookingDate,
    time: '09:00 AM',
    name: 'Visibility Customer',
    email: customerEmail,
    phone: '4045550110',
  });

  await loginAs(page, 'admin', { email: 'admin@example.com', name: 'Salon Admin' });
  await openAdminPanel(page);

  const adminBooking = page.getByTestId('admin-booking-card').filter({ hasText: customerEmail });
  await expect(adminBooking).toContainText('Visibility Customer');
  await expect(adminBooking).toContainText('2 Stitch Cornrows');
  await expect(adminBooking).toContainText('4045550110');
  await expect(adminBooking).toContainText('1h');

  await adminBooking.getByTestId('admin-booking-status').selectOption('completed');
  await expect(adminBooking.getByTestId('admin-booking-status')).toHaveValue('completed');

  await loginAs(page, 'customer', { email: customerEmail, name: 'Visibility Customer' });
  await openAccountModal(page);
  await expect(page.getByTestId('account-booking-card').filter({ hasText: '2 Stitch Cornrows' })).toHaveCount(0);
  await expect(
    page.getByTestId('account-booking-history-card').filter({ hasText: '2 Stitch Cornrows' }).getByTestId('account-booking-history-status'),
  ).toHaveText(/completed/i);
});

test('customer cancellation updates admin-visible booking status', async ({ page }) => {
  const customerEmail = 'cancel-customer@example.com';
  const bookingDate = await getNextBookableDate(page);

  await loginAs(page, 'customer', { email: customerEmail, name: 'Cancel Customer' });
  await completeBookingFlow(page, {
    serviceName: '6–7 Stitch Cornrows',
    date: bookingDate,
    time: '10:00 AM',
    name: 'Cancel Customer',
    email: customerEmail,
    phone: '4045550111',
  });

  await openAccountModal(page);
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByTestId('account-booking-card').filter({ hasText: '6–7 Stitch Cornrows' }).getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByTestId('account-booking-card').filter({ hasText: '6–7 Stitch Cornrows' })).toHaveCount(0);
  await expect(
    page.getByTestId('account-booking-history-card').filter({ hasText: '6–7 Stitch Cornrows' }).getByTestId('account-booking-history-status'),
  ).toHaveText(/cancelled/i);
  const slotsAfterCancel = await page.request.get('/api/booked-slots');
  expect(slotsAfterCancel.ok()).toBeTruthy();
  const blockedSlots = await slotsAfterCancel.json();
  const cancelledSlotStillBlocks = blockedSlots.some((slot: any) => {
    const slotDate = new Date(slot.booking_date);
    return slotDate.toLocaleDateString('en-CA') === bookingDate && slotDate.getHours() === 10;
  });
  expect(cancelledSlotStillBlocks).toBeFalsy();

  await loginAs(page, 'admin', { email: 'admin@example.com', name: 'Salon Admin' });
  await openAdminPanel(page);
  const adminBooking = page.getByTestId('admin-booking-card').filter({ hasText: customerEmail });
  await expect(adminBooking.getByTestId('admin-booking-status')).toHaveValue('cancelled');
});

test('admin cancellation releases the booked calendar slot', async ({ page }) => {
  const customerEmail = 'admin-cancel-slot@example.com';
  const bookingDate = await getNextBookableDate(page);

  await loginAs(page, 'customer', { email: customerEmail, name: 'Admin Cancel Slot' });
  await completeBookingFlow(page, {
    serviceName: '2 Stitch Cornrows',
    date: bookingDate,
    time: '09:00 AM',
    name: 'Admin Cancel Slot',
    email: customerEmail,
    phone: '4045550113',
  });

  await loginAs(page, 'admin', { email: 'admin@example.com', name: 'Salon Admin' });
  await openAdminPanel(page);
  const adminBooking = page.getByTestId('admin-booking-card').filter({ hasText: customerEmail });
  await adminBooking.getByTestId('admin-booking-status').selectOption('cancelled');
  await expect(adminBooking.getByTestId('admin-booking-status')).toHaveValue('cancelled');

  const slotsAfterCancel = await page.request.get('/api/booked-slots');
  expect(slotsAfterCancel.ok()).toBeTruthy();
  const blockedSlots = await slotsAfterCancel.json();
  const cancelledSlotStillBlocks = blockedSlots.some((slot: any) => {
    const slotDate = new Date(slot.booking_date);
    return slotDate.toLocaleDateString('en-CA') === bookingDate && slotDate.getHours() === 9;
  });
  expect(cancelledSlotStillBlocks).toBeFalsy();
});

test('admin sees custom consultation requests as pending', async ({ page }) => {
  const customerEmail = 'pending-customer@example.com';
  const bookingDate = await getNextBookableDate(page);

  await loginAs(page, 'customer', { email: customerEmail, name: 'Pending Customer' });
  await completeBookingFlow(page, {
    serviceName: 'Custom / Other Style',
    date: bookingDate,
    time: '11:00 AM',
    name: 'Pending Customer',
    email: customerEmail,
    phone: '4045550112',
  });

  await loginAs(page, 'admin', { email: 'admin@example.com', name: 'Salon Admin' });
  await openAdminPanel(page);

  const pendingBooking = page.getByTestId('admin-booking-card').filter({ hasText: customerEmail });
  await expect(pendingBooking).toContainText('Custom / Other Style');
  await expect(pendingBooking.getByTestId('admin-booking-status')).toHaveValue('pending');
});
