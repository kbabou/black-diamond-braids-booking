export const SALON_TIMEZONE = 'America/New_York';
export const DEPOSIT_AMOUNT_CENTS = 3120;

export const HAIR_LENGTH_OPTIONS = ['Mid Back', 'Waist Length', 'Butt Length'] as const;

export type HairLengthOption = (typeof HAIR_LENGTH_OPTIONS)[number];

const LENGTH_EXCLUDED_KEYWORDS = ['bob', 'men', 'kid', 'child', 'boy', 'girl'];
const LENGTH_EXTRA_MINUTES: Record<HairLengthOption, number> = {
  'Mid Back': 0,
  'Waist Length': 60,
  'Butt Length': 120,
};

type ServiceLike = {
  name?: string | null;
  category?: string | null;
  duration?: number | null;
};

export function serviceSupportsHairLength(service: ServiceLike | null | undefined): boolean {
  if (!service) return false;
  const haystack = `${service.name || ''} ${service.category || ''}`.toLowerCase();
  return !LENGTH_EXCLUDED_KEYWORDS.some((keyword) => haystack.includes(keyword));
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

  const normalized: Record<number, { start: string; end: string; active: boolean }> = {};

  for (let day = 0; day <= 6; day += 1) {
    const rawDay = (value as Record<string, unknown>)[String(day)] ?? (value as Record<number, unknown>)[day];

    if (!rawDay || typeof rawDay !== 'object' || Array.isArray(rawDay)) {
      return null;
    }

    const start = (rawDay as Record<string, unknown>).start;
    const end = (rawDay as Record<string, unknown>).end;
    const active = Boolean((rawDay as Record<string, unknown>).active);

    if (!isValidTimeString(start) || !isValidTimeString(end)) {
      return null;
    }

    if (active && start >= end) {
      return null;
    }

    normalized[day] = { start, end, active };
  }

  return normalized;
}
