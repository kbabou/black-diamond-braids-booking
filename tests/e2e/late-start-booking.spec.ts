import { expect, test } from '@playwright/test';

import { getSalonDateKey, SALON_TIMEZONE } from '../../src/shared/bookingRules';
import {
  acceptDepositPolicyIfVisible,
  beforeEachTest,
  chooseBookingDate,
  fillBookingDetails,
  loginAs,
  openBookingModal,
} from './helpers';

test.use({ timezoneId: 'America/Los_Angeles' });

function futureStudioDate(daysFromToday: number) {
  const date = new Date(`${getSalonDateKey(new Date())}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + daysFromToday);
  return date.toISOString().slice(0, 10);
}

function studioStart(date: string, hour: number, minute = 0) {
  const time = new Date(`${date}T22:00:00Z`);
  const studioHour = Number(new Intl.DateTimeFormat('en-US', {
    timeZone: SALON_TIMEZONE, hour: '2-digit', hourCycle: 'h23',
  }).format(time));
  time.setUTCMinutes((hour - studioHour) * 60 + minute);
  return time.toISOString();
}

test('customers can book and reschedule a four-hour appointment during the 5 p.m. studio hour', async ({ page, request }) => {
  const originalSettings = await (await request.get('/api/settings')).json();
  await request.get('/api/test/login?role=admin');
  const saveHours = async (value: unknown) => {
    const response = await request.post('/api/admin/settings', { data: { key: 'business_hours', value } });
    expect(response.ok()).toBeTruthy();
  };
  const studioHours = Object.fromEntries(Array.from({ length: 7 }, (_, day) => [day, {
    start: '09:00', latest_start: '16:00', end: day >= 1 && day <= 3 ? '22:00' : '23:00', active: true,
  }]));

  try {
    await saveHours(studioHours);
    await beforeEachTest(request, page);
    const bookingDate = futureStudioDate(1);
    const moveDate = futureStudioDate(2);
    const laterDate = futureStudioDate(3);
    const details = { name: 'Late Start Tester', email: 'late-start@example.com', phone: '4045550187' };
    const services = await (await request.get('/api/services')).json();
    const service = services.find(({ name }: { name: string }) => name === 'Jumbo Knotless Braids');
    const checkoutAt = (date: string, hairLength: string) => page.request.post('/api/create-checkout-session', {
      data: {
        serviceId: service.id, date, hairLength, depositPolicyAccepted: true,
        customerName: details.name, customerEmail: details.email, customerPhone: details.phone,
      },
    });

    await openBookingModal(page);
    await page.getByTestId('booking-modal').getByRole('button', { name: /Jumbo Knotless Braids/i }).click();
    await page.getByTestId('booking-length-waist-length').click();
    await page.getByTestId('booking-continue-service').click();
    await chooseBookingDate(page, bookingDate);
    await expect(page.getByTestId('booking-time-16-00')).toBeEnabled();
    await expect(page.getByTestId('booking-time-17-00')).toHaveCount(0);
    expect((await checkoutAt(studioStart(bookingDate, 17), 'Waist Length')).status()).toBe(400);

    await page.getByTestId('booking-back-to-service').click();
    await page.getByTestId('booking-length-mid-back').click();
    await page.getByTestId('booking-continue-service').click();
    await chooseBookingDate(page, bookingDate);
    await expect(page.getByTestId('booking-time-18-00')).toHaveCount(0);
    await page.getByRole('button', { name: '05:00 PM', exact: true }).click();
    await page.getByTestId('booking-continue-date').click();
    await fillBookingDetails(page, details);
    await acceptDepositPolicyIfVisible(page);
    const checkoutResponse = page.waitForResponse('/api/create-checkout-session');
    await page.getByTestId('booking-submit').click();
    await expect(page.getByTestId('booking-success-modal')).toContainText('5:00 PM ET');
    const { booking } = await (await checkoutResponse).json();
    expect(booking.date).toBe(studioStart(bookingDate, 17));

    const laterDay = new Date(laterDate).getUTCDay();
    await saveHours({ ...studioHours, [laterDay]: { ...studioHours[laterDay], latest_start: '20:00', end: '23:00' } });
    await loginAs(page, 'customer', { email: details.email, name: details.name });
    const afterCutoffMove = await page.request.post('/api/bookings/reschedule', {
      data: { bookingId: booking.id, date: studioStart(laterDate, 18) },
    });
    expect(afterCutoffMove.status()).toBe(409);

    const manageUrl = `/manage?token=${booking.manageToken}`;
    await page.goto(manageUrl);
    const newDateText = new Intl.DateTimeFormat('en-US', { dateStyle: 'long', timeZone: 'UTC' })
      .format(new Date(moveDate));
    await page.getByPlaceholder('Choose a new date').fill(newDateText);
    await page.getByRole('button', { name: '05:00 PM', exact: true }).click();
    const rescheduleResponse = page.waitForResponse(`/api/manage-booking/${booking.manageToken}/reschedule`);
    await page.getByRole('button', { name: 'Reschedule Appointment', exact: true }).click();
    expect((await (await rescheduleResponse).json()).booking_date).toBe(studioStart(moveDate, 17));

    const longCheckout = await checkoutAt(studioStart(bookingDate, 9), 'Waist Length');
    expect(longCheckout.ok()).toBeTruthy();
    const { booking: longBooking } = await longCheckout.json();
    const longMove = await page.request.post(`/api/manage-booking/${longBooking.manageToken}/reschedule`, {
      data: { date: studioStart(laterDate, 17, 59) },
    });
    expect(longMove.status()).toBe(409);
    expect((await checkoutAt(studioStart(laterDate, 18), 'Mid Back')).status()).toBe(400);
    expect((await checkoutAt(studioStart(laterDate, 17, 59), 'Mid Back')).ok()).toBeTruthy();
  } finally {
    await saveHours(originalSettings.business_hours);
  }
});
