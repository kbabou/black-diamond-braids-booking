import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEPOSIT_BASE_AMOUNT_CENTS,
  DEPOSIT_AMOUNT_CENTS,
  BOHO_ADDON_PRICE_CENTS,
  fitsBookingHours,
  getBookingDayHours,
  getBookingStartTimes,
  isStartTimeTaken,
  getEffectiveDurationMinutes,
  getEffectivePriceCents,
  getSalonDateKey,
  getHairLengthExtraPriceCents,
  getHairLengthPricing,
  getBohoExtraPriceCents,
  serviceSupportsBohoOption,
  calculateBalanceDueCents,
  formatCurrencyCents,
  isServicePriceCompatibleWithDeposit,
  normalizeBusinessHours,
  normalizeHairLengthSelection,
  serviceSupportsHairLength,
  syncDescriptionApproxDuration,
  syncDescriptionHairLengthPrices,
  isCustomStyleService,
  MAX_RESCHEDULES_PER_BOOKING,
  DEFAULT_RESCHEDULE_WINDOW_HOURS,
  LATE_ARRIVAL_GRACE_MINUTES,
  canRescheduleBooking,
  isWithinRescheduleWindow,
  sortServicesForSalonMenu,
  getCleanServiceDescription,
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

test('the 5 p.m. hour is open to appointments of at most four hours in studio time', () => {
  const day = { start: '09:00', latest_start: '16:00', end: '23:00', active: true };
  const summer = getBookingDayHours('2027-07-08', day);
  const winter = getBookingDayHours('2027-01-07', day);
  const summerTime = (time: string) => Date.parse(`2027-07-08T${time}-04:00`);

  assert.equal(fitsBookingHours(summerTime('16:00:00'), 300, 0, summer), true);
  assert.equal(fitsBookingHours(summerTime('16:01:00'), 240, 0, summer), false);
  assert.equal(fitsBookingHours(summerTime('17:00:00'), 240, 0, summer), true);
  assert.equal(fitsBookingHours(summerTime('17:00:00'), 241, 0, summer), false);
  assert.equal(fitsBookingHours(summerTime('17:59:59'), 240, 0, summer), true);
  assert.equal(fitsBookingHours(Date.parse('2027-01-07T22:00:00Z'), 240, 0, winter), true);
  assert.equal(getSalonDateKey(new Date('2027-01-08T02:59:00Z')), '2027-01-07');

  const laterCutoff = getBookingDayHours('2027-07-08', { ...day, latest_start: '20:00' });
  assert.equal(fitsBookingHours(summerTime('17:59:00'), 241, 0, laterCutoff), false);
  assert.equal(fitsBookingHours(summerTime('18:00:00'), 60, 0, laterCutoff), false);
});

test('late appointments still respect closing, buffer, earlier cutoffs, and closed days', () => {
  const day = { start: '09:30', latest_start: '16:00', end: '22:00', active: true };
  const date = '2027-07-08';
  const fiveThirty = Date.parse('2027-07-08T21:30:00Z');
  const hours = getBookingDayHours(date, day);
  assert.equal(fitsBookingHours(fiveThirty, 240, 30, hours), true);
  assert.equal(fitsBookingHours(fiveThirty, 240, 31, hours), false);
  assert.equal(fitsBookingHours(fiveThirty, 240, 0, getBookingDayHours(date, { ...day, end: '21:00' })), false);
  assert.equal(fitsBookingHours(fiveThirty, 240, 0, getBookingDayHours(date, { ...day, latest_start: '15:00' })), false);
  assert.deepEqual(getBookingStartTimes(date, { ...day, active: false }, 240, 0, 0), []);
  assert.equal(getBookingStartTimes(date, day, 240, 0, 0).at(-1), fiveThirty);
  assert.equal(getBookingStartTimes(date, day, 241, 0, 0).at(-1), Date.parse('2027-07-08T19:30:00Z'));
});

test('consultation services are price-compatible with zero deposit and preserve zero balance due', () => {
  assert.equal(isServicePriceCompatibleWithDeposit(0), true);
  assert.equal(calculateBalanceDueCents(0), 0);
});

test('isCustomStyleService detects custom styles regardless of price ($30 deposit, $50, or $0)', () => {
  assert.equal(isCustomStyleService({ name: 'Custom / Other Style', price: 3000, category: 'Custom' }), true);
  assert.equal(isServicePriceCompatibleWithDeposit(3000), true);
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

test('Large Boho Knotless variant pricing calculates $200 for Mid Back with $170 balance due', () => {
  const largeBoho = {
    id: 15,
    name: 'Large Boho Knotless',
    category: 'Knotless',
    duration: 300,
    price: 20000,
    variants: [
      { id: 1, service_id: 15, name: 'Mid Back', price: 20000, duration: 300, variant_type: 'hair_length' },
      { id: 2, service_id: 15, name: 'Waist Length', price: 23000, duration: 360, variant_type: 'hair_length' },
      { id: 3, service_id: 15, name: 'Butt Length', price: 26000, duration: 420, variant_type: 'hair_length' },
    ],
  };

  // Mid Back: $200 total -> $30 deposit -> $170 balance due
  const midBackPrice = getEffectivePriceCents(largeBoho, 'Mid Back');
  assert.equal(midBackPrice, 20000);
  assert.equal(calculateBalanceDueCents(midBackPrice), 17000);
  assert.equal(formatCurrencyCents(calculateBalanceDueCents(midBackPrice)), '$170.00');

  // Waist Length: $230 total -> $30 deposit -> $200 balance due
  const waistPrice = getEffectivePriceCents(largeBoho, 'Waist Length');
  assert.equal(waistPrice, 23000);
  assert.equal(calculateBalanceDueCents(waistPrice), 20000);
  assert.equal(formatCurrencyCents(calculateBalanceDueCents(waistPrice)), '$200.00');

  // Butt Length: $260 total -> $30 deposit -> $230 balance due
  const buttPrice = getEffectivePriceCents(largeBoho, 'Butt Length');
  assert.equal(buttPrice, 26000);
  assert.equal(calculateBalanceDueCents(buttPrice), 23000);
  assert.equal(formatCurrencyCents(calculateBalanceDueCents(buttPrice)), '$230.00');
});

test('getHairLengthPricing and getEffectiveDurationMinutes anchor to service base price/duration even if DB variants are stale', () => {
  // Simulates the exact production scenario where Large Boho Knotless base price was updated to $200 (20000) and duration to 270m,
  // while DB variants still had old $185/$215/$245 (18500/21500/24500) and 300/360/420m.
  const desyncedService = {
    id: 15,
    name: 'Large Boho Knotless',
    category: 'Knotless',
    duration: 270,
    price: 20000,
    variants: [
      { id: 1, service_id: 15, name: 'Mid Back', price: 18500, duration: 300, variant_type: 'hair_length' },
      { id: 2, service_id: 15, name: 'Waist Length', price: 21500, duration: 360, variant_type: 'hair_length' },
      { id: 3, service_id: 15, name: 'Butt Length', price: 24500, duration: 420, variant_type: 'hair_length' },
    ],
  };

  assert.equal(getEffectivePriceCents(desyncedService, 'Mid Back'), 20000);
  assert.equal(getEffectivePriceCents(desyncedService, 'Waist Length'), 23000);
  assert.equal(getEffectivePriceCents(desyncedService, 'Butt Length'), 26000);

  assert.equal(getEffectiveDurationMinutes(desyncedService, 'Mid Back'), 270);
  assert.equal(getEffectiveDurationMinutes(desyncedService, 'Waist Length'), 330);
  assert.equal(getEffectiveDurationMinutes(desyncedService, 'Butt Length'), 390);
});

test('LENGTH_PRICE_PATTERN supports both Bud (b) and Butt (b) and syncDescriptionHairLengthPrices updates description text', () => {
  const senegaleseTwist = {
    name: 'Senegalese Twist',
    category: 'Twists',
    duration: 360,
    price: 20000,
    description: 'Classic Senegalese twists. Starting at $200 | Waist (w): $230 | Butt (b): $260.',
  };

  const pricing = getHairLengthPricing(senegaleseTwist);
  assert.deepEqual(pricing, {
    'Mid Back': 20000,
    'Waist Length': 23000,
    'Butt Length': 26000,
  });

  const updatedDesc = syncDescriptionHairLengthPrices(senegaleseTwist.description, {
    'Mid Back': 21000,
    'Waist Length': 24000,
    'Butt Length': 27500,
  });
  assert.equal(
    updatedDesc,
    'Classic Senegalese twists. Starting at $210 | Waist (w): $240 | Butt (b): $275.',
  );

  assert.equal(
    syncDescriptionApproxDuration(
      'Alicia Keys inspired stitch cornrow style. Starting price — final price depends on size & pattern. Approx. 3h 20m session.',
      210,
    ),
    'Alicia Keys inspired stitch cornrow style. Starting price — final price depends on size & pattern. Approx. 3h 30m session.',
  );
  assert.equal(
    syncDescriptionApproxDuration(
      'Stitch cornrows leading into a polished ponytail. Starting price — final price may vary. Approx. 3h 20m session.',
      200,
    ),
    'Stitch cornrows leading into a polished ponytail. Starting price — final price may vary. Approx. 3h 20m session.',
  );
});

test('sortServicesForSalonMenu orders Knotless first, Cornrows numerically, and Custom last', () => {
  const unsorted = [
    { name: 'Custom / Other Style', category: 'Custom' },
    { name: '11–15 Stitch Cornrows', category: 'Cornrows' },
    { name: '2 Stitch Cornrows', category: 'Cornrows' },
    { name: 'Medium Knotless Braids', category: 'Knotless' },
    { name: '6–7 Stitch Cornrows', category: 'Cornrows' },
  ];

  const sorted = sortServicesForSalonMenu(unsorted);
  assert.deepEqual(
    sorted.map((s) => s.name),
    [
      'Medium Knotless Braids',
      '2 Stitch Cornrows',
      '6–7 Stitch Cornrows',
      '11–15 Stitch Cornrows',
      'Custom / Other Style',
    ],
  );
});

test('getCleanServiceDescription removes redundant length and duration suffixes and enriches terse descriptions', () => {
  assert.equal(
    getCleanServiceDescription(
      'Large knotless braids. Starting at $165 | Waist (w): $190 | Butt (b): $215.',
      'Large Knotless Braids',
    ),
    'Lightweight, tension-free large knotless braids with clean, flat parting and natural movement.',
  );

  assert.equal(
    getCleanServiceDescription(
      'Alicia Keys inspired stitch cornrow style. Starting price — final price depends on size & pattern. Approx. 3h 20m session.',
      'Alicia Keys Stitch',
    ),
    'Alicia Keys inspired stitch cornrow style. Starting price — final price depends on size & pattern.',
  );
});


test('a start time is taken only when the appointment and buffer overlap a busy slot', () => {
  const at = (time: string) => Date.parse(`2027-01-28T${time}:00-05:00`);
  const busy = [{ booking_date: new Date(at('12:00')).toISOString(), duration: 60 }];

  assert.equal(isStartTimeTaken(at('11:00'), 60, 0, busy), false);
  assert.equal(isStartTimeTaken(at('13:00'), 60, 0, busy), false);
  assert.equal(isStartTimeTaken(at('12:00'), 60, 0, busy), true);
  assert.equal(isStartTimeTaken(at('10:00'), 180, 0, busy), true);
  assert.equal(isStartTimeTaken(at('11:00'), 60, 15, busy), true);
  assert.equal(isStartTimeTaken(at('13:00'), 60, 15, busy), true);
  assert.equal(isStartTimeTaken(at('11:00'), 60, 0, []), false);
});
