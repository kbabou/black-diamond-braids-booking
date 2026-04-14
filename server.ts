import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import Stripe from "stripe";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { Resend } from 'resend';
import nodemailer from 'nodemailer'; // ADDED: Gmail SMTP — free, no domain needed
import dns from "dns";
import jwt from "jsonwebtoken";
import cookieParser from "cookie-parser";
import { OAuth2Client } from "google-auth-library";
import crypto from "crypto";
import http from "http";
import { Server } from "socket.io";
import {
  DEPOSIT_AMOUNT_CENTS,
  getEffectiveDurationMinutes,
  getEffectivePriceCents,
  isServicePriceCompatibleWithDeposit,
  normalizeBusinessHours,
  normalizeHairLengthSelection,
  SALON_TIMEZONE,
  serviceSupportsHairLength,
} from "./src/shared/bookingRules";

if (!process.env.TZ) {
  process.env.TZ = SALON_TIMEZONE;
}

// Force IPv4 resolution globally to prevent ENETUNREACH errors on IPv6-enabled networks like Render
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder("ipv4first");
}

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DB_PATH = process.env.DB_PATH || (process.env.NODE_ENV === "production" ? "/data/salon.db" : "salon.db");
const db = new Database(DB_PATH);
console.log(`[DB] Using database at: ${DB_PATH}`);

// ADDED: Enable WAL mode for better concurrent read performance
db.pragma("journal_mode = WAL");

// Initialize database
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT UNIQUE NOT NULL,
    name TEXT,
    google_id TEXT UNIQUE,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS magic_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL,
    token TEXT UNIQUE NOT NULL,
    expires_at DATETIME NOT NULL
  );

  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    price INTEGER NOT NULL,
    duration INTEGER NOT NULL,
    category TEXT
  );

  CREATE TABLE IF NOT EXISTS gallery (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    image_url TEXT NOT NULL,
    category TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER,
    user_id INTEGER,
    service_name_snapshot TEXT,
    service_price_snapshot INTEGER,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    booking_date TEXT NOT NULL,
    duration INTEGER NOT NULL DEFAULT 60,
    status TEXT DEFAULT 'pending',
    payment_intent_id TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (service_id) REFERENCES services (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
  );

  -- ADDED: Table for temporary slot holds during checkout to prevent double booking
  CREATE TABLE IF NOT EXISTS slot_holds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_date TEXT NOT NULL,
    duration INTEGER NOT NULL,
    session_id TEXT UNIQUE NOT NULL,
    expires_at DATETIME NOT NULL
  );
`);

// Migrations: Add columns to bookings if they don't exist
try { db.exec("ALTER TABLE bookings ADD COLUMN user_id INTEGER REFERENCES users(id)"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN duration INTEGER NOT NULL DEFAULT 60"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN created_at DATETIME DEFAULT CURRENT_TIMESTAMP"); } catch (e) {}
// ADDED: phone number so we can text/call clients for confirmation or details
try { db.exec("ALTER TABLE bookings ADD COLUMN customer_phone TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN hair_length TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN hair_color TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN service_name_snapshot TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN service_price_snapshot INTEGER"); } catch (e) {}

// Blocked slots table — admin can block times for phone/walk-in bookings
try {
  db.exec(`CREATE TABLE IF NOT EXISTS blocked_slots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_date TEXT NOT NULL,
    duration INTEGER NOT NULL DEFAULT 60,
    label TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
} catch (e) {}

// ADDED: Unique index on payment_intent_id to prevent duplicate bookings from page refreshes
try {
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_payment_intent ON bookings(payment_intent_id) WHERE payment_intent_id IS NOT NULL");
} catch (e) {}

// Seed services only if empty
// UPDATED: Prices and services match the official price list (photos on file).
// w = waist length, b = bud (butt) length — prices increase by length.
// To reset services: delete salon.db locally, or run DELETE FROM services; in production console.
const serviceCount = db.prepare("SELECT COUNT(*) as count FROM services").get() as any;
if (serviceCount.count === 0) {
  const insert = db.prepare("INSERT INTO services (name, description, price, duration, category) VALUES (?, ?, ?, ?, ?)");

  // ── CORNROWS / STITCH BRAIDS ──────────────────────────────
  insert.run(
    "2 Stitch Cornrows",
    "2 clean stitch cornrows. Neat, protective, and low-maintenance.",
    5000, 60, "Cornrows"
  );
  insert.run(
    "6–7 Stitch Cornrows",
    "6–7 stitch cornrows. A classic everyday protective style.",
    10000, 120, "Cornrows"
  );
  insert.run(
    "8–10 Stitch Cornrows",
    "8–10 stitch cornrows. Fuller coverage with clean, precise lines.",
    12000, 150, "Cornrows"
  );
  insert.run(
    "10–15 Stitch Cornrows",
    "10–15 stitch cornrows. Maximum detail and full-head coverage.",
    15000, 180, "Cornrows"
  );
  insert.run(
    "Alicia Keys Stitch",
    "Alicia Keys inspired stitch cornrow style. Starting price — final price depends on size & pattern. Approx. 3h 20m session.",
    16500, 200, "Cornrows"
  );
  insert.run(
    "Stitch Ponytail",
    "Stitch cornrows leading into a polished ponytail. Starting price — final price may vary. Approx. 3h 20m session.",
    16500, 200, "Cornrows"
  );
  insert.run(
    "Men Braids",
    "Clean, professional braids for men. Price and duration may vary based on style.",
    6000, 90, "Cornrows"
  );
  insert.run(
    "Large Braided Pony",
    "Bold large braided ponytail. Great statement style.",
    14000, 120, "Cornrows"
  );

  // ── KNOTLESS BRAIDS ───────────────────────────────────────
  // Prices shown are starting (shoulder length). w = waist, b = bud (butt) length.
  insert.run(
    "Jumbo Knotless Braids",
    "Jumbo knotless braids — thick, bold, and tension-free. Starting price is waist length.",
    15500, 240, "Knotless"
  );
  insert.run(
    "Large Knotless Braids",
    "Large knotless braids. Starting price (shoulder) — price increases by length.",
    17500, 270, "Knotless"
  );
  insert.run(
    "Medium Knotless Braids",
    "Medium knotless braids. Starting at $200 | Waist (w): $230 | Bud (b): $260.",
    20000, 300, "Knotless"
  );
  insert.run(
    "Small/Medium Knotless Braids",
    "Small/Medium knotless braids — a fuller, detailed look. Starting at $220 | Waist (w): $250 | Bud (b): $280.",
    22000, 330, "Knotless"
  );
  insert.run(
    "Small Knotless Braids",
    "Small knotless braids for maximum fullness and length. Starting at $240 | Waist (w): $270 | Bud (b): $300.",
    24000, 360, "Knotless"
  );
  insert.run(
    "Jumbo Boho Knotless",
    "Jumbo boho knotless with gorgeous curly ends. Starting price is waist length.",
    16500, 270, "Knotless"
  );
  insert.run(
    "Large Boho Knotless",
    "Large boho knotless braids with curly boho ends. Starting price (shoulder) — price increases by length.",
    18500, 300, "Knotless"
  );
  insert.run(
    "Medium Boho Knotless",
    "Medium boho knotless braids. Starting at $220 | Waist (w): $250 | Bud (b): $280.",
    22000, 360, "Knotless"
  );
  insert.run(
    "Small Boho Knotless",
    "Small boho knotless braids — the most detailed boho style. Starting at $250 | Waist (w): $280 | Bud (b): $310.",
    25000, 420, "Knotless"
  );

  // ── FULANI BRAIDS ─────────────────────────────────────────
  insert.run(
    "Medium Fulani Braids",
    "Beautiful Fulani style braids with intricate patterns. Starting at $200 | Waist (w): $230 | Bud (b): $260.",
    20000, 300, "Fulani"
  );
  insert.run(
    "Boho Fulani Braids",
    "Fulani braids with stunning boho curly ends. Starting at $220 | Waist (w): $250 | Bud (b): $280.",
    22000, 330, "Fulani"
  );
  insert.run(
    "Small Fulani Braids",
    "Small Fulani braids with fine detail. Starting at $220 | Waist (w): $250 | Bud (b): $280.",
    22000, 330, "Fulani"
  );
  // ── TWISTS ────────────────────────────────────────────────
  insert.run(
    "Passion Twist",
    "Mid-back length passion twists. Hair NOT included — please purchase 9 packs of Bohemian hair by Freetress before your appointment. Starting price.",
    20000, 400, "Twists"
  );
  insert.run(
    "Senegalese Twist",
    "Classic Senegalese twists. Starting at $200 | Waist (w): $230 | Bud (b): $260.",
    20000, 350, "Twists"
  );
  insert.run(
    "Kinky Twists",
    "Two-strand twists with a more textured, coiled appearance, using Marley or Afro-kinky hair.",
    20000, 120, "Twists"
  );
  insert.run(
    "Boho Bob",
    "Summer is a great time to try new hairstyles, like the easy-to-wear Boho Bob Knotless.",
    20000, 300, "Braids"
  );
  insert.run(
    "Miracle Knots",
    "Miracle knots are a viral, DIY-friendly hair braiding technique used to create boho braids.",
    20000, 300, "Braids"
  );
  insert.run(
    "Medium Box Braids",
    "Square-sectioned individual braids that deliver serious style and protection. Versatile, long-lasting style.",
    20000, 300, "Braids"
  );

  // ── KIDS & CUSTOM ─────────────────────────────────────────
  insert.run(
    "Kids Styles (Ages 6-12)",
    "Braids for kids ages 6-12 years. Style and final price discussed at appointment. Starting price.",
    10000, 200, "Kids"
  );
  insert.run(
    "Custom / Other Style",
    "Don't see your style? Book this slot and we'll discuss your look! Final price determined after consultation.",
    0, 240, "Custom"
  );
}

// Seed gallery only if empty
const galleryCount = db.prepare("SELECT COUNT(*) as count FROM gallery").get() as any;
if (galleryCount.count === 0) {
  const insertGallery = db.prepare("INSERT INTO gallery (title, image_url, category) VALUES (?, ?, ?)");
  insertGallery.run("Knotless Braids", "https://i.postimg.cc/hPSbR18n/IMG_6951_2.jpg", "Knotless");
  insertGallery.run("Boho Braids", "https://i.postimg.cc/ZKzLRhrH/IMG_7058.jpg", "Boho");
  insertGallery.run("Stitch Braids", "https://i.postimg.cc/wxFRL8J8/IMG_6948.jpg", "Cornrows");
  insertGallery.run("Fulani Braids", "https://i.postimg.cc/65DShSJR/IMG_6975.jpg", "Braids");
}

// Seed settings only if empty
const settingsCount = db.prepare("SELECT COUNT(*) as count FROM settings").get() as any;
if (settingsCount.count === 0) {
  const insertSetting = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
  insertSetting.run("business_hours", JSON.stringify({
    1: { start: "09:00", latest_start: "20:00", end: "20:00", active: true },
    2: { start: "09:00", latest_start: "20:00", end: "20:00", active: true },
    3: { start: "09:00", latest_start: "20:00", end: "20:00", active: true },
    4: { start: "09:00", latest_start: "20:00", end: "20:00", active: true },
    5: { start: "09:00", latest_start: "20:00", end: "20:00", active: true },
    6: { start: "09:00", latest_start: "20:00", end: "20:00", active: true },
    0: { start: "09:00", latest_start: "20:00", end: "20:00", active: false }
  }));
}
// Seed buffer_minutes setting if not exists
try {
  const bufferExists = db.prepare("SELECT id FROM settings WHERE key = 'buffer_minutes'").get();
  if (!bufferExists) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('buffer_minutes', '15')").run();
  }
} catch (e) {}

const app = express();

// ADDED: Stripe webhook needs raw body BEFORE express.json() parses it
// We conditionally parse: raw for webhooks, JSON for everything else
app.use((req, res, next) => {
  if (req.path === '/api/stripe-webhook') {
    express.raw({ type: 'application/json' })(req, res, next);
  } else {
    express.json({ limit: '1mb' })(req, res, next);
  }
});

const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: process.env.NODE_ENV === "production" ? false : "*", // CHANGED: restrict CORS in production
    methods: ["GET", "POST"]
  }
});
app.use(cookieParser());

const PORT = Number(process.env.PORT) || 3000;
const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const E2E_TEST_MODE = process.env.E2E_TEST_MODE === "1";

// CHANGED: Warn loudly if using fallback JWT secret in production
const JWT_SECRET = process.env.JWT_SECRET || (() => {
  if (process.env.NODE_ENV === "production") {
    console.error("CRITICAL: JWT_SECRET not set in production! Set it in environment variables.");
  }
  return "salon-dev-secret-" + crypto.randomBytes(16).toString("hex");
})();

const googleClient = process.env.VITE_GOOGLE_CLIENT_ID ? new OAuth2Client(process.env.VITE_GOOGLE_CLIENT_ID) : null;
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;

// Studio inbox — receives admin copy of every booking
const STUDIO_EMAIL = process.env.STUDIO_EMAIL || "studio@example.com";

// ── Gmail SMTP transporter (FREE — no domain needed) ──────────
// Uses studio@example.com as the sender.
// Requires GMAIL_USER + GMAIL_APP_PASSWORD env vars.
// Get app password: myaccount.google.com → Security → App Passwords
const gmailTransporter = (process.env.GMAIL_USER && process.env.GMAIL_APP_PASSWORD)
  ? nodemailer.createTransport({
      service: 'gmail',
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    })
  : null;

// Helper: send an email via Gmail (primary) or Resend (fallback)
async function sendEmail({ to, subject, html }: { to: string; subject: string; html: string }) {
  // Try Gmail first — works for any recipient, completely free
  if (gmailTransporter) {
    await gmailTransporter.sendMail({
      from: `"Black Diamond Braids" <${process.env.GMAIL_USER}>`,
      to,
      subject,
      html,
    });
    return;
  }
  // Fallback: Resend (only works for verified domains / account email on free plan)
  if (resend) {
    await resend.emails.send({ from: 'onboarding@resend.dev', to, subject, html });
    return;
  }
  throw new Error('No email provider configured. Set GMAIL_USER + GMAIL_APP_PASSWORD or RESEND_API_KEY.');
}
// CHANGED: Support comma-separated list of admin emails (e.g. "email1@x.com,email2@x.com")
// Set env var ADMIN_EMAILS (plural) for multiple admins, or ADMIN_EMAIL for one.
const ADMIN_EMAILS: string[] = (
  process.env.ADMIN_EMAILS || process.env.ADMIN_EMAIL || "owner@example.com"
)
  .split(',')
  .map(e => e.trim().toLowerCase())
  .filter(Boolean);

const isAdminEmail = (email: string): boolean =>
  ADMIN_EMAILS.includes((email || '').toLowerCase());

// ──────────────────────────────────────────────────
// ADDED: Simple in-memory rate limiter
// ──────────────────────────────────────────────────
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

function rateLimit(windowMs: number, maxRequests: number) {
  return (req: any, res: any, next: any) => {
    const key = req.ip + req.path;
    const now = Date.now();
    const entry = rateLimitMap.get(key);

    if (!entry || now > entry.resetAt) {
      rateLimitMap.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }

    if (entry.count >= maxRequests) {
      return res.status(429).json({ error: "Too many requests. Please try again later." });
    }

    entry.count++;
    next();
  };
}

// Clean up rate limit entries periodically
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of rateLimitMap) {
    if (now > entry.resetAt) rateLimitMap.delete(key);
  }
}, 60000);

// ──────────────────────────────────────────────────
// ADDED: Input validation helpers
// ──────────────────────────────────────────────────
function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function sanitizeString(str: string, maxLen: number = 500): string {
  if (typeof str !== 'string') return '';
  return str.trim().slice(0, maxLen);
}

function isValidUrl(url: string): boolean {
  try {
    new URL(url);
    return url.startsWith('http://') || url.startsWith('https://');
  } catch {
    return false;
  }
}

function isValidPhoneNumber(phone: string): boolean {
  const digits = phone.replace(/[^\d]/g, '');
  return digits.length >= 10 && digits.length <= 15;
}

function getOptionalAuthenticatedUser(req: any, res?: any) {
  const token = req.cookies?.auth_token;
  if (!token) return null;

  try {
    return jwt.verify(token, JWT_SECRET) as any;
  } catch {
    if (res) {
      res.clearCookie("auth_token", { path: "/" });
    }
    return null;
  }
}

function isValidServicePayload(price: number, duration: number) {
  if (!Number.isFinite(price) || price < 0) {
    return "Valid price required";
  }

  if (!Number.isFinite(duration) || duration < 15 || duration > 1440) {
    return "Duration must be between 15 and 1440 minutes";
  }

  if (!isServicePriceCompatibleWithDeposit(Math.round(price))) {
    return `Paid services must be at least $${(DEPOSIT_AMOUNT_CENTS / 100).toFixed(2)} to cover the required deposit.`;
  }

  return null;
}

function hasScheduleConflict(
  dateStr: string,
  durationMins: number,
  options?: { excludeSessionId?: string; excludeBookingId?: number | string | null },
) {
  const date = new Date(dateStr);
  const requestedStart = date.getTime();
  if (Number.isNaN(requestedStart)) return true;

  const bufferMins = getBufferMinutes();
  const requestedEnd = requestedStart + (durationMins + bufferMins) * 60 * 1000;
  const requestedEndSeconds = Math.floor(requestedEnd / 1000);
  const requestedStartSeconds = Math.floor(requestedStart / 1000);

  let bookingQuery = `
    SELECT id FROM bookings
    WHERE status != 'cancelled'
    AND strftime('%s', booking_date) IS NOT NULL
    AND CAST(strftime('%s', booking_date) AS INTEGER) < ?
    AND CAST(strftime('%s', booking_date, '+' || (duration + ?) || ' minutes') AS INTEGER) > ?
  `;
  const bookingParams: Array<number | string> = [requestedEndSeconds, bufferMins, requestedStartSeconds];

  if (options?.excludeBookingId != null) {
    bookingQuery += " AND id != ?";
    bookingParams.push(options.excludeBookingId);
  }

  const bookingOverlaps = db.prepare(bookingQuery).all(...bookingParams);
  if (bookingOverlaps.length > 0) return true;

  cleanExpiredHolds();
  let holdQuery = `
    SELECT id FROM slot_holds
    WHERE CAST(strftime('%s', booking_date) AS INTEGER) < ?
    AND CAST(strftime('%s', booking_date, '+' || duration || ' minutes') AS INTEGER) > ?
    AND CAST(strftime('%s', expires_at) AS INTEGER) > strftime('%s', 'now')
  `;
  const holdParams: Array<number | string> = [requestedEndSeconds, requestedStartSeconds];

  if (options?.excludeSessionId) {
    holdQuery += " AND session_id != ?";
    holdParams.push(options.excludeSessionId);
  }

  const holdOverlaps = db.prepare(holdQuery).all(...holdParams);
  if (holdOverlaps.length > 0) return true;

  const blockedOverlaps = db.prepare(`
    SELECT id FROM blocked_slots
    WHERE CAST(strftime('%s', booking_date) AS INTEGER) < ?
    AND CAST(strftime('%s', booking_date, '+' || duration || ' minutes') AS INTEGER) > ?
  `).all(requestedEndSeconds, requestedStartSeconds);

  return blockedOverlaps.length > 0;
}

// ──────────────────────────────────────────────────
// Auth Middleware
// ──────────────────────────────────────────────────
const authenticate = (req: any, res: any, next: any) => {
  const token = req.cookies.auth_token;
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    req.user = decoded;
    next();
  } catch (err) {
    res.clearCookie("auth_token"); // ADDED: Clear invalid/expired tokens
    res.status(401).json({ error: "Invalid or expired token" });
  }
};

const authenticateAdmin = (req: any, res: any, next: any) => {
  authenticate(req, res, () => {
    // CHANGED: check against ADMIN_EMAILS array instead of single string
    if (!isAdminEmail(req.user.email)) {
      return res.status(403).json({ error: "Forbidden: Admin access required" });
    }
    next();
  });
};

// ──────────────────────────────────────────────────
// Cookie helper — FIXED: sameSite "lax" for normal use, "none" only if cross-site needed
// ──────────────────────────────────────────────────
function setAuthCookie(res: any, token: string) {
  const isProduction = process.env.NODE_ENV === "production";
  res.cookie("auth_token", token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? "strict" : "lax", // FIXED: was "none" which breaks without HTTPS
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: "/",
  });
}

// ──────────────────────────────────────────────────
// Email
// ──────────────────────────────────────────────────
// UPDATED: Sends TWO emails — one to the customer, one to the studio inbox.
// Added: phone number, tangle-free notice, 20-min grace period, non-refundable notice.
async function sendConfirmationEmail(booking: {
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  serviceName: string;
  date: string;
  isTBD: boolean;
  isPending?: boolean;
  hairLength?: string;
  hairColor?: string;
}) {
  console.log(`[Email] Preparing confirmation email for ${booking.customerEmail}...`);
  if (!gmailTransporter && !resend) {
    console.log("[Email] No email provider configured. Set GMAIL_USER + GMAIL_APP_PASSWORD (free) or RESEND_API_KEY.");
    return;
  }

  const safeName    = sanitizeString(booking.customerName, 100);
  const safeService = sanitizeString(booking.serviceName, 100);
  const safePhone   = booking.customerPhone ? sanitizeString(booking.customerPhone, 20) : 'Not provided';
  const safeLength  = booking.hairLength || null;
  const safeColor   = booking.hairColor || null;
  const heading = booking.isPending ? 'Consultation Request Received' : 'Booking Confirmed!';
  const intro = booking.isPending
    ? `We received your request for <strong>Black Diamond Braids & Weaves</strong>. We'll review the style details and confirm the appointment shortly.`
    : `Thank you for choosing <strong>Black Diamond Braids & Weaves</strong>! Your appointment is locked in and we can't wait to see you.`;
  const formattedDate = new Date(booking.date).toLocaleString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true, timeZone: SALON_TIMEZONE
  });

  // ── CUSTOMER EMAIL ────────────────────────────────────────
  const customerHtml = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eee; border-radius: 12px;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h1 style="color: #ff0090; margin: 0; font-size: 28px;">✨ ${heading}</h1>
        <p style="color: #666; margin-top: 6px;">Black Diamond Braids & Weaves</p>
      </div>

      <p>Hi <strong>${safeName}</strong>,</p>
      <p>${intro}</p>

      <div style="background: #fafafa; padding: 18px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #ff0090;">
        <p style="margin: 6px 0;"><strong>📌 Service:</strong> ${safeService}</p>
        <p style="margin: 6px 0;"><strong>📅 Date & Time:</strong> ${formattedDate} (ET)</p>
        ${safeLength ? `<p style="margin: 6px 0;"><strong>📏 Hair Length:</strong> ${safeLength}</p>` : ''}
        ${safeColor ? `<p style="margin: 6px 0;"><strong>🎨 Hair Color:</strong> ${safeColor}</p>` : ''}
        <p style="margin: 6px 0;"><strong>📍 Location:</strong> 123 Example St, Marietta, GA 30067<br/>
          <span style="font-size: 12px; color: #888;">(Private home-based studio — full arrival instructions below)</span>
        </p>
      </div>

      ${booking.isTBD ? `
        <p style="color: #666; font-style: italic;">📝 Since you selected a custom style, we will reach out to you soon to discuss the details, final price, and appointment confirmation.</p>
      ` : `
        <p>✅ Your <strong>$31.20 deposit</strong> has been received and is <strong>non-refundable</strong>. The remaining balance is due at the time of your appointment.</p>
      `}

      <div style="background: #fff8e1; padding: 16px; border-radius: 10px; margin: 20px 0; border: 1px solid #ffe082;">
        <h3 style="margin: 0 0 10px 0; color: #f57f17;">📋 Please Read Before Your Appointment</h3>
        <ul style="margin: 0; padding-left: 20px; color: #555; line-height: 1.8;">
          <li><strong>Come tangle-free:</strong> Please make sure your hair is washed, fully detangled, and stretched before arriving. This keeps your session on schedule.</li>
          <li><strong>Grace period:</strong> There is a <strong>20-minute grace period</strong> for late arrivals. After 20 minutes, your appointment may be cancelled and your deposit will be forfeited.</li>
          <li><strong>Deposit policy:</strong> Your $30 deposit is <strong>non-refundable</strong> under all circumstances.</li>
        </ul>
      </div>

      <p>Questions? Call or text us at <strong>(555) 010-0000</strong> or email <a href="mailto:studio@example.com">studio@example.com</a></p>

      <hr style="border: 0; border-top: 1px solid #eee; margin: 30px 0;" />
      <p style="font-size: 12px; color: #999; text-align: center;">
        Black Diamond Braids & Weaves · 123 Example St, Marietta, GA 30067
      </p>
    </div>
  `;

  // ── ADMIN NOTIFICATION EMAIL ──────────────────────────────
  const adminHtml = `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eee; border-radius: 12px;">
      <h2 style="color: #ff0090;">🔔 New Booking Received!</h2>
      <div style="background: #f9f9f9; padding: 16px; border-radius: 10px; margin: 16px 0;">
        <p style="margin: 6px 0;"><strong>Client:</strong> ${safeName}</p>
        <p style="margin: 6px 0;"><strong>Email:</strong> ${booking.customerEmail}</p>
        <p style="margin: 6px 0;"><strong>Phone:</strong> ${safePhone}</p>
        <p style="margin: 6px 0;"><strong>Service:</strong> ${safeService}</p>
        <p style="margin: 6px 0;"><strong>Date & Time:</strong> ${formattedDate} (ET)</p>
        ${safeLength ? `<p style="margin: 6px 0;"><strong>Hair Length:</strong> ${safeLength}</p>` : ''}
        ${safeColor ? `<p style="margin: 6px 0;"><strong>Hair Color:</strong> ${safeColor}</p>` : ''}
        <p style="margin: 6px 0;"><strong>Deposit:</strong> ${booking.isTBD ? 'No deposit (Custom/TBD style)' : '$30 received ✅'}</p>
      </div>
      <p style="font-size: 12px; color: #999;">This is an automated notification from your Black Diamond Braids booking system.</p>
    </div>
  `;

  try {
    // Send both emails concurrently via Gmail (free) or Resend (fallback)
    await Promise.all([
      sendEmail({
        to: booking.customerEmail,
        subject: booking.isPending
          ? '📝 Consultation Request Received – Black Diamond Braids'
          : '✅ Booking Confirmed – Black Diamond Braids',
        html: customerHtml,
      }),
      sendEmail({
        to: STUDIO_EMAIL,
        subject: `🔔 New Booking: ${safeName} – ${safeService} on ${formattedDate}`,
        html: adminHtml,
      }),
    ]);
    console.log(`[Email] ✓ Confirmation sent to ${booking.customerEmail} + studio`);
  } catch (error) {
    console.error(`[Email] Failed to send emails:`, error);
  }
}

// ──────────────────────────────────────────────────
// Cancellation Email
// ──────────────────────────────────────────────────
async function sendCancellationEmail(booking: {
  customerName: string;
  customerEmail: string;
  serviceName: string;
  date: string;
}) {
  console.log(`[Email] Preparing cancellation email for ${booking.customerEmail}...`);
  const safeName = sanitizeString(booking.customerName, 200);
  const safeService = sanitizeString(booking.serviceName, 200);
  const formattedDate = new Date(booking.date).toLocaleString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: 'numeric', minute: '2-digit', timeZone: SALON_TIMEZONE
  });

  const customerHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; background: #111; color: #fff; padding: 32px; border-radius: 20px;">
      <h2 style="color: #ff0090;">Appointment Cancelled</h2>
      <p>Hi ${safeName},</p>
      <p>Your appointment has been <strong>cancelled</strong>.</p>
      <div style="background: #1a1a1a; padding: 16px; border-radius: 12px; margin: 16px 0;">
        <p style="margin: 6px 0;"><strong>Service:</strong> ${safeService}</p>
        <p style="margin: 6px 0;"><strong>Date & Time:</strong> ${formattedDate} (ET)</p>
      </div>
      <p style="color: #ff6b6b; font-size: 14px;"><strong>Reminder:</strong> Deposits are non-refundable per our booking policy.</p>
      <p>If you'd like to rebook, visit <a href="https://blackdiamondbraids.com" style="color: #ff0090;">blackdiamondbraids.com</a></p>
      <p>Questions? Call or text us at <strong>(555) 010-0000</strong> or email <a href="mailto:studio@example.com" style="color: #ff0090;">studio@example.com</a></p>
    </div>
  `;

  const adminHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 500px; margin: 0 auto; background: #111; color: #fff; padding: 32px; border-radius: 20px;">
      <h2 style="color: #ff6b6b;">❌ Booking Cancelled</h2>
      <div style="background: #1a1a1a; padding: 16px; border-radius: 12px; margin: 16px 0;">
        <p style="margin: 6px 0;"><strong>Client:</strong> ${safeName}</p>
        <p style="margin: 6px 0;"><strong>Email:</strong> ${booking.customerEmail}</p>
        <p style="margin: 6px 0;"><strong>Service:</strong> ${safeService}</p>
        <p style="margin: 6px 0;"><strong>Date & Time:</strong> ${formattedDate} (ET)</p>
      </div>
    </div>
  `;

  try {
    await Promise.all([
      sendEmail({ to: booking.customerEmail, subject: '❌ Appointment Cancelled – Black Diamond Braids', html: customerHtml }),
      sendEmail({ to: STUDIO_EMAIL, subject: `❌ Cancelled: ${safeName} – ${safeService} on ${formattedDate}`, html: adminHtml }),
    ]);
    console.log(`[Email] ✓ Cancellation sent to ${booking.customerEmail} + studio`);
  } catch (error) {
    console.error(`[Email] Failed to send cancellation emails:`, error);
  }
}

// ──────────────────────────────────────────────────
// Slot availability — IMPROVED: also checks temporary holds
// ──────────────────────────────────────────────────
function cleanExpiredHolds() {
  db.prepare("DELETE FROM slot_holds WHERE CAST(strftime('%s', expires_at) AS INTEGER) < strftime('%s', 'now')").run();
}

function getBufferMinutes(): number {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'buffer_minutes'").get() as any;
    return row ? parseInt(row.value) || 0 : 0;
  } catch { return 0; }
}

function isSlotAvailable(
  dateStr: string,
  durationMins: number,
  options?: { excludeSessionId?: string; excludeBookingId?: number | string | null },
) {
  const date = new Date(dateStr);
  const requestedStart = date.getTime();
  if (isNaN(requestedStart)) return false;
  const bufferMins = getBufferMinutes();
  const requestedEnd = requestedStart + (durationMins + bufferMins) * 60 * 1000;

  // Check business hours
  const settingsRow = db.prepare("SELECT value FROM settings WHERE key = 'business_hours'").get() as any;
  if (settingsRow) {
    try {
      const businessHours = normalizeBusinessHours(JSON.parse(settingsRow.value));
      if (!businessHours) return false;
      const dayOfWeek = date.getDay();
      const dayConfig = businessHours[dayOfWeek];

      if (!dayConfig || !dayConfig.active) return false;

      const [startH, startM] = dayConfig.start.split(':').map(Number);
      const [latestStartH, latestStartM] = dayConfig.latest_start.split(':').map(Number);
      const [endH, endM] = dayConfig.end.split(':').map(Number);

      const dayStart = new Date(date);
      dayStart.setHours(startH, startM, 0, 0);
      const latestBookingStart = new Date(date);
      latestBookingStart.setHours(latestStartH, latestStartM, 0, 0);
      const dayEnd = new Date(date);
      dayEnd.setHours(endH, endM, 0, 0);

      if (
        requestedStart < dayStart.getTime() ||
        requestedStart > latestBookingStart.getTime() ||
        requestedEnd > dayEnd.getTime()
      ) {
        return false;
      }
    } catch (e) {
      console.error("Error parsing business hours in isSlotAvailable", e);
      return false;
    }
  }

  return !hasScheduleConflict(dateStr, durationMins, options);
}

function upsertUserByEmail(email: string, name?: string | null) {
  const normalizedEmail = email.toLowerCase();
  let user = db.prepare("SELECT * FROM users WHERE email = ?").get(normalizedEmail) as any;

  if (!user) {
    const result = db.prepare("INSERT INTO users (email, name) VALUES (?, ?)").run(normalizedEmail, name || null);
    user = { id: result.lastInsertRowid, email: normalizedEmail, name: name || null };
  } else if (name && user.name !== name) {
    db.prepare("UPDATE users SET name = ? WHERE id = ?").run(name, user.id);
    user = { ...user, name };
  }

  return user;
}

function resetE2ETestData() {
  const tables = ["bookings", "slot_holds", "blocked_slots", "magic_links", "users"];
  const reset = db.transaction(() => {
    for (const table of tables) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    db.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${tables.map(() => '?').join(', ')})`).run(...tables);
  });
  reset();
}

// ──────────────────────────────────────────────────
// Auth Routes
// ──────────────────────────────────────────────────

// ADDED: Rate limit on magic link (5 per 15 minutes per IP)
app.post("/api/auth/magic-link", rateLimit(15 * 60 * 1000, 5), async (req, res) => {
  const { email } = req.body;
  if (!email || !isValidEmail(email)) return res.status(400).json({ error: "Valid email required" });
  if (!gmailTransporter && !resend) {
    return res.status(500).json({ error: "Email service not configured. Set GMAIL_USER + GMAIL_APP_PASSWORD or RESEND_API_KEY." });
  }

  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  db.prepare("DELETE FROM magic_links WHERE email = ?").run(email.toLowerCase());
  db.prepare("INSERT INTO magic_links (email, token, expires_at) VALUES (?, ?, ?)").run(email.toLowerCase(), token, expiresAt);

  const magicLink = `${APP_URL}/api/auth/verify-magic-link?token=${token}`;

  try {
    await sendEmail({
      to: email,
      subject: "Your Login Link – Black Diamond Braids",
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
          <h2 style="color: #ff0090; text-align: center;">Login to Black Diamond Braids</h2>
          <p>Click the button below to log in to your account. This link will expire in 15 minutes.</p>
          <div style="text-align: center; margin: 30px 0;">
            <a href="${magicLink}" style="background-color: #ff0090; color: white; padding: 12px 24px; text-decoration: none; border-radius: 5px; font-weight: bold;">Log In Now</a>
          </div>
          <p style="font-size: 12px; color: #666;">If you didn't request this, you can safely ignore this email.</p>
        </div>
      `,
    });
    res.json({ success: true });
  } catch (err: any) {
    console.error("Magic link error:", err);
    res.status(500).json({ error: "Failed to send email. Please try again." });
  }
});

app.get("/api/auth/verify-magic-link", (req, res) => {
  const { token } = req.query;
  if (!token || typeof token !== 'string') return res.status(400).json({ error: "Token required" });

  const link = db.prepare(
    "SELECT * FROM magic_links WHERE token = ? AND CAST(strftime('%s', expires_at) AS INTEGER) > strftime('%s', 'now')"
  ).get(token) as any;
  if (!link) return res.status(400).json({ error: "Invalid or expired token" });

  // ADDED: Delete ALL magic links for this email (not just this one) to prevent reuse
  db.prepare("DELETE FROM magic_links WHERE email = ?").run(link.email);

  let user = db.prepare("SELECT * FROM users WHERE email = ?").get(link.email) as any;
  if (!user) {
    const result = db.prepare("INSERT INTO users (email) VALUES (?)").run(link.email);
    user = { id: result.lastInsertRowid, email: link.email };
  }

  const authToken = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
  setAuthCookie(res, authToken);
  res.redirect("/");
});

// ADDED: Rate limit on Google auth
app.post("/api/auth/google", rateLimit(15 * 60 * 1000, 20), async (req, res) => {
  const { credential } = req.body;
  if (!credential) return res.status(400).json({ error: "Credential required" });
  if (!googleClient) return res.status(500).json({ error: "Google Auth not configured. Please set VITE_GOOGLE_CLIENT_ID." });
  try {
    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.VITE_GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload) throw new Error("No payload");

    const { email, name, sub: googleId } = payload;

    let user = db.prepare("SELECT * FROM users WHERE google_id = ? OR email = ?").get(googleId, email) as any;
    if (!user) {
      const result = db.prepare("INSERT INTO users (email, name, google_id) VALUES (?, ?, ?)").run(email, name, googleId);
      user = { id: result.lastInsertRowid, email, name };
    } else if (!user.google_id) {
      db.prepare("UPDATE users SET google_id = ?, name = ? WHERE id = ?").run(googleId, name, user.id);
    }

    const authToken = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, authToken);

    const isAdmin = isAdminEmail(user.email); // CHANGED: use array check
    res.json({ success: true, user: { id: user.id, email: user.email, name: user.name, isAdmin } });
  } catch (err) {
    console.error("Google auth error:", err);
    res.status(400).json({ error: "Invalid Google token" });
  }
});

app.get("/api/auth/me", authenticate, (req: any, res) => {
  const user = db.prepare("SELECT id, email, name FROM users WHERE id = ?").get(req.user.id) as any;
  if (!user) return res.status(404).json({ error: "User not found" });
  user.isAdmin = isAdminEmail(user.email); // CHANGED: use array check
  res.json(user);
});

app.post("/api/auth/logout", (req, res) => {
  res.clearCookie("auth_token", { path: "/" });
  res.json({ success: true });
});

if (E2E_TEST_MODE) {
  app.post("/api/test/reset", (_req, res) => {
    resetE2ETestData();
    res.json({ success: true });
  });

  app.get("/api/test/login", (req, res) => {
    const role = req.query.role === 'admin' ? 'admin' : 'customer';
    const fallbackEmail = role === 'admin' ? ADMIN_EMAILS[0] : 'customer@example.com';
    const email = sanitizeString(String(req.query.email || fallbackEmail), 254).toLowerCase();
    const name = sanitizeString(String(req.query.name || (role === 'admin' ? 'Salon Admin' : 'Salon Customer')), 120);

    const user = upsertUserByEmail(email, name);
    const authToken = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
    setAuthCookie(res, authToken);
    res.redirect(typeof req.query.redirect === 'string' ? req.query.redirect : '/');
  });
}

// ──────────────────────────────────────────────────
// User Booking Routes
// ──────────────────────────────────────────────────
app.get("/api/my-bookings", authenticate, (req: any, res) => {
  const bookings = db.prepare(`
    SELECT
      b.*,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name,
      COALESCE(b.service_price_snapshot, s.price, 0) as service_price
    FROM bookings b
    LEFT JOIN services s ON b.service_id = s.id
    WHERE b.user_id = ?
    ORDER BY b.booking_date DESC
  `).all(req.user.id);
  res.json(bookings);
});

app.post("/api/bookings/cancel", authenticate, (req: any, res) => {
  const { bookingId } = req.body;
  if (!bookingId || typeof bookingId !== 'number') return res.status(400).json({ error: "Valid booking ID required" });

  const booking = db.prepare("SELECT * FROM bookings WHERE id = ? AND user_id = ?").get(bookingId, req.user.id) as any;
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  if (booking.status === 'cancelled') return res.status(400).json({ error: "Booking already cancelled" });
  if (booking.status === 'completed') return res.status(400).json({ error: "Completed bookings cannot be cancelled" });

  // ADDED: Prevent cancelling bookings that already happened
  if (new Date(booking.booking_date) < new Date()) {
    return res.status(400).json({ error: "Cannot cancel past bookings" });
  }

  const service = db.prepare("SELECT name FROM services WHERE id = ?").get(booking.service_id) as any;
  db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(bookingId);
  io.emit("booking:updated");

  // Send cancellation emails (non-blocking)
  sendCancellationEmail({
    customerName: booking.customer_name,
    customerEmail: booking.customer_email,
    serviceName: booking.service_name_snapshot || service?.name || 'Unknown Service',
    date: booking.booking_date,
  }).catch(() => {});

  res.json({ success: true });
});

// ──────────────────────────────────────────────────
// Public API Routes
// ──────────────────────────────────────────────────
app.get("/api/services", (req, res) => {
  const services = db.prepare("SELECT * FROM services").all();
  res.json(services);
});

app.get("/api/gallery", (req, res) => {
  const items = db.prepare("SELECT * FROM gallery ORDER BY created_at DESC").all();
  res.json(items);
});

// Public config endpoint — exposes non-secret config to the frontend
app.get("/api/config", (req, res) => {
  res.json({
    googleClientId: process.env.VITE_GOOGLE_CLIENT_ID || "",
  });
});

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    uptimeSeconds: Math.round(process.uptime()),
    environment: process.env.NODE_ENV || "development",
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/settings", (req, res) => {
  const settings = db.prepare("SELECT * FROM settings").all();
  const result: any = {};
  settings.forEach((s: any) => {
    try {
      result[s.key] = JSON.parse(s.value);
    } catch {
      result[s.key] = s.value;
    }
  });
  res.json(result);
});

// Booked slots includes: confirmed bookings, temporary checkout holds, and admin-blocked slots
app.get("/api/booked-slots", (req, res) => {
  cleanExpiredHolds();
  const bookings = db.prepare("SELECT booking_date, duration FROM bookings WHERE status != 'cancelled'").all() as any[];
  const holds = db.prepare(
    "SELECT booking_date, duration FROM slot_holds WHERE CAST(strftime('%s', expires_at) AS INTEGER) > strftime('%s', 'now')"
  ).all() as any[];
  const blocked = db.prepare("SELECT booking_date, duration FROM blocked_slots").all() as any[];
  res.json([...bookings, ...holds, ...blocked]);
});

// ──────────────────────────────────────────────────
// AI Style Advice — with daily quota + response caching for free tier
// ──────────────────────────────────────────────────
const AI_DAILY_LIMIT = 50; // max Gemini calls per day (free tier = 1500/day, but we conserve)
const aiUsage = { count: 0, resetDate: new Date().toDateString() };
const aiCache = new Map<string, { response: string; expires: number }>();

app.post("/api/ai/style-advice", rateLimit(60 * 1000, 5), async (req, res) => {
  const { prompt, hairType } = req.body;
  if (!prompt || typeof prompt !== 'string' || prompt.trim().length === 0) {
    return res.status(400).json({ error: "Prompt is required" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "AI service not configured. Please set GEMINI_API_KEY." });
  }

  // Reset daily counter at midnight
  const today = new Date().toDateString();
  if (aiUsage.resetDate !== today) {
    aiUsage.count = 0;
    aiUsage.resetDate = today;
  }

  // Check daily limit
  if (aiUsage.count >= AI_DAILY_LIMIT) {
    return res.status(429).json({ error: "AI style guide has reached its daily limit. Please try again tomorrow!" });
  }

  // Check cache (normalize prompt to lowercase for better hit rate)
  const cacheKey = (prompt.toLowerCase().trim() + (hairType || '')).slice(0, 200);
  const cached = aiCache.get(cacheKey);
  if (cached && cached.expires > Date.now()) {
    return res.json({ advice: cached.response });
  }

  try {
    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey });

    const systemInstruction = `You are a professional hair braiding expert at "Black Diamond Braids & Weaves".
    Your goal is to help customers choose the best braiding style or weave based on their hair type, face shape, and occasion.
    Be warm, encouraging, and professional.
    Suggest specific styles like Knotless Braids, Box Braids, Cornrows, or Goddess Braids.
    Mention maintenance tips for the suggested styles.
    Keep responses concise (under 200 words).`;

    const safePrompt = sanitizeString(prompt, 1000);
    const contents = `Customer question: ${safePrompt}${hairType ? `\nCustomer hair type: ${sanitizeString(hairType, 200)}` : ""}`;

    const response = await ai.models.generateContent({
      model: "gemini-2.0-flash",
      contents,
      config: { systemInstruction },
    });

    const advice = response.text || "Sorry, I could not generate advice at this time.";
    aiUsage.count++;

    // Cache response for 1 hour
    aiCache.set(cacheKey, { response: advice, expires: Date.now() + 60 * 60 * 1000 });
    // Clean old cache entries (keep under 100)
    if (aiCache.size > 100) {
      const oldest = aiCache.keys().next().value;
      if (oldest) aiCache.delete(oldest);
    }

    res.json({ advice });
  } catch (error: any) {
    console.error("Gemini API error:", error);
    res.status(500).json({ error: "AI service temporarily unavailable. Please try again." });
  }
});

// ──────────────────────────────────────────────────
// Admin Routes — all protected by authenticateAdmin middleware
// ──────────────────────────────────────────────────
app.post("/api/admin/services", authenticateAdmin, (req, res) => {
  const { name, description, price, duration, category } = req.body;
  if (!name || typeof name !== 'string' || name.trim().length === 0) return res.status(400).json({ error: "Service name is required" });
  const serviceValidationError = isValidServicePayload(price, duration);
  if (serviceValidationError) return res.status(400).json({ error: serviceValidationError });

  const result = db.prepare("INSERT INTO services (name, description, price, duration, category) VALUES (?, ?, ?, ?, ?)")
    .run(sanitizeString(name, 200), sanitizeString(description || '', 1000), Math.round(price), Math.round(duration), sanitizeString(category || 'Other', 100));
  io.emit("services:updated");
  res.json({ id: result.lastInsertRowid });
});

app.put("/api/admin/services/:id", authenticateAdmin, (req, res) => {
  const { name, description, price, duration, category } = req.body;
  if (!name || typeof name !== 'string') return res.status(400).json({ error: "Service name is required" });
  const serviceValidationError = isValidServicePayload(price, duration);
  if (serviceValidationError) return res.status(400).json({ error: serviceValidationError });

  const existing = db.prepare("SELECT id FROM services WHERE id = ?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "Service not found" });

  db.prepare("UPDATE services SET name = ?, description = ?, price = ?, duration = ?, category = ? WHERE id = ?")
    .run(sanitizeString(name, 200), sanitizeString(description || '', 1000), Math.round(price), Math.round(duration), sanitizeString(category || 'Other', 100), req.params.id);
  io.emit("services:updated");
  res.json({ success: true });
});

app.delete("/api/admin/services/:id", authenticateAdmin, (req, res) => {
  // ADDED: Check for existing bookings before deleting a service
  const futureBookings = db.prepare(
    "SELECT COUNT(*) as count FROM bookings WHERE service_id = ? AND status != 'cancelled' AND CAST(strftime('%s', booking_date) AS INTEGER) > strftime('%s', 'now')"
  ).get(req.params.id) as any;

  if (futureBookings.count > 0) {
    return res.status(400).json({ error: `Cannot delete: ${futureBookings.count} future booking(s) use this service.` });
  }

  db.prepare("DELETE FROM services WHERE id = ?").run(req.params.id);
  io.emit("services:updated");
  res.json({ success: true });
});

app.post("/api/admin/gallery", authenticateAdmin, (req, res) => {
  const { title, image_url, category } = req.body;
  if (!title || typeof title !== 'string') return res.status(400).json({ error: "Title required" });
  if (!image_url || !isValidUrl(image_url)) return res.status(400).json({ error: "Valid image URL required" });

  const result = db.prepare("INSERT INTO gallery (title, image_url, category) VALUES (?, ?, ?)")
    .run(sanitizeString(title, 200), image_url, sanitizeString(category || 'Other', 100));
  io.emit("gallery:updated");
  res.json({ id: result.lastInsertRowid });
});

app.delete("/api/admin/gallery/:id", authenticateAdmin, (req, res) => {
  db.prepare("DELETE FROM gallery WHERE id = ?").run(req.params.id);
  io.emit("gallery:updated");
  res.json({ success: true });
});

app.post("/api/admin/settings", authenticateAdmin, (req, res) => {
  const { key, value } = req.body;
  if (!key || typeof key !== 'string') return res.status(400).json({ error: "Setting key required" });

  // ADDED: Whitelist allowed setting keys
  const allowedKeys = ['business_hours', 'buffer_minutes'];
  if (!allowedKeys.includes(key)) return res.status(400).json({ error: "Invalid setting key" });

  let normalizedValue: any = value;

  if (key === 'business_hours') {
    normalizedValue = normalizeBusinessHours(value);
    if (!normalizedValue) {
      return res.status(400).json({ error: "Business hours must include valid start/end times for each day." });
    }
  }

  if (key === 'buffer_minutes') {
    const parsedBuffer = Number(value);
    if (!Number.isInteger(parsedBuffer) || parsedBuffer < 0 || parsedBuffer > 240) {
      return res.status(400).json({ error: "Buffer time must be between 0 and 240 minutes." });
    }
    normalizedValue = String(parsedBuffer);
  }

  const stringValue = typeof normalizedValue === 'string' ? normalizedValue : JSON.stringify(normalizedValue);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
    .run(key, stringValue);
  io.emit("settings:updated", { key });
  res.json({ success: true });
});

// Extend a specific booking's duration (admin only)
app.post("/api/admin/bookings/:id/extend", authenticateAdmin, (req, res) => {
  const { extraMinutes } = req.body;
  if (typeof extraMinutes !== 'number' || extraMinutes < 15 || extraMinutes > 240) {
    return res.status(400).json({ error: "Extra time must be between 15 and 240 minutes" });
  }

  const booking = db.prepare("SELECT * FROM bookings WHERE id = ?").get(req.params.id) as any;
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  if (booking.status === 'cancelled' || booking.status === 'completed') {
    return res.status(400).json({ error: "Only active bookings can be extended" });
  }

  const newDuration = booking.duration + extraMinutes;
  if (!isSlotAvailable(booking.booking_date, newDuration, { excludeBookingId: booking.id })) {
    return res.status(409).json({ error: "Cannot extend this booking into an occupied or unavailable time slot." });
  }

  db.prepare("UPDATE bookings SET duration = ? WHERE id = ?").run(newDuration, req.params.id);
  io.emit("booking:updated");
  console.log(`[Admin] Extended booking #${req.params.id} by ${extraMinutes}min → total ${newDuration}min`);
  res.json({ success: true, newDuration });
});

// ── Admin: Blocked Slots ──────────────────────────────────────
app.get("/api/admin/blocked-slots", authenticateAdmin, (req, res) => {
  const slots = db.prepare("SELECT * FROM blocked_slots ORDER BY booking_date DESC").all();
  res.json(slots);
});

app.post("/api/admin/blocked-slots", authenticateAdmin, (req, res) => {
  const { booking_date, duration, label } = req.body;
  if (!booking_date || typeof booking_date !== 'string') return res.status(400).json({ error: "Date required" });
  if (isNaN(new Date(booking_date).getTime())) return res.status(400).json({ error: "Invalid date format" });
  if (typeof duration !== 'number' || duration < 15 || duration > 1440) return res.status(400).json({ error: "Duration must be 15–1440 minutes" });
  if (hasScheduleConflict(booking_date, duration)) {
    return res.status(409).json({ error: "That blocked slot overlaps an active booking, hold, or existing blocked slot." });
  }

  const result = db.prepare("INSERT INTO blocked_slots (booking_date, duration, label) VALUES (?, ?, ?)")
    .run(booking_date, duration, sanitizeString(label || '', 200));
  io.emit("booking:updated");
  res.json({ id: result.lastInsertRowid });
});

app.delete("/api/admin/blocked-slots/:id", authenticateAdmin, (req, res) => {
  const existing = db.prepare("SELECT id FROM blocked_slots WHERE id = ?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "Blocked slot not found" });
  db.prepare("DELETE FROM blocked_slots WHERE id = ?").run(req.params.id);
  io.emit("booking:updated");
  res.json({ success: true });
});

app.get("/api/admin/bookings", authenticateAdmin, (req, res) => {
  const bookings = db.prepare(`
    SELECT
      b.*,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name
    FROM bookings b
    LEFT JOIN services s ON b.service_id = s.id
    ORDER BY b.booking_date DESC
  `).all();
  res.json(bookings);
});

app.put("/api/admin/bookings/:id", authenticateAdmin, async (req, res) => {
  const { status } = req.body;
  const validStatuses = ['pending', 'confirmed', 'cancelled', 'completed'];
  if (!validStatuses.includes(status)) return res.status(400).json({ error: "Invalid status" });

  const booking = db.prepare(`
    SELECT
      b.*,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name
    FROM bookings b
    LEFT JOIN services s ON b.service_id = s.id
    WHERE b.id = ?
  `).get(req.params.id) as any;
  if (!booking) return res.status(404).json({ error: "Booking not found" });

  const oldStatus = booking.status;
  if (status !== 'cancelled' && oldStatus === 'cancelled' && !isSlotAvailable(booking.booking_date, booking.duration, { excludeBookingId: booking.id })) {
    return res.status(409).json({ error: "This appointment can no longer be reactivated because the slot is unavailable." });
  }
  db.prepare("UPDATE bookings SET status = ? WHERE id = ?").run(status, req.params.id);
  io.emit("booking:updated");

  // Send cancellation email when admin cancels a booking
  if (status === 'cancelled' && oldStatus !== 'cancelled') {
    sendCancellationEmail({
      customerName: booking.customer_name,
      customerEmail: booking.customer_email,
      serviceName: booking.service_name || 'Unknown Service',
      date: booking.booking_date,
    }).catch(() => {});
  }

  res.json({ success: true });
});

// ──────────────────────────────────────────────────
// Checkout & Payment
// ──────────────────────────────────────────────────
function insertBookingRecord({
  service,
  servicePriceCents,
  serviceId,
  userId,
  customerName,
  customerEmail,
  customerPhone,
  date,
  duration,
  paymentIntentId,
  status,
  hairLength,
  hairColor,
}: {
  service?: any;
  servicePriceCents?: number | null;
  serviceId: number;
  userId: number | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  date: string;
  duration: number;
  paymentIntentId?: string | null;
  status: 'pending' | 'confirmed' | 'cancelled' | 'completed';
  hairLength?: string | null;
  hairColor?: string | null;
}) {
  db.prepare(`
    INSERT INTO bookings (
      service_id,
      user_id,
      service_name_snapshot,
      service_price_snapshot,
      customer_name,
      customer_email,
      customer_phone,
      booking_date,
      duration,
      payment_intent_id,
      status,
      hair_length,
      hair_color
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    serviceId,
    userId,
    service?.name || null,
    servicePriceCents ?? service?.price ?? null,
    customerName,
    customerEmail,
    customerPhone,
    date,
    duration,
    paymentIntentId || null,
    status,
    hairLength || null,
    hairColor || null,
  );
}

app.post("/api/create-checkout-session", rateLimit(60 * 1000, 10), async (req, res) => {
  const { serviceId, customerName, customerEmail, customerPhone, date, hairLength, hairColor } = req.body;
  const parsedServiceId = Number(serviceId);
  const safeCustomerName = sanitizeString(customerName, 120);
  const requestedEmail = sanitizeString(customerEmail, 254).toLowerCase();
  const safeCustomerPhone = sanitizeString(customerPhone, 25);
  const safeHairColor = sanitizeString(hairColor || '', 40) || null;

  // Comprehensive input validation
  if (!Number.isInteger(parsedServiceId) || parsedServiceId <= 0) return res.status(400).json({ error: "Service is required" });
  if (!safeCustomerName || safeCustomerName.length < 2) return res.status(400).json({ error: "Valid name required (at least 2 characters)" });
  if (!requestedEmail || !isValidEmail(requestedEmail)) return res.status(400).json({ error: "Valid email required" });
  if (!safeCustomerPhone || !isValidPhoneNumber(safeCustomerPhone)) return res.status(400).json({ error: "Valid phone number required" });
  if (!date) return res.status(400).json({ error: "Date is required" });

  // ADDED: Validate date is in the future
  const bookingDate = new Date(date);
  if (isNaN(bookingDate.getTime())) return res.status(400).json({ error: "Invalid date format" });
  if (bookingDate < new Date()) return res.status(400).json({ error: "Cannot book in the past" });

  const service = db.prepare("SELECT * FROM services WHERE id = ?").get(parsedServiceId) as any;
  if (!service) {
    return res.status(404).json({ error: "Service not found" });
  }

  const authUser = getOptionalAuthenticatedUser(req, res);
  if (authUser && requestedEmail !== String(authUser.email || '').toLowerCase()) {
    return res.status(400).json({ error: "Logged-in bookings must use your account email address." });
  }

  const normalizedHairLength = normalizeHairLengthSelection(service, hairLength);
  if (serviceSupportsHairLength(service) && !normalizedHairLength) {
    return res.status(400).json({ error: "Please select your hair length before booking." });
  }

  const effectiveDuration = getEffectiveDurationMinutes(service, normalizedHairLength);
  const effectiveServicePrice = getEffectivePriceCents(service, normalizedHairLength);
  const bookingUserId = authUser ? Number(authUser.id) : null;
  const bookingEmail = authUser ? String(authUser.email).toLowerCase() : requestedEmail;

  if (!isServicePriceCompatibleWithDeposit(service.price)) {
    return res.status(400).json({ error: "This service price is misconfigured for the required deposit. Please contact the studio." });
  }

  // Double check availability on backend using the effective service duration.
  if (!isSlotAvailable(date, effectiveDuration)) {
    return res.status(400).json({ error: "This slot is no longer available. Please choose another time." });
  }

  const depositAmount = DEPOSIT_AMOUNT_CENTS;

  if (service.price === 0) {
    try {
      const checkAndInsert = db.transaction(() => {
        if (!isSlotAvailable(date, effectiveDuration)) {
          throw new Error("Slot already taken");
        }
        insertBookingRecord({
          service,
          servicePriceCents: effectiveServicePrice,
          serviceId: parsedServiceId,
          userId: bookingUserId,
          customerName: safeCustomerName,
          customerEmail: bookingEmail,
          customerPhone: safeCustomerPhone,
          date,
          duration: effectiveDuration,
          status: 'pending',
          hairLength: normalizedHairLength,
          hairColor: safeHairColor,
        });
      });

      checkAndInsert();

      sendConfirmationEmail({
        customerName: safeCustomerName,
        customerEmail: bookingEmail,
        customerPhone: safeCustomerPhone,
        serviceName: service.name,
        date,
        isTBD: true,
        isPending: true,
        hairLength: normalizedHairLength || undefined,
        hairColor: safeHairColor || undefined,
      });

      io.emit("booking:updated");
      return res.json({ success: true, url: `${APP_URL}/?booking=requested` });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (E2E_TEST_MODE) {
    try {
      const paymentIntentId = `e2e-${crypto.randomUUID()}`;
      const checkAndInsert = db.transaction(() => {
        if (!isSlotAvailable(date, effectiveDuration)) {
          throw new Error("Slot already taken");
        }
        insertBookingRecord({
          service,
          servicePriceCents: effectiveServicePrice,
          serviceId: parsedServiceId,
          userId: bookingUserId,
          customerName: safeCustomerName,
          customerEmail: bookingEmail,
          customerPhone: safeCustomerPhone,
          date,
          duration: effectiveDuration,
          paymentIntentId,
          status: 'confirmed',
          hairLength: normalizedHairLength,
          hairColor: safeHairColor,
        });
      });

      checkAndInsert();
      io.emit("booking:updated");

      return res.json({ success: true, url: `${APP_URL}/?booking=confirmed` });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (!stripe) {
    return res.status(500).json({ error: "Stripe not configured. Please set STRIPE_SECRET_KEY." });
  }

  try {
    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `Deposit for ${service.name}`,
              description: `Booking deposit for ${new Date(date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`,
            },
            unit_amount: depositAmount,
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      success_url: `${APP_URL}/?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_URL}/`,
      customer_email: bookingEmail,
      // ADDED: Expire checkout sessions after 30 minutes
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      metadata: {
        serviceId: String(parsedServiceId),
        serviceName: String(service.name),
        servicePrice: String(effectiveServicePrice),
        customerName: safeCustomerName,
        customerEmail: bookingEmail,
        customerPhone: safeCustomerPhone,
        date: String(date),
        userId: String(bookingUserId || ""),
        duration: String(effectiveDuration),
        hairLength: String(normalizedHairLength || ""),
        hairColor: String(safeHairColor || ""),
      },
    });

    // ADDED: Create a temporary slot hold while user is in checkout
    try {
      db.prepare("INSERT INTO slot_holds (booking_date, duration, session_id, expires_at) VALUES (?, ?, ?, ?)")
        .run(date, effectiveDuration, session.id, new Date(Date.now() + 30 * 60 * 1000).toISOString());
    } catch (e) {
      console.error("Failed to create slot hold:", e);
    }

    res.json({ id: session.id, url: session.url });
  } catch (err: any) {
    console.error("Stripe checkout error:", err);
    res.status(500).json({ error: "Payment service error. Please try again." });
  }
});

app.get("/api/booking-confirm", async (req, res) => {
  const { session_id } = req.query;
  if (!stripe || !session_id || typeof session_id !== 'string') return res.status(400).json({ error: "Invalid request" });

  try {
    const session = await stripe.checkout.sessions.retrieve(session_id);
    if (session.payment_status === "paid") {
      const {
        serviceId,
        serviceName,
        servicePrice,
        customerName,
        customerEmail,
        customerPhone,
        date,
        userId,
        duration,
        hairLength,
        hairColor,
      } = session.metadata || {};
      const userIdVal = userId && userId !== "" && userId !== "null" ? Number(userId) : null;
      const parsedServiceId = Number(serviceId);
      if (!Number.isInteger(parsedServiceId) || !date) {
        return res.status(400).json({ success: false, message: "Booking metadata is incomplete. Please contact support." });
      }
      const service = db.prepare("SELECT * FROM services WHERE id = ?").get(parsedServiceId) as any;
      const normalizedHairLength = normalizeHairLengthSelection(service, hairLength || null);
      const serviceDuration = duration ? Number(duration) : getEffectiveDurationMinutes(service, normalizedHairLength);

      // Check if already booked to prevent duplicates from page refreshes
      const existing = db.prepare("SELECT * FROM bookings WHERE payment_intent_id = ?").get(session.payment_intent);

      if (!existing) {
        try {
          const checkAndInsert = db.transaction(() => {
            // Allow this session's own hold by excluding it
            if (!date || !isSlotAvailable(date, serviceDuration, { excludeSessionId: session_id })) {
              throw new Error("Slot already taken");
            }
            insertBookingRecord({
              service: service || {
                name: serviceName || 'Hair Service',
              },
              servicePriceCents: servicePrice ? Number(servicePrice) : null,
              serviceId: parsedServiceId,
              userId: userIdVal,
              customerName: sanitizeString(customerName || '', 120),
              customerEmail: sanitizeString(customerEmail || '', 254).toLowerCase(),
              customerPhone: customerPhone || null,
              date,
              duration: serviceDuration,
              paymentIntentId: session.payment_intent as string,
              status: 'confirmed',
              hairLength: normalizedHairLength,
              hairColor: hairColor || null,
            });
          });

          checkAndInsert();

          // Clean up the slot hold now that booking is confirmed
          db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session_id);

          sendConfirmationEmail({
            customerName: customerName || '',
            customerEmail: (customerEmail || '').toLowerCase(),
            customerPhone: customerPhone || undefined,
            serviceName: service?.name || serviceName || 'Hair Service',
            date,
            isTBD: false,
            hairLength: normalizedHairLength || undefined,
            hairColor: hairColor || undefined,
          });
        } catch (err: any) {
          if (err.message === "Slot already taken") {
            db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session_id);
            return res.status(400).json({ success: false, message: "This slot was just booked by someone else. Please contact us for a refund or reschedule." });
          }
          throw err;
        }
      }

      db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session_id);
      io.emit("booking:updated");
      res.json({ success: true, booking: { serviceId, date, customerName } });
    } else {
      res.status(400).json({ success: false, message: "Payment not completed" });
    }
  } catch (err: any) {
    console.error("Booking confirm error:", err);
    res.status(500).json({ error: "Failed to confirm booking. Please contact support." });
  }
});

// ──────────────────────────────────────────────────
// ADDED: Stripe Webhook for reliable payment confirmation
// This catches payments even if the user closes the browser before redirect
// ──────────────────────────────────────────────────
app.post("/api/stripe-webhook", async (req, res) => {
  if (!stripe) return res.status(500).send("Stripe not configured");

  const sig = req.headers['stripe-signature'];
  const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;

  if (!endpointSecret) {
    console.warn("[Webhook] STRIPE_WEBHOOK_SECRET not set — webhook verification disabled");
    return res.status(400).send("Webhook secret not configured");
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(req.body, sig as string, endpointSecret);
  } catch (err: any) {
    console.error("[Webhook] Signature verification failed:", err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  if (event.type === 'checkout.session.completed') {
    const session = event.data.object as Stripe.Checkout.Session;

    if (session.payment_status === 'paid' && session.metadata) {
      const {
        serviceId,
        serviceName,
        servicePrice,
        customerName,
        customerEmail,
        customerPhone,
        date,
        userId,
        duration,
        hairLength,
        hairColor,
      } = session.metadata;
      const userIdVal = userId && userId !== "" && userId !== "null" ? Number(userId) : null;
      const parsedServiceId = Number(serviceId);
      if (!Number.isInteger(parsedServiceId) || !date) {
        db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session.id);
        return res.json({ received: true });
      }
      const service = db.prepare("SELECT * FROM services WHERE id = ?").get(parsedServiceId) as any;
      const normalizedHairLength = normalizeHairLengthSelection(service, hairLength || null);
      const serviceDuration = duration ? Number(duration) : getEffectiveDurationMinutes(service, normalizedHairLength);

      const existing = db.prepare("SELECT id FROM bookings WHERE payment_intent_id = ?").get(session.payment_intent);

      if (!existing) {
        try {
          if (!date || !isSlotAvailable(date, serviceDuration, { excludeSessionId: session.id })) {
            throw new Error("Slot already taken");
          }

          insertBookingRecord({
            service: service || {
              name: serviceName || 'Hair Service',
            },
            servicePriceCents: servicePrice ? Number(servicePrice) : null,
            serviceId: parsedServiceId,
            userId: userIdVal,
            customerName: sanitizeString(customerName || '', 120),
            customerEmail: sanitizeString(customerEmail || '', 254).toLowerCase(),
            customerPhone: customerPhone || null,
            date,
            duration: serviceDuration,
            paymentIntentId: session.payment_intent as string,
            status: 'confirmed',
            hairLength: normalizedHairLength,
            hairColor: hairColor || null,
          });

          db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session.id);

          sendConfirmationEmail({
            customerName: customerName || '',
            customerEmail: (customerEmail || '').toLowerCase(),
            customerPhone: customerPhone || undefined,
            serviceName: service?.name || serviceName || 'Hair Service',
            date,
            isTBD: false,
            hairLength: normalizedHairLength || undefined,
            hairColor: hairColor || undefined,
          });

          io.emit("booking:updated");
          console.log(`[Webhook] Booking confirmed for ${customerName} via webhook`);
        } catch (err: any) {
          db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session.id);
          if (err?.message === "Slot already taken") {
            console.error(`[Webhook] Paid session ${session.id} could not be booked because the slot is no longer available.`);
          } else {
            console.error("[Webhook] Failed to create booking:", err);
          }
        }
      }
    }
  }

  // ADDED: Handle expired checkout sessions — clean up slot holds
  if (event.type === 'checkout.session.expired') {
    const session = event.data.object as Stripe.Checkout.Session;
    db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session.id);
    io.emit("booking:updated");
    console.log(`[Webhook] Expired session cleaned up: ${session.id}`);
  }

  res.json({ received: true });
});

// ──────────────────────────────────────────────────
// ADDED: Periodic cleanup of expired slot holds (every 5 min)
// ──────────────────────────────────────────────────
setInterval(() => {
  cleanExpiredHolds();
}, 5 * 60 * 1000);

// ──────────────────────────────────────────────────
// Vite middleware for development, static files for production
// ──────────────────────────────────────────────────
if (process.env.NODE_ENV !== "production") {
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
} else {
  app.use(express.static("dist"));
  // FIXED: Only catch non-API routes for SPA fallback
  app.get("*", (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({ error: "Not found" });
    }
    res.sendFile(path.resolve(__dirname, "dist", "index.html"));
  });
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
  console.log(`App URL: ${APP_URL}`);
  if (!process.env.STRIPE_SECRET_KEY) console.warn("WARNING: STRIPE_SECRET_KEY not set — payments disabled");
  if (!process.env.GEMINI_API_KEY) console.warn("WARNING: GEMINI_API_KEY not set — AI features disabled");
  if (!process.env.RESEND_API_KEY) console.warn("WARNING: RESEND_API_KEY not set — emails disabled");
  if (!process.env.STRIPE_WEBHOOK_SECRET) console.warn("WARNING: STRIPE_WEBHOOK_SECRET not set — webhook verification disabled");
});
