import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEPOSIT_AMOUNT_CENTS,
  getEffectiveDurationMinutes,
  isServicePriceCompatibleWithDeposit,
  normalizeBusinessHours,
  normalizeHairLengthSelection,
  serviceSupportsHairLength,
} from '../src/shared/bookingRules';

test('hair length rules only apply to eligible services', () => {
  const knotless = { name: 'Medium Knotless Braids', category: 'Knotless', duration: 300 };
  const kids = { name: 'Kids Styles', category: 'Kids', duration: 120 };

  assert.equal(serviceSupportsHairLength(knotless), true);
  assert.equal(serviceSupportsHairLength(kids), false);
  assert.equal(normalizeHairLengthSelection(knotless, 'Waist Length'), 'Waist Length');
  assert.equal(normalizeHairLengthSelection(kids, 'Waist Length'), null);
});

test('effective duration includes the selected hair length adjustment', () => {
  const service = { name: 'Medium Boho Knotless', category: 'Knotless', duration: 360 };

  assert.equal(getEffectiveDurationMinutes(service, 'Mid Back'), 360);
  assert.equal(getEffectiveDurationMinutes(service, 'Waist Length'), 420);
  assert.equal(getEffectiveDurationMinutes(service, 'Butt Length'), 480);
});

test('paid services must be at least the configured deposit amount', () => {
  assert.equal(isServicePriceCompatibleWithDeposit(0), true);
  assert.equal(isServicePriceCompatibleWithDeposit(DEPOSIT_AMOUNT_CENTS), true);
  assert.equal(isServicePriceCompatibleWithDeposit(DEPOSIT_AMOUNT_CENTS - 1), false);
});

test('business hours normalization rejects malformed schedules', () => {
  const valid = normalizeBusinessHours({
    0: { start: '09:00', end: '17:00', active: false },
    1: { start: '09:00', end: '17:00', active: true },
    2: { start: '09:00', end: '17:00', active: true },
    3: { start: '09:00', end: '17:00', active: true },
    4: { start: '09:00', end: '17:00', active: true },
    5: { start: '09:00', end: '17:00', active: true },
    6: { start: '09:00', end: '17:00', active: true },
  });
  const invalid = normalizeBusinessHours({
    0: { start: '18:00', end: '09:00', active: true },
  });

  assert.ok(valid);
  assert.equal(valid?.[1].start, '09:00');
  assert.equal(invalid, null);
});
