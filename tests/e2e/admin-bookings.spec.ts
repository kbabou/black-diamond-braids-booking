import { expect, test } from '@playwright/test';

import {
  beforeEachTest,
  completeBookingFlow,
  getNextBookableDate,
  loginAs,
  openAccountModal,
  openAdminPanel,
} from './helpers';

test.beforeEach(async ({ request, page }) => {
  await beforeEachTest(request, page);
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
  await page.getByTestId('account-booking-card').filter({ hasText: '6–7 Stitch Cornrows' }).getByRole('button', { name: 'Cancel' }).click();
  await page.getByTestId('confirm-dialog-accept').click();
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

test('admin can reschedule a confirmed booking', async ({ page }) => {
  const customerEmail = 'admin-reschedule@example.com';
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

  await loginAs(page, 'customer', { email: customerEmail, name: 'Admin Reschedule' });
  await completeBookingFlow(page, {
    serviceName: '2 Stitch Cornrows',
    date: bookingDate,
    time: '09:00 AM',
    name: 'Admin Reschedule',
    email: customerEmail,
    phone: '4045550114',
  });

  await loginAs(page, 'admin', { email: 'admin@example.com', name: 'Salon Admin' });
  await openAdminPanel(page);
  const adminBooking = page.getByTestId('admin-booking-card').filter({ hasText: customerEmail });
  await adminBooking.getByTestId('admin-booking-reschedule').click();
  await adminBooking.locator('input[type="date"]').fill(nextBookingDate);
  await adminBooking.locator('input[type="time"]').fill('11:00');
  await adminBooking.getByRole('button', { name: 'Save' }).click();
  await expect(adminBooking).toContainText('11:00 AM');

  await loginAs(page, 'customer', { email: customerEmail, name: 'Admin Reschedule' });
  await openAccountModal(page);
  await expect(page.getByTestId('account-booking-card').filter({ hasText: '2 Stitch Cornrows' })).toContainText('11:00 AM');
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

test('admin no-show blocks the customer from future online booking', async ({ page, request }) => {
  const customerEmail = 'blocked-no-show@example.com';
  const customerPhone = '4045550198';
  const bookingDate = await getNextBookableDate(page);

  await loginAs(page, 'customer', { email: customerEmail, name: 'Blocked No Show' });
  await completeBookingFlow(page, {
    serviceName: '2 Stitch Cornrows',
    date: bookingDate,
    time: '09:00 AM',
    name: 'Blocked No Show',
    email: customerEmail,
    phone: customerPhone,
  });

  await loginAs(page, 'admin', { email: 'admin@example.com', name: 'Salon Admin' });
  await openAdminPanel(page);
  const adminBooking = page.getByTestId('admin-booking-card').filter({ hasText: customerEmail });
  await adminBooking.getByTestId('admin-booking-status').selectOption('no_show');
  await expect(adminBooking.getByTestId('admin-booking-status')).toHaveValue('no_show');

  const servicesResponse = await request.get('/api/services');
  expect(servicesResponse.ok()).toBeTruthy();
  const services = await servicesResponse.json();
  const service = services.find((item: any) => item.name === '2 Stitch Cornrows');
  expect(service).toBeTruthy();

  const blockedResponse = await request.post('/api/create-checkout-session', {
    data: {
      serviceId: service.id,
      customerName: 'Blocked No Show',
      customerEmail,
      customerPhone,
      date: new Date(`${bookingDate}T11:00:00`).toISOString(),
      depositPolicyAccepted: true,
    },
  });
  expect(blockedResponse.status()).toBe(403);
  const blockedBody = await blockedResponse.json();
  expect(blockedBody.error).toContain('Online booking is unavailable');
});

test('admin price update syncs to database variants, card description, and customer checkout total', async ({ page }) => {
  const bookingDate = await getNextBookableDate(page);

  await loginAs(page, 'admin', { email: 'admin@example.com', name: 'Salon Admin' });

  const initialServices = await page.request.get('/api/services').then((r) => r.json());
  const largeBoho = initialServices.find((s: any) => s.name === 'Large Boho Knotless');
  expect(largeBoho).toBeTruthy();

  try {
    // Admin updates base price from $200 (20000) to $215 (21500)
    const updateRes = await page.request.put(`/api/admin/services/${largeBoho.id}`, {
      data: {
        name: largeBoho.name,
        description: largeBoho.description,
        price: 21500,
        duration: largeBoho.duration,
        category: largeBoho.category,
        hair_included: largeBoho.hair_included,
        prep_instructions: largeBoho.prep_instructions,
      },
    });
    expect(updateRes.ok()).toBeTruthy();

    // Verify DB API reflects synced variants and description
    const updatedServices = await page.request.get('/api/services').then((r) => r.json());
    const updatedLargeBoho = updatedServices.find((s: any) => s.id === largeBoho.id);
    expect(updatedLargeBoho.price).toBe(21500);
    expect(updatedLargeBoho.description).toContain('Starting at $215 | Waist (w): $245 | Butt (b): $275');

    const midVar = updatedLargeBoho.variants.find((v: any) => v.name === 'Mid Back');
    const waistVar = updatedLargeBoho.variants.find((v: any) => v.name === 'Waist Length');
    const buttVar = updatedLargeBoho.variants.find((v: any) => v.name === 'Butt Length');
    expect(midVar.price).toBe(21500);
    expect(waistVar.price).toBe(24500);
    expect(buttVar.price).toBe(27500);

    // Verify customer checkout uses the new synced price ($245 for Waist Length -> $215 balance due)
    await page.goto('/');
    await page.getByTestId('open-booking').click();
    await page.getByTestId(`booking-service-${largeBoho.id}`).click();
    await page.getByTestId('booking-length-waist-length').click();
    await page.getByTestId('booking-continue-service').click();
    await page.getByTestId(`booking-day-${bookingDate}`).click();
    await page.getByTestId('booking-time-09-00').click();
    await page.getByTestId('booking-continue-date').click();

    const modal = page.getByTestId('booking-modal');
    await expect(modal).toContainText('Total Service Price');
    await expect(modal).toContainText('$245');
    await expect(modal).toContainText('Remaining Balance Due at Service');
    await expect(modal).toContainText('$215');
  } finally {
    // Restore original $200 price
    await page.request.put(`/api/admin/services/${largeBoho.id}`, {
      data: {
        name: largeBoho.name,
        description: largeBoho.description,
        price: 20000,
        waist_price: 23000,
        butt_price: 26000,
        duration: largeBoho.duration,
        category: largeBoho.category,
        hair_included: largeBoho.hair_included,
        prep_instructions: largeBoho.prep_instructions,
      },
    });
  }
});

