export const SALON_TIMEZONE = 'America/New_York';
export const DEPOSIT_BASE_AMOUNT_CENTS = 3000;
export const DEPOSIT_PROCESSING_FEE_CENTS = 120;
export const DEPOSIT_AMOUNT_CENTS = DEPOSIT_BASE_AMOUNT_CENTS + DEPOSIT_PROCESSING_FEE_CENTS;
export const DEPOSIT_DISPLAY = '$31.20';
export const DEPOSIT_POLICY_LABEL = '$30 booking deposit + $1.20 card processing fee';
export const BALANCE_PAYMENT_METHODS = 'Zelle, cash, or Cash App';

export const HAIR_LENGTH_OPTIONS = ['Mid Back', 'Waist Length', 'Butt Length'] as const;

export type HairLengthOption = (typeof HAIR_LENGTH_OPTIONS)[number];
const LENGTH_EXTRA_MINUTES: Record<HairLengthOption, number> = {
  'Mid Back': 0,
  'Waist Length': 60,
  'Butt Length': 120,
};

export const BOHO_ADDON_PRICE_CENTS = 2000; // $20.00 extra

type ServiceLike = {
  name?: string | null;
  category?: string | null;
  duration?: number | null;
  description?: string | null;
  price?: number | null;
  variants?: ServiceVariantLike[] | string | null;
};

type HairLengthPricing = Record<HairLengthOption, number>;
type HairLengthDurations = Record<HairLengthOption, number>;
type ServiceVariantLike = {
  name?: string | null;
  label?: string | null;
  price?: number | null;
  duration?: number | null;
  variant_type?: string | null;
  active?: number | boolean | null;
};

const LENGTH_PRICE_PATTERN =
  /Waist\s*\(w\)\s*:\s*\$(\d+(?:\.\d{1,2})?)\s*\|\s*Bud\s*\((?:b|bt|butt)\)\s*:\s*\$(\d+(?:\.\d{1,2})?)/i;

function dollarsToCents(value: string): number {
  return Math.round(Number.parseFloat(value) * 100);
}

function parseVariants(service: ServiceLike | null | undefined): ServiceVariantLike[] {
  if (!service?.variants) return [];
  if (Array.isArray(service.variants)) return service.variants;

  try {
    const parsed = JSON.parse(service.variants);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getHairLengthVariants(service: ServiceLike | null | undefined) {
  const variants = parseVariants(service)
    .filter((variant) => {
      const active = variant.active;
      return (
        variant.variant_type === 'hair_length' &&
        active !== false &&
        active !== 0 &&
        HAIR_LENGTH_OPTIONS.includes(String(variant.name) as HairLengthOption)
      );
    });

  if (variants.length < HAIR_LENGTH_OPTIONS.length) {
    return null;
  }

  const byName = new Map<HairLengthOption, ServiceVariantLike>();
  for (const variant of variants) {
    byName.set(String(variant.name) as HairLengthOption, variant);
  }

  return HAIR_LENGTH_OPTIONS.every((option) => byName.has(option)) ? byName : null;
}

export function getHairLengthPricing(
  service: ServiceLike | null | undefined,
): HairLengthPricing | null {
  if (!service) return null;

  const basePrice = Number(service.price);
  const variantMap = getHairLengthVariants(service);
  if (variantMap) {
    const pricing = HAIR_LENGTH_OPTIONS.reduce((acc, option) => {
      const price = Number(variantMap.get(option)?.price);
      acc[option] = Number.isFinite(price) && price > 0 ? price : basePrice;
      return acc;
    }, {} as HairLengthPricing);

    if (
      pricing['Mid Back'] > 0 &&
      pricing['Waist Length'] >= pricing['Mid Back'] &&
      pricing['Butt Length'] >= pricing['Waist Length']
    ) {
      return pricing;
    }
  }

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

function getHairLengthDurations(service: ServiceLike | null | undefined): HairLengthDurations | null {
  const baseDuration = Number(service?.duration || 0);
  const variantMap = getHairLengthVariants(service);
  if (!variantMap || !Number.isFinite(baseDuration) || baseDuration <= 0) {
    return null;
  }

  const durations = HAIR_LENGTH_OPTIONS.reduce((acc, option) => {
    const duration = Number(variantMap.get(option)?.duration);
    acc[option] = Number.isFinite(duration) && duration > 0
      ? duration
      : baseDuration + LENGTH_EXTRA_MINUTES[option];
    return acc;
  }, {} as HairLengthDurations);

  return durations['Waist Length'] >= durations['Mid Back'] && durations['Butt Length'] >= durations['Waist Length']
    ? durations
    : null;
}

export function serviceSupportsHairLength(service: ServiceLike | null | undefined): boolean {
  return getHairLengthPricing(service) !== null;
}

export function serviceSupportsBohoOption(service: ServiceLike | string | null | undefined): boolean {
  if (!service) return false;
  const name = typeof service === 'string' ? service : String(service.name || '');
  return name.trim().toLowerCase() === 'small/medium knotless braids';
}

export function getBohoExtraPriceCents(
  service: ServiceLike | string | null | undefined,
  hasBoho: boolean | null | undefined,
): number {
  if (!hasBoho || !serviceSupportsBohoOption(service)) {
    return 0;
  }
  return BOHO_ADDON_PRICE_CENTS;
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
  if (!normalized) return 0;

  const durations = getHairLengthDurations(service);
  if (durations) {
    return durations[normalized] - durations['Mid Back'];
  }

  return LENGTH_EXTRA_MINUTES[normalized];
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
  hasBoho?: boolean | null,
): number {
  const basePrice = Number(service?.price || 0);
  const normalized = normalizeHairLengthSelection(service, hairLength);
  const pricing = getHairLengthPricing(service);
  const lengthPrice = normalized && pricing ? pricing[normalized] : basePrice;
  const bohoExtra = getBohoExtraPriceCents(service, hasBoho);

  return lengthPrice + bohoExtra;
}

export function getEffectiveDurationMinutes(
  service: ServiceLike | null | undefined,
  hairLength: string | null | undefined,
): number {
  const baseDuration = Number(service?.duration || 0);
  const normalized = normalizeHairLengthSelection(service, hairLength);
  const durations = getHairLengthDurations(service);
  if (normalized && durations) {
    return durations[normalized];
  }
  return baseDuration + getHairLengthExtraMinutes(service, hairLength);
}

export function calculateBalanceDueCents(servicePriceCents: number): number {
  if (servicePriceCents === 0) return 0;
  return Math.max(servicePriceCents - DEPOSIT_BASE_AMOUNT_CENTS, 0);
}

export function formatCurrencyCents(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export function isServicePriceCompatibleWithDeposit(priceCents: number): boolean {
  return priceCents === 0 || priceCents >= DEPOSIT_BASE_AMOUNT_CENTS;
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

export function isCustomStyleService(
  service: { name?: string | null; category?: string | null; requires_quote?: boolean | number | null; price?: number | null } | null | undefined
): boolean {
  if (!service) return false;
  const name = String(service.name || '').trim().toLowerCase();
  const category = String(service.category || '').trim().toLowerCase();
  return (
    name.includes('custom') ||
    category === 'custom' ||
    Boolean(service.requires_quote) ||
    service.price === 0
  );
}

export const MAX_RESCHEDULES_PER_BOOKING = 1;
export const DEFAULT_RESCHEDULE_WINDOW_HOURS = 48;
export const LATE_ARRIVAL_GRACE_MINUTES = 15;

export function canRescheduleBooking(booking: {
  reschedule_count?: number | null;
  status?: string | null;
  booking_type?: string | null;
} | null | undefined): { allowed: boolean; reason?: string } {
  if (!booking) return { allowed: false, reason: "Booking not found" };
  if (booking.status !== 'confirmed' && booking.status !== 'pending') {
    return { allowed: false, reason: "Only active bookings can be rescheduled" };
  }
  if (booking.booking_type && booking.booking_type !== 'appointment') {
    return { allowed: false, reason: "Requests must be confirmed by the studio before rescheduling." };
  }
  if ((booking.reschedule_count || 0) >= MAX_RESCHEDULES_PER_BOOKING) {
    return {
      allowed: false,
      reason: "This appointment has already been rescheduled once. Per salon policy, clients are allowed one grace reschedule. Further changes require forfeiting the deposit and booking a new appointment."
    };
  }
  return { allowed: true };
}

export function isWithinRescheduleWindow(
  bookingDate: string | Date,
  windowHours = DEFAULT_RESCHEDULE_WINDOW_HOURS,
  now = Date.now()
): boolean {
  const appointmentTime = new Date(bookingDate).getTime();
  if (!Number.isFinite(appointmentTime)) return false;
  return appointmentTime - now >= windowHours * 60 * 60 * 1000;
}

