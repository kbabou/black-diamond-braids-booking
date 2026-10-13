import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEPOSIT_BASE_AMOUNT_CENTS,
  DEPOSIT_AMOUNT_CENTS,
  BOHO_ADDON_PRICE_CENTS,
  getEffectiveDurationMinutes,
  getEffectivePriceCents,
  getHairLengthExtraPriceCents,
  getBohoExtraPriceCents,
  serviceSupportsBohoOption,
  calculateBalanceDueCents,
  formatCurrencyCents,
  isServicePriceCompatibleWithDeposit,
  normalizeBusinessHours,
  normalizeHairLengthSelection,
  serviceSupportsHairLength,
  isCustomStyleService,
  MAX_RESCHEDULES_PER_BOOKING,
  DEFAULT_RESCHEDULE_WINDOW_HOURS,
  LATE_ARRIVAL_GRACE_MINUTES,
  canRescheduleBooking,
  isWithinRescheduleWindow,
} from '../src/shared/bookingRules';

test('hair length rules only apply to eligible services', () => {
  const knotless = {
    name: 'Medium Knotless Braids',
    category: 'Knotless',
    duration: 300,
    price: 20000,
    description: 'Medium knotless braids. Starting at $200 | Waist (w): $230 | Bud (b): $260.',
  };
  const kids = {
    name: 'Kids Styles',
    category: 'Kids',
    duration: 120,
    price: 10000,
    description: 'Braids for kids ages 10–15 years. Style and final price discussed at appointment. Starting price.',
  };
  const miracleKnots = {
    name: 'Miracle Knots',
    category: 'Braids',
    duration: 300,
    price: 20000,
    description: 'Miracle knots are a viral, DIY-friendly hair braiding technique used to create boho braids.',
  };

  assert.equal(serviceSupportsHairLength(knotless), true);
  assert.equal(serviceSupportsHairLength(kids), false);
  assert.equal(serviceSupportsHairLength(miracleKnots), false);
  assert.equal(normalizeHairLengthSelection(knotless, 'Waist Length'), 'Waist Length');
  assert.equal(normalizeHairLengthSelection(kids, 'Waist Length'), null);
});

test('effective duration includes the selected hair length adjustment', () => {
  const service = {
    name: 'Medium Boho Knotless',
    category: 'Knotless',
    duration: 360,
    price: 22000,
    description: 'Medium boho knotless braids. Starting at $220 | Waist (w): $250 | Bud (b): $280.',
  };

  assert.equal(getEffectiveDurationMinutes(service, 'Mid Back'), 360);
  assert.equal(getEffectiveDurationMinutes(service, 'Waist Length'), 420);
  assert.equal(getEffectiveDurationMinutes(service, 'Butt Length'), 480);
});

test('effective price reflects the selected hair length surcharge', () => {
  const service = {
    name: 'Medium Boho Knotless',
    category: 'Knotless',
    duration: 360,
    price: 22000,
    description: 'Medium boho knotless braids. Starting at $220 | Waist (w): $250 | Bud (b): $280.',
  };

  assert.equal(getHairLengthExtraPriceCents(service, 'Mid Back'), 0);
  assert.equal(getHairLengthExtraPriceCents(service, 'Waist Length'), 3000);
  assert.equal(getHairLengthExtraPriceCents(service, 'Butt Length'), 6000);
  assert.equal(getEffectivePriceCents(service, 'Mid Back'), 22000);
  assert.equal(getEffectivePriceCents(service, 'Waist Length'), 25000);
  assert.equal(getEffectivePriceCents(service, 'Butt Length'), 28000);
});

test('boho option rules apply to Small/Medium Knotless Braids for $20 extra', () => {
  const smallMedKnotless = {
    name: 'Small/Medium Knotless Braids',
    category: 'Knotless',
    duration: 330,
    price: 22000,
    description: 'Small/Medium knotless braids — a fuller, detailed look. Starting at $220 | Waist (w): $250 | Bud (b): $280.',
  };
  const mediumKnotless = {
    name: 'Medium Knotless Braids',
    category: 'Knotless',
    duration: 300,
    price: 20000,
  };

  assert.equal(serviceSupportsBohoOption(smallMedKnotless), true);
  assert.equal(serviceSupportsBohoOption(mediumKnotless), false);

  assert.equal(getBohoExtraPriceCents(smallMedKnotless, true), BOHO_ADDON_PRICE_CENTS);
  assert.equal(getBohoExtraPriceCents(smallMedKnotless, false), 0);
  assert.equal(getBohoExtraPriceCents(mediumKnotless, true), 0);

  // Without Boho:
  assert.equal(getEffectivePriceCents(smallMedKnotless, 'Mid Back', false), 22000);
  assert.equal(getEffectivePriceCents(smallMedKnotless, 'Waist Length', false), 25000);
  assert.equal(getEffectivePriceCents(smallMedKnotless, 'Butt Length', false), 28000);

  // With Boho ($20 = 2000 cents extra):
  assert.equal(getEffectivePriceCents(smallMedKnotless, 'Mid Back', true), 24000);
  assert.equal(getEffectivePriceCents(smallMedKnotless, 'Waist Length', true), 27000);
  assert.equal(getEffectivePriceCents(smallMedKnotless, 'Butt Length', true), 30000);
});

test('balance due calculation computes correct remaining balance after deposit', () => {
  // $220 service: deposit base $30 -> remaining balance $190
  assert.equal(calculateBalanceDueCents(22000), 19000);
  assert.equal(formatCurrencyCents(calculateBalanceDueCents(22000)), '$190.00');

  // $270 service (Waist + Boho): deposit base $30 -> remaining balance $240
  assert.equal(calculateBalanceDueCents(27000), 24000);
  assert.equal(formatCurrencyCents(calculateBalanceDueCents(27000)), '$240.00');

  // $300 service (Butt + Boho): deposit base $30 -> remaining balance $270
  assert.equal(calculateBalanceDueCents(30000), 27000);
  assert.equal(formatCurrencyCents(calculateBalanceDueCents(30000)), '$270.00');

  // Consultation (0 cents)
  assert.equal(calculateBalanceDueCents(0), 0);
});

test('paid services must be at least the configured deposit amount', () => {
  assert.equal(isServicePriceCompatibleWithDeposit(0), true);
  assert.equal(DEPOSIT_AMOUNT_CENTS, 3120);
  assert.equal(isServicePriceCompatibleWithDeposit(DEPOSIT_BASE_AMOUNT_CENTS), true);
  assert.equal(isServicePriceCompatibleWithDeposit(DEPOSIT_BASE_AMOUNT_CENTS - 1), false);
});

test('business hours normalization rejects malformed schedules', () => {
  const valid = normalizeBusinessHours({
    0: { start: '09:00', latest_start: '16:00', end: '17:00', active: false },
    1: { start: '09:00', latest_start: '16:00', end: '17:00', active: true },
    2: { start: '09:00', latest_start: '16:00', end: '17:00', active: true },
    3: { start: '09:00', latest_start: '16:00', end: '17:00', active: true },
    4: { start: '09:00', latest_start: '16:00', end: '17:00', active: true },
    5: { start: '09:00', latest_start: '16:00', end: '17:00', active: true },
    6: { start: '09:00', latest_start: '16:00', end: '17:00', active: true },
  });
  const invalid = normalizeBusinessHours({
    0: { start: '09:00', latest_start: '18:00', end: '17:00', active: true },
  });

  assert.ok(valid);
  assert.equal(valid?.[1].start, '09:00');
  assert.equal(valid?.[1].latest_start, '16:00');
  assert.equal(invalid, null);
});

test('consultation services are price-compatible with zero deposit and preserve zero balance due', () => {
  assert.equal(isServicePriceCompatibleWithDeposit(0), true);
  assert.equal(calculateBalanceDueCents(0), 0);
});

test('isCustomStyleService detects custom styles regardless of price ($50 or $0)', () => {
  assert.equal(isCustomStyleService({ name: 'Custom / Other Style', price: 5000, category: 'Custom' }), true);
  assert.equal(isCustomStyleService({ name: 'Custom / Other Style', price: 0, category: 'Custom' }), true);
  assert.equal(isCustomStyleService({ name: 'Any Other', price: 20000, category: 'Custom' }), true);
  assert.equal(isCustomStyleService({ name: 'Special Request', price: 10000, requires_quote: 1 }), true);
  assert.equal(isCustomStyleService({ name: '2 Stitch Cornrows', price: 5000, category: 'Cornrows' }), false);
});

test('salon late arrival grace period is exactly 15 minutes', () => {
  assert.equal(LATE_ARRIVAL_GRACE_MINUTES, 15);
});

test('canRescheduleBooking permits 1 reschedule and denies subsequent reschedules with forfeit deposit policy', () => {
  const freshBooking = {
    status: 'confirmed',
    booking_type: 'appointment',
    reschedule_count: 0,
  };
  const canRescheduleFirst = canRescheduleBooking(freshBooking);
  assert.equal(canRescheduleFirst.allowed, true);

  const alreadyRescheduledBooking = {
    status: 'confirmed',
    booking_type: 'appointment',
    reschedule_count: 1,
  };
  const canRescheduleSecond = canRescheduleBooking(alreadyRescheduledBooking);
  assert.equal(canRescheduleSecond.allowed, false);
  assert.match(canRescheduleSecond.reason || '', /already been rescheduled once/i);
  assert.match(canRescheduleSecond.reason || '', /forfeiting the deposit/i);

  const unconfirmedBooking = {
    status: 'pending',
    booking_type: 'request',
    reschedule_count: 0,
  };
  const canRescheduleUnconfirmed = canRescheduleBooking(unconfirmedBooking);
  assert.equal(canRescheduleUnconfirmed.allowed, false);

  const cancelledBooking = {
    status: 'cancelled',
    booking_type: 'appointment',
    reschedule_count: 0,
  };
  assert.equal(canRescheduleBooking(cancelledBooking).allowed, false);
});

test('isWithinRescheduleWindow enforces 48-hour cutoff', () => {
  const now = new Date('2026-10-15T12:00:00Z').getTime();

  // 50 hours in future -> allowed
  const fiftyHoursAway = new Date(now + 50 * 60 * 60 * 1000).toISOString();
  assert.equal(isWithinRescheduleWindow(fiftyHoursAway, DEFAULT_RESCHEDULE_WINDOW_HOURS, now), true);

  // 48 hours in future -> allowed (boundary)
  const exactly48HoursAway = new Date(now + 48 * 60 * 60 * 1000).toISOString();
  assert.equal(isWithinRescheduleWindow(exactly48HoursAway, DEFAULT_RESCHEDULE_WINDOW_HOURS, now), true);

  // 47 hours in future -> denied
  const fortySevenHoursAway = new Date(now + 47 * 60 * 60 * 1000).toISOString();
  assert.equal(isWithinRescheduleWindow(fortySevenHoursAway, DEFAULT_RESCHEDULE_WINDOW_HOURS, now), false);

  // 12 hours in future -> denied
  const twelveHoursAway = new Date(now + 12 * 60 * 60 * 1000).toISOString();
  assert.equal(isWithinRescheduleWindow(twelveHoursAway, DEFAULT_RESCHEDULE_WINDOW_HOURS, now), false);
});


