export const SALON_TIMEZONE = 'America/New_York';
export const DEPOSIT_AMOUNT_CENTS = 3120;

export const HAIR_LENGTH_OPTIONS = ['Mid Back', 'Waist Length', 'Butt Length'] as const;

export type HairLengthOption = (typeof HAIR_LENGTH_OPTIONS)[number];
const LENGTH_EXTRA_MINUTES: Record<HairLengthOption, number> = {
  'Mid Back': 0,
  'Waist Length': 60,
  'Butt Length': 120,
};

type ServiceLike = {
  name?: string | null;
  category?: string | null;
  duration?: number | null;
  description?: string | null;
  price?: number | null;
};

type HairLengthPricing = Record<HairLengthOption, number>;

const LENGTH_PRICE_PATTERN =
  /Waist\s*\(w\)\s*:\s*\$(\d+(?:\.\d{1,2})?)\s*\|\s*Bud\s*\((?:b|bt|butt)\)\s*:\s*\$(\d+(?:\.\d{1,2})?)/i;

function dollarsToCents(value: string): number {
  return Math.round(Number.parseFloat(value) * 100);
}

export function getHairLengthPricing(
  service: ServiceLike | null | undefined,
): HairLengthPricing | null {
  if (!service) return null;

  const basePrice = Number(service.price);
  const description = String(service.description || '');
  const match = description.match(LENGTH_PRICE_PATTERN);

  if (!Number.isFinite(basePrice) || basePrice <= 0 || !match) {
    return null;
  }

  const waistPrice = dollarsToCents(match[1]);
  const buttPrice = dollarsToCents(match[2]);
  if (waistPrice < basePrice || buttPrice < waistPrice) {
    return null;
  }

  return {
    'Mid Back': basePrice,
    'Waist Length': waistPrice,
    'Butt Length': buttPrice,
  };
}

export function serviceSupportsHairLength(service: ServiceLike | null | undefined): boolean {
  return getHairLengthPricing(service) !== null;
}

export function normalizeHairLengthSelection(
  service: ServiceLike | null | undefined,
  hairLength: string | null | undefined,
): HairLengthOption | null {
  if (!serviceSupportsHairLength(service) || !hairLength) {
    return null;
  }

  return HAIR_LENGTH_OPTIONS.includes(hairLength as HairLengthOption)
    ? (hairLength as HairLengthOption)
    : null;
}

export function getHairLengthExtraMinutes(
  service: ServiceLike | null | undefined,
  hairLength: string | null | undefined,
): number {
  const normalized = normalizeHairLengthSelection(service, hairLength);
  return normalized ? LENGTH_EXTRA_MINUTES[normalized] : 0;
}

export function getHairLengthExtraPriceCents(
  service: ServiceLike | null | undefined,
  hairLength: string | null | undefined,
): number {
  const normalized = normalizeHairLengthSelection(service, hairLength);
  const pricing = getHairLengthPricing(service);
  if (!normalized || !pricing) {
    return 0;
  }

  return pricing[normalized] - pricing['Mid Back'];
}

export function getEffectivePriceCents(
  service: ServiceLike | null | undefined,
  hairLength: string | null | undefined,
): number {
  const basePrice = Number(service?.price || 0);
  const normalized = normalizeHairLengthSelection(service, hairLength);
  const pricing = getHairLengthPricing(service);
  if (!normalized || !pricing) {
    return basePrice;
  }

  return pricing[normalized];
}

export function getEffectiveDurationMinutes(
  service: ServiceLike | null | undefined,
  hairLength: string | null | undefined,
): number {
  const baseDuration = Number(service?.duration || 0);
  return baseDuration + getHairLengthExtraMinutes(service, hairLength);
}

export function isServicePriceCompatibleWithDeposit(priceCents: number): boolean {
  return priceCents === 0 || priceCents >= DEPOSIT_AMOUNT_CENTS;
}

export function isValidTimeString(value: unknown): value is string {
  return typeof value === 'string' && /^([01]\d|2[0-3]):([0-5]\d)$/.test(value);
}

export function normalizeBusinessHours(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const normalized: Record<number, { start: string; latest_start: string; end: string; active: boolean }> = {};

  for (let day = 0; day <= 6; day += 1) {
    const rawDay = (value as Record<string, unknown>)[String(day)] ?? (value as Record<number, unknown>)[day];

    if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) {
      return null;
    }

    const start = (rawDay as Record<string, unknown>).start;
    const end = (rawDay as Record<string, unknown>).end;
    const latestStart = (rawDay as Record<string, unknown>).latest_start ?? end;
    const active = Boolean((rawDay as Record<string, unknown>).active);

    if (!isValidTimeString(start) || !isValidTimeString(end) || !isValidTimeString(latestStart)) {
      return null;
    }

    if (active && start >= end) {
      return null;
    }

    if (active && (latestStart < start || latestStart > end)) {
      return null;
    }

    normalized[day] = { start, latest_start: latestStart, end, active };
  }

  return normalized;
}
