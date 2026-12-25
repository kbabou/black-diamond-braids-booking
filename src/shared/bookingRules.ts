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
  /Waist(?:\s*\(w\))?\s*:\s*\$(\d+(?:\.\d{1,2})?)\s*\|\s*(?:Bud|Butt)(?:\s*\((?:b|bt|butt)\))?\s*:\s*\$(\d+(?:\.\d{1,2})?)/i;

const DESCRIPTION_FULL_PRICE_PATTERN =
  /Starting at\s*\$?(?:\d+(?:\.\d{1,2})?)?\s*\|\s*(Waist(?:\s*\(w\))?)\s*:\s*\$?(?:\d+(?:\.\d{1,2})?)?\s*\|\s*((?:Bud|Butt)(?:\s*\((?:b|bt|butt)\))?)\s*:\s*\$?(?:\d+(?:\.\d{1,2})?)?/i;

function dollarsToCents(value: string): number {
  return Math.round(Number.parseFloat(value) * 100);
}

function formatWholeOrDecimalDollars(cents: number): string {
  const dollars = cents / 100;
  return Number.isInteger(dollars) ? String(dollars) : dollars.toFixed(2);
}

export function syncDescriptionHairLengthPrices(
  description: string | null | undefined,
  pricing: HairLengthPricing | null | undefined,
): string {
  const text = String(description || '');
  if (!pricing || !DESCRIPTION_FULL_PRICE_PATTERN.test(text)) {
    return text;
  }
  return text.replace(
    DESCRIPTION_FULL_PRICE_PATTERN,
    (_, waistLabel, buttLabel) => {
      const normalizedButtLabel = String(buttLabel).replace(/^Bud/i, 'Butt');
      return `Starting at $${formatWholeOrDecimalDollars(pricing['Mid Back'])} | ${waistLabel}: $${formatWholeOrDecimalDollars(pricing['Waist Length'])} | ${normalizedButtLabel}: $${formatWholeOrDecimalDollars(pricing['Butt Length'])}`;
    },
  );
}

const APPROX_SESSION_DURATION_PATTERN = /Approx\.\s*\d+h(?:\s*\d+m)?\s*session\./i;

export function syncDescriptionApproxDuration(
  description: string | null | undefined,
  durationMinutes: number | null | undefined,
): string {
  const text = String(description || '');
  const mins = Number(durationMinutes);
  if (!Number.isFinite(mins) || mins <= 0 || !APPROX_SESSION_DURATION_PATTERN.test(text)) {
    return text;
  }
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const formatted = h === 0 ? `${m}m` : m === 0 ? `${h}h` : `${h}h ${m}m`;
  return text.replace(APPROX_SESSION_DURATION_PATTERN, `Approx. ${formatted} session.`);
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
  const hasValidBasePrice = Number.isFinite(basePrice) && basePrice > 0;
  const variantMap = getHairLengthVariants(service);
  if (variantMap) {
    const rawMid = Number(variantMap.get('Mid Back')?.price);
    const rawWaist = Number(variantMap.get('Waist Length')?.price);
    const rawButt = Number(variantMap.get('Butt Length')?.price);

    const anchorMid = hasValidBasePrice
      ? basePrice
      : (Number.isFinite(rawMid) && rawMid > 0 ? rawMid : 0);

    if (anchorMid > 0) {
      const referenceMid = Number.isFinite(rawMid) && rawMid > 0 ? rawMid : anchorMid;
      const waistDelta = Number.isFinite(rawWaist) && rawWaist >= referenceMid
        ? rawWaist - referenceMid
        : 3000;
      const buttDelta = Number.isFinite(rawButt) && rawButt >= referenceMid + waistDelta
        ? rawButt - referenceMid
        : Math.max(waistDelta, 6000);

      const pricing: HairLengthPricing = {
        'Mid Back': anchorMid,
        'Waist Length': anchorMid + waistDelta,
        'Butt Length': anchorMid + buttDelta,
      };

      if (
        pricing['Mid Back'] > 0 &&
        pricing['Waist Length'] >= pricing['Mid Back'] &&
        pricing['Butt Length'] >= pricing['Waist Length']
      ) {
        return pricing;
      }
    }
  }

  const description = String(service.description || '');
  const match = description.match(LENGTH_PRICE_PATTERN);

  if (!hasValidBasePrice || !match) {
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

  const rawMidDuration = Number(variantMap.get('Mid Back')?.duration);
  const referenceMidDuration = Number.isFinite(rawMidDuration) && rawMidDuration > 0
    ? rawMidDuration
    : baseDuration;

  const durations = HAIR_LENGTH_OPTIONS.reduce((acc, option) => {
    if (option === 'Mid Back') {
      acc[option] = baseDuration;
      return acc;
    }
    const rawDuration = Number(variantMap.get(option)?.duration);
    const delta = Number.isFinite(rawDuration) && rawDuration >= referenceMidDuration
      ? rawDuration - referenceMidDuration
      : LENGTH_EXTRA_MINUTES[option];
    acc[option] = baseDuration + delta;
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

type BusinessHoursDay = { start: string; latest_start?: string; end: string; active: boolean };

const salonDateFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SALON_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
const salonOffsetFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: SALON_TIMEZONE, timeZoneName: 'longOffset',
});

export function getSalonDateKey(date: Date): string {
  const parts = salonDateFormatter.formatToParts(date);
  const part = (type: 'year' | 'month' | 'day') => parts.find((entry) => entry.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function salonTimeOnDate(dateKey: string, time: string): number {
  const wallTime = `${dateKey}T${time}:00`;
  const offsetAt = (date: Date) => salonOffsetFormatter.formatToParts(date)
    .find((part) => part.type === 'timeZoneName')?.value.slice(3) || 'Z';
  const estimate = new Date(`${wallTime}${offsetAt(new Date(`${wallTime}Z`))}`);
  // Check the offset at the actual local time in case it changed on this date.
  return Date.parse(`${wallTime}${offsetAt(estimate)}`);
}

export function getBookingDayHours(dateKey: string, day?: BusinessHoursDay) {
  if (!day?.active) return null;

  const latestStart = day.latest_start || day.end;
  return {
    opensAt: salonTimeOnDate(dateKey, day.start),
    closesAt: salonTimeOnDate(dateKey, day.end),
    latestStartAt: salonTimeOnDate(dateKey, latestStart),
    fivePm: salonTimeOnDate(dateKey, '17:00'),
    sixPm: salonTimeOnDate(dateKey, '18:00'),
    allowsFivePm: latestStart >= '16:00',
  };
}

export function fitsBookingHours(
  startsAt: number,
  durationMinutes: number,
  closingBufferMinutes: number,
  hours: ReturnType<typeof getBookingDayHours>,
  staffChange = false,
): boolean {
  if (!hours) return false;

  const inFivePmHour = startsAt >= hours.fivePm && startsAt < hours.sixPm;
  const eligibleForFivePm = inFivePmHour && hours.allowsFivePm && durationMinutes > 0 && durationMinutes <= 240;
  const withinConfiguredStart = startsAt <= hours.latestStartAt;
  const respectsLatestStart = staffChange
    ? withinConfiguredStart || eligibleForFivePm
    : startsAt < hours.sixPm && (inFivePmHour ? eligibleForFivePm : withinConfiguredStart);
  const endsAt = startsAt + (durationMinutes + closingBufferMinutes) * 60_000;

  return respectsLatestStart && startsAt >= hours.opensAt && endsAt <= hours.closesAt;
}

export function getBookingStartTimes(
  dateKey: string,
  day: BusinessHoursDay | undefined,
  durationMinutes: number,
  bufferMinutes: number,
  now = Date.now(),
): number[] {
  const hours = getBookingDayHours(dateKey, day);
  if (!hours) return [];

  const starts: number[] = [];
  for (let time = hours.opensAt; time < hours.closesAt; time += 60 * 60_000) {
    if (time > now && fitsBookingHours(time, durationMinutes, bufferMinutes, hours)) {
      starts.push(time);
    }
  }
  return starts;
}

export type BusySlot = { booking_date: string; duration: number | string };

export function isStartTimeTaken(
  startsAt: number,
  durationMinutes: number,
  bufferMinutes: number,
  busySlots: BusySlot[],
): boolean {
  const endsAt = startsAt + (durationMinutes + bufferMinutes) * 60_000;
  return busySlots.some((slot) => {
    const busyFrom = new Date(slot.booking_date).getTime();
    const busyUntil = busyFrom + (Number(slot.duration) + bufferMinutes) * 60_000;
    return startsAt < busyUntil && endsAt > busyFrom;
  });
}

export function normalizeBusinessHours(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }

  const normalized: Record<number, Required<BusinessHoursDay>> = {};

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

const SALON_CATEGORY_ORDER: Record<string, number> = {
  knotless: 1,
  cornrows: 2,
  fulani: 3,
  twists: 4,
  braids: 5,
  kids: 6,
  custom: 7,
};

const SALON_SERVICE_PRIORITY: Record<string, number> = {
  'Small Knotless Braids': 10,
  'Small/Medium Knotless Braids': 11,
  'Medium Knotless Braids': 12,
  'Large Knotless Braids': 13,
  'Jumbo Knotless Braids': 14,
  'Small Boho Knotless': 20,
  'Medium Boho Knotless': 21,
  'Large Boho Knotless': 22,
  'Jumbo Boho Knotless': 23,
  '2 Stitch Cornrows': 30,
  '4–5 Stitch Braids': 31,
  '6–7 Stitch Cornrows': 32,
  '8–10 Stitch Cornrows': 33,
  '11–15 Stitch Cornrows': 34,
  'Alicia Keys Stitch (16-21)': 35,
  'Alicia Keys Stitch (16–21)': 35,
  'Alicia Keys Stitch': 35,
  'Stitch Ponytail': 36,
  'Large Braided Pony': 37,
  'Men Braids': 38,
  'Fulani Braids': 40,
  'Medium Fulani Braids': 41,
  'Small Fulani Braids': 42,
  'Boho Fulani Braids': 43,
  'Senegalese Twist': 50,
  'Passion Twist': 51,
  'Kinky Twists': 52,
  'Medium Box Braids': 60,
  'Boho Bob': 61,
  'Miracle Knots': 62,
  'Crochet': 63,
  'Kids Styles (Ages 7–12)': 70,
  'Kids Styles (Ages 6-12)': 71,
  'Custom / Other Style': 80,
};

export function sortServicesForSalonMenu<T extends { name?: string | null; category?: string | null }>(services: T[]): T[] {
  return [...services].sort((a, b) => {
    const nameA = String(a.name || '').trim();
    const nameB = String(b.name || '').trim();
    const prioA = SALON_SERVICE_PRIORITY[nameA];
    const prioB = SALON_SERVICE_PRIORITY[nameB];

    if (prioA !== undefined && prioB !== undefined) {
      return prioA - prioB;
    }

    const catA = SALON_CATEGORY_ORDER[String(a.category || '').trim().toLowerCase()] ?? 50;
    const catB = SALON_CATEGORY_ORDER[String(b.category || '').trim().toLowerCase()] ?? 50;
    if (catA !== catB) {
      return catA - catB;
    }

    if (prioA !== undefined) return -1;
    if (prioB !== undefined) return 1;

    return nameA.localeCompare(nameB, undefined, { numeric: true, sensitivity: 'base' });
  });
}

const RICH_STYLE_DESCRIPTIONS: Record<string, string> = {
  'Large Knotless Braids': 'Lightweight, tension-free large knotless braids with clean, flat parting and natural movement.',
  'Medium Knotless Braids': 'Our signature medium knotless braids — the ideal balance of fullness, versatility, and scalp comfort.',
  'Medium Boho Knotless': 'Medium knotless braids blended with soft, flowing boho curls for an effortless goddess finish.',
  'Large Boho Knotless': 'Large tension-free knotless braids accented with loose boho curly pieces throughout.',
  'Senegalese Twist': 'Smooth, sleek two-strand rope twists with a polished, protective finish and natural drape.',
  '6–7 Stitch Cornrows': '6–7 crisp stitch cornrows with precision feed-in parting for a clean, everyday protective look.',
};

export function getCleanServiceDescription(
  description: string | null | undefined,
  serviceName?: string | null,
): string {
  const cleanName = String(serviceName || '').trim();
  if (!description) {
    return RICH_STYLE_DESCRIPTIONS[cleanName] || 'Professional protective braiding tailored to your look.';
  }
  const cleaned = description
    .replace(/\s*Starting at \$\d+(?:\.\d{1,2})?\s*\|\s*Waist\s*\(w\):\s*\$\d+(?:\.\d{1,2})?\s*\|\s*(?:Bud|Butt)\s*\(b\):\s*\$\d+(?:\.\d{1,2})?\.?/gi, '')
    .replace(/\s*Price depends on length\.?/gi, '')
    .replace(/\s*Approx\.\s*(?:\d+h(?:\s*\d+m)?|\d+m)\s*session\.?/gi, '')
    .trim();

  if (RICH_STYLE_DESCRIPTIONS[cleanName] && cleaned.length < 48) {
    return RICH_STYLE_DESCRIPTIONS[cleanName];
  }
  return cleaned || description.trim();
}

