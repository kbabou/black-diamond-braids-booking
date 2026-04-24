import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEPOSIT_BASE_AMOUNT_CENTS,
  DEPOSIT_AMOUNT_CENTS,
  getEffectiveDurationMinutes,
  getEffectivePriceCents,
  getHairLengthExtraPriceCents,
  isServicePriceCompatibleWithDeposit,
  normalizeBusinessHours,
  normalizeHairLengthSelection,
  serviceSupportsHairLength,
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
