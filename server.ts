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
import helmet from "helmet";
import {
  BALANCE_PAYMENT_METHODS,
  BOHO_ADDON_PRICE_CENTS,
  DEPOSIT_BASE_AMOUNT_CENTS,
  DEPOSIT_AMOUNT_CENTS,
  DEPOSIT_DISPLAY,
  DEPOSIT_POLICY_LABEL,
  calculateBalanceDueCents,
  formatCurrencyCents,
  getBohoExtraPriceCents,
  getEffectiveDurationMinutes,
  getEffectivePriceCents,
  getHairLengthPricing,
  isServicePriceCompatibleWithDeposit,
  normalizeBusinessHours,
  normalizeHairLengthSelection,
  SALON_TIMEZONE,
  serviceSupportsBohoOption,
  serviceSupportsHairLength,
  syncDescriptionApproxDuration,
  syncDescriptionHairLengthPrices,
  isCustomStyleService,
} from "./src/shared/bookingRules";

if (!process.env.TZ) {
  process.env.TZ = SALON_TIMEZONE;
}

// Force IPv4 resolution globally to prevent ENETUNREACH errors on IPv6-enabled cloud networks.
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder("ipv4first");
}

process.on("uncaughtException", (err) => {
  console.error("[CRASH PREVENTED] uncaughtException:", err);
});

process.on("unhandledRejection", (reason) => {
  console.error("[CRASH PREVENTED] unhandledRejection:", reason);
});

if (process.env.NODE_ENV !== "production") {
  dotenv.config({ path: ".env.local", override: true });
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

  CREATE TABLE IF NOT EXISTS service_variants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    label TEXT NOT NULL,
    price INTEGER NOT NULL,
    duration INTEGER NOT NULL,
    variant_type TEXT NOT NULL DEFAULT 'hair_length',
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(service_id, variant_type, name),
    FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS service_options (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER,
    name TEXT NOT NULL,
    description TEXT,
    price_delta INTEGER NOT NULL DEFAULT 0,
    duration_delta INTEGER NOT NULL DEFAULT 0,
    option_type TEXT NOT NULL DEFAULT 'addon',
    required INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS service_intake_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER,
    category TEXT,
    question_key TEXT NOT NULL,
    label TEXT NOT NULL,
    input_type TEXT NOT NULL DEFAULT 'text',
    required INTEGER NOT NULL DEFAULT 0,
    options_json TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (service_id) REFERENCES services (id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS booking_attempts (
    id TEXT PRIMARY KEY,
    service_id INTEGER NOT NULL,
    user_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    customer_phone TEXT,
    booking_date TEXT NOT NULL,
    duration INTEGER NOT NULL,
    service_price_cents INTEGER NOT NULL,
    amount_cents INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'holding',
    checkout_session_id TEXT UNIQUE,
    payment_intent_id TEXT,
    stripe_customer_id TEXT,
    hair_length TEXT,
    hair_color TEXT,
    intake_responses TEXT,
    hold_expires_at TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (service_id) REFERENCES services (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
  );

  CREATE TABLE IF NOT EXISTS payment_transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER,
    booking_attempt_id TEXT,
    stripe_checkout_session_id TEXT,
    payment_intent_id TEXT,
    stripe_customer_id TEXT,
    type TEXT NOT NULL,
    status TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    non_refundable_cents INTEGER NOT NULL DEFAULT 0,
    metadata TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (booking_id) REFERENCES bookings (id),
    FOREIGN KEY (booking_attempt_id) REFERENCES booking_attempts (id)
  );

  CREATE TABLE IF NOT EXISTS booking_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER,
    booking_attempt_id TEXT,
    actor_type TEXT NOT NULL,
    event_type TEXT NOT NULL,
    message TEXT,
    metadata TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (booking_id) REFERENCES bookings (id),
    FOREIGN KEY (booking_attempt_id) REFERENCES booking_attempts (id)
  );

  CREATE TABLE IF NOT EXISTS notification_jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    booking_id INTEGER,
    notification_type TEXT NOT NULL,
    recipient_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    html TEXT NOT NULL,
    scheduled_for TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    attempts INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    sent_at TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (booking_id) REFERENCES bookings (id)
  );

  CREATE TABLE IF NOT EXISTS waitlist_entries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    customer_phone TEXT,
    preferred_date TEXT,
    preferred_time_window TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (service_id) REFERENCES services (id)
  );

  CREATE TABLE IF NOT EXISTS client_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_email TEXT NOT NULL,
    note TEXT NOT NULL,
    created_by TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS blocked_customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    customer_email TEXT,
    customer_phone TEXT,
    reason TEXT NOT NULL,
    source_booking_id INTEGER,
    active INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (source_booking_id) REFERENCES bookings (id)
  );

  CREATE TABLE IF NOT EXISTS analytics_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_name TEXT NOT NULL,
    customer_email TEXT,
    session_id TEXT,
    metadata TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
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
try { db.exec("ALTER TABLE bookings ADD COLUMN booking_type TEXT NOT NULL DEFAULT 'appointment'"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN manage_token TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'none'"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN deposit_amount_cents INTEGER NOT NULL DEFAULT 3120"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN deposit_base_cents INTEGER NOT NULL DEFAULT 3000"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN balance_due_cents INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN stripe_checkout_session_id TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN stripe_customer_id TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN intake_responses TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN prep_instructions_snapshot TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN cancelled_at TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN cancel_reason TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN rescheduled_from_booking_id INTEGER"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN updated_at TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN has_boho INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE bookings ADD COLUMN reschedule_count INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE booking_attempts ADD COLUMN has_boho INTEGER NOT NULL DEFAULT 0"); } catch (e) {}

try { db.exec("ALTER TABLE services ADD COLUMN requires_quote INTEGER NOT NULL DEFAULT 0"); } catch (e) {}
try { db.exec("ALTER TABLE services ADD COLUMN hair_included INTEGER NOT NULL DEFAULT 1"); } catch (e) {}
try { db.exec("ALTER TABLE services ADD COLUMN prep_instructions TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE services ADD COLUMN active INTEGER NOT NULL DEFAULT 1"); } catch (e) {}
try { db.exec("ALTER TABLE services ADD COLUMN image_url TEXT"); } catch (e) {}

// Ensure Custom / Other Style service has clear pre-approval instructions
try {
  db.prepare(`
    UPDATE services 
    SET description = 'Have a custom look in mind? You MUST message or call us at (555) 010-0000 with reference photos BEFORE booking so we can confirm feasibility and quote your style.'
    WHERE name = 'Custom / Other Style' AND (description LIKE '%Don''t see your style%' OR description LIKE '%Final price determined after consultation%')
  `).run();
} catch (e) {}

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
try { db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_manage_token ON bookings(manage_token) WHERE manage_token IS NOT NULL"); } catch (e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_bookings_customer_email ON bookings(customer_email)"); } catch (e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_booking_attempts_checkout ON booking_attempts(checkout_session_id)"); } catch (e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_notification_jobs_due ON notification_jobs(status, scheduled_for)"); } catch (e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_payment_transactions_booking ON payment_transactions(booking_id)"); } catch (e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_blocked_customers_email ON blocked_customers(customer_email, active)"); } catch (e) {}
try { db.exec("CREATE INDEX IF NOT EXISTS idx_blocked_customers_phone ON blocked_customers(customer_phone, active)"); } catch (e) {}

// Seed services only if empty
// UPDATED: Prices and services match the official price list (photos on file).
// w = waist length, b = bud (butt) length — prices increase by length.
// To reset services: delete salon.db locally, or run DELETE FROM services; in production console.
const CROCHET_SERVICE = {
  name: "Crochet",
  description: "Low-tension crochet styles installed with clean parting and a natural finish. Hair NOT included — please bring your preferred crochet hair.",
  price: 12000,
  duration: 120,
  category: "Braids",
} as const;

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
    "11–15 Stitch Cornrows",
    "11–15 stitch cornrows. Maximum detail and full-head coverage.",
    15000, 180, "Cornrows"
  );
  insert.run(
    "Alicia Keys Stitch (16-21)",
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
  // Prices shown are starting (Mid Back length). w = waist, b = butt length.
  insert.run(
    "Jumbo Knotless Braids",
    "Jumbo knotless braids — thick, bold, and tension-free. Starting at $150 | Waist (w): $180 | Butt (b): $210.",
    15000, 240, "Knotless"
  );
  insert.run(
    "Large Knotless Braids",
    "Large knotless braids. Starting at $180 | Waist (w): $210 | Butt (b): $240.",
    18000, 270, "Knotless"
  );
  insert.run(
    "Medium Knotless Braids",
    "Medium knotless braids. Starting at $200 | Waist (w): $230 | Butt (b): $260.",
    20000, 300, "Knotless"
  );
  insert.run(
    "Small/Medium Knotless Braids",
    "Small/Medium knotless braids — a fuller, detailed look. Starting at $220 | Waist (w): $250 | Butt (b): $280.",
    22000, 330, "Knotless"
  );
  insert.run(
    "Small Knotless Braids",
    "Small knotless braids for maximum fullness and length. Starting at $240 | Waist (w): $270 | Butt (b): $300.",
    24000, 360, "Knotless"
  );
  insert.run(
    "Jumbo Boho Knotless",
    "Jumbo boho knotless with gorgeous curly ends. Starting at $165 | Waist (w): $195 | Butt (b): $225.",
    16500, 270, "Knotless"
  );
  insert.run(
    "Large Boho Knotless",
    "Large boho knotless braids with curly boho ends. Starting at $200 | Waist (w): $230 | Butt (b): $260.",
    20000, 300, "Knotless"
  );
  insert.run(
    "Medium Boho Knotless",
    "Medium boho knotless braids. Starting at $220 | Waist (w): $250 | Butt (b): $280.",
    22000, 360, "Knotless"
  );
  insert.run(
    "Small Boho Knotless",
    "Small boho knotless braids — the most detailed boho style. Starting at $250 | Waist (w): $280 | Butt (b): $320.",
    25000, 420, "Knotless"
  );

  // ── FULANI BRAIDS ─────────────────────────────────────────
  insert.run(
    "Medium Fulani Braids",
    "Beautiful Fulani style braids with intricate patterns. Starting at $200 | Waist (w): $230 | Butt (b): $260.",
    20000, 300, "Fulani"
  );
  insert.run(
    "Boho Fulani Braids",
    "Fulani braids with stunning boho curly ends. Starting at $220 | Waist (w): $250 | Butt (b): $280.",
    22000, 330, "Fulani"
  );
  insert.run(
    "Small Fulani Braids",
    "Small Fulani braids with fine detail. Starting at $220 | Waist (w): $250 | Butt (b): $280.",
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
    "Classic Senegalese twists. Starting at $200 | Waist (w): $230 | Butt (b): $260.",
    20000, 350, "Twists"
  );
  insert.run(
    "Kinky Twists",
    "Two-strand twists with a more textured, coiled appearance, using Marley or Afro-kinky hair.",
    20000, 120, "Twists"
  );
  insert.run(
    "Boho Bob",
    "Chic, easy-to-wear shoulder-length Boho Bob knotless braids with soft curly ends. Braiding hair included; please bring your preferred boho curly hair.",
    20000, 300, "Braids"
  );
  insert.run(
    CROCHET_SERVICE.name,
    CROCHET_SERVICE.description,
    CROCHET_SERVICE.price,
    CROCHET_SERVICE.duration,
    CROCHET_SERVICE.category
  );
  insert.run(
    "Miracle Knots",
    "Signature Miracle Knots boho braids crafted with a soft, seamless root finish and flowing curly texture. Hair NOT included — please bring your preferred braiding and curly hair.",
    20000, 300, "Braids"
  );
  insert.run(
    "Medium Box Braids",
    "Square-sectioned individual braids that deliver serious style and protection. Versatile, long-lasting style. Starting at $200 | Waist (w): $230 | Butt (b): $260.",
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
    "Have a custom look in mind? You MUST message or call us at (555) 010-0000 with reference photos BEFORE booking so we can confirm feasibility and quote your style.",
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
  const bufferExists = db.prepare("SELECT key FROM settings WHERE key = 'buffer_minutes'").get();
  if (!bufferExists) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('buffer_minutes', '15')").run();
  }
} catch (e) {}
try {
  const cancellationWindowExists = db.prepare("SELECT key FROM settings WHERE key = 'cancellation_window_hours'").get();
  if (!cancellationWindowExists) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('cancellation_window_hours', ?)").run(process.env.E2E_TEST_MODE === "1" ? "0" : "24");
  }
  const rescheduleWindowRow = db.prepare("SELECT key, value FROM settings WHERE key = 'reschedule_window_hours'").get() as any;
  if (!rescheduleWindowRow) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('reschedule_window_hours', ?)").run(process.env.E2E_TEST_MODE === "1" ? "0" : "48");
  } else if (process.env.E2E_TEST_MODE !== "1" && rescheduleWindowRow.value === "24") {
    db.prepare("UPDATE settings SET value = '48' WHERE key = 'reschedule_window_hours'").run();
  }
  const minLeadExists = db.prepare("SELECT key FROM settings WHERE key = 'min_lead_time_hours'").get();
  if (!minLeadExists) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('min_lead_time_hours', ?)").run(process.env.E2E_TEST_MODE === "1" ? "0" : "12");
  }
  const reviewUrlExists = db.prepare("SELECT key FROM settings WHERE key = 'google_review_url'").get();
  if (!reviewUrlExists) {
    db.prepare("INSERT INTO settings (key, value) VALUES ('google_review_url', 'https://share.google/pAb7PmMZubbsdE29Q')").run();
  }
} catch (e) {}

function seedServiceOperationsData() {
  const crochetExists = db.prepare("SELECT 1 FROM services WHERE name = ? LIMIT 1").get(CROCHET_SERVICE.name);
  if (!crochetExists) {
    db.prepare("INSERT INTO services (name, description, price, duration, category) VALUES (?, ?, ?, ?, ?)").run(
      CROCHET_SERVICE.name,
      CROCHET_SERVICE.description,
      CROCHET_SERVICE.price,
      CROCHET_SERVICE.duration,
      CROCHET_SERVICE.category
    );
  }

  // One-time migration for legacy default base prices (only when still at old unedited defaults)
  try {
    db.prepare("UPDATE services SET price = 20000 WHERE name = 'Large Boho Knotless' AND price = 18500").run();
    db.prepare("UPDATE services SET price = 18000 WHERE name = 'Large Knotless Braids' AND price = 17500").run();
    db.prepare("UPDATE services SET price = 15000 WHERE name = 'Jumbo Knotless Braids' AND price = 15500").run();
    db.prepare("UPDATE services SET price = 3000 WHERE (name = 'Custom / Other Style' OR LOWER(category) = 'custom') AND price = 5000").run();
  } catch (e) {
    console.error("[LEGACY PRICE MIGRATION ERROR]", e);
  }

  // Fix contradictory or missing service descriptions on existing DB rows
  try {
    db.prepare(`
      UPDATE services
      SET description = 'Jumbo knotless braids — thick, bold, and tension-free. Starting at $150 | Waist (w): $180 | Butt (b): $210.'
      WHERE name = 'Jumbo Knotless Braids' AND description LIKE '%Starting price is waist length%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = 'Large knotless braids. Starting at $180 | Waist (w): $210 | Butt (b): $240.'
      WHERE name = 'Large Knotless Braids' AND description LIKE '%Starting price (shoulder)%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = 'Jumbo boho knotless with gorgeous curly ends. Starting at $165 | Waist (w): $195 | Butt (b): $225.'
      WHERE name = 'Jumbo Boho Knotless' AND description LIKE '%Starting price is waist length%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = 'Large boho knotless braids with curly boho ends. Starting at $200 | Waist (w): $230 | Butt (b): $260.'
      WHERE name = 'Large Boho Knotless' AND description LIKE '%Starting price (shoulder)%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = 'Small boho knotless braids — the most detailed boho style. Starting at $250 | Waist (w): $280 | Butt (b): $320.'
      WHERE name = 'Small Boho Knotless' AND description LIKE '%310%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = ?
      WHERE name = 'Crochet' AND (description IS NULL OR TRIM(description) = '' OR description LIKE 'Crochet style.%')
    `).run(CROCHET_SERVICE.description);
    db.prepare(`
      UPDATE services
      SET name = '4–5 Stitch Braids',
          category = 'Cornrows',
          description = '4–5 clean stitch braids with crisp, neat parting and long-lasting hold.'
      WHERE LOWER(name) LIKE '4%5 stitch%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = '11–15 stitch cornrows. Maximum detail and full-head coverage.'
      WHERE name LIKE '11%15 Stitch Cornrows' AND description LIKE '10%15 stitch cornrows%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = REPLACE(description, 'Approx. 3h 20m session.', 'Approx. 3h 30m session.')
      WHERE name LIKE 'Alicia Keys Stitch%' AND duration = 210 AND description LIKE '%3h 20m%'
    `).run();
    db.prepare(`
      UPDATE services
      SET name = 'Alicia Keys Stitch (16-21)'
      WHERE name = 'Alicia Keys Stitch' OR name = 'Alicia Keys Stitch (16–21)'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = 'Chic, easy-to-wear shoulder-length Boho Bob knotless braids with soft curly ends. Braiding hair included; please bring your preferred boho curly hair.'
      WHERE name = 'Boho Bob' AND description LIKE 'Summer is a great time%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = 'Signature Miracle Knots boho braids crafted with a soft, seamless root finish and flowing curly texture. Hair NOT included — please bring your preferred braiding and curly hair.'
      WHERE name = 'Miracle Knots' AND description LIKE '%DIY-friendly%'
    `).run();
    db.prepare(`
      UPDATE services
      SET description = REPLACE(description, 'Bud (b):', 'Butt (b):')
      WHERE description LIKE '%Bud (b):%'
    `).run();
  } catch (e) {
    console.error("[DESCRIPTION MIGRATION ERROR]", e);
  }

  const services = db.prepare("SELECT id, name, category, price, duration, description FROM services").all() as any[];
  const servicesByName = new Map(services.map((service) => [String(service.name), service]));

  db.prepare("UPDATE services SET requires_quote = 0 WHERE price > 0 AND LOWER(name) NOT LIKE '%custom%'").run();
  db.prepare("UPDATE services SET requires_quote = 1 WHERE price = 0 OR LOWER(name) LIKE '%custom%'").run();

  db.prepare("UPDATE services SET hair_included = 0 WHERE name IN ('Passion Twist')").run();
  db.prepare(`
    UPDATE services
    SET prep_instructions = ?
    WHERE name = 'Passion Twist'
  `).run("Hair is not included for Passion Twists. Please bring 9 packs of Bohemian hair by Freetress.");
  db.prepare("UPDATE services SET hair_included = 0 WHERE name IN ('Crochet')").run();
  db.prepare(`
    UPDATE services
    SET prep_instructions = ?
    WHERE name = 'Crochet'
  `).run("Hair is not included for Crochet. Please bring your preferred crochet hair.");
  db.prepare("UPDATE services SET hair_included = 0 WHERE name IN ('Miracle Knots')").run();
  db.prepare(`
    UPDATE services
    SET prep_instructions = ?
    WHERE name = 'Miracle Knots' AND (prep_instructions IS NULL OR TRIM(prep_instructions) = '')
  `).run("Hair is not included for Miracle Knots. Please bring your preferred braiding and curly hair.");
  db.prepare(`
    UPDATE services
    SET prep_instructions = ?
    WHERE LOWER(name) LIKE '%boho%'
  `).run("Braiding hair is provided, but boho curly hair is not included. Please bring your preferred boho hair.");

  const standardLengthDeltas = [
    { name: "Mid Back", priceDelta: 0, durationDelta: 0 },
    { name: "Waist Length", priceDelta: 3000, durationDelta: 60 },
    { name: "Butt Length", priceDelta: 6000, durationDelta: 120 },
  ];

  const variantSeeds: Record<string, Array<{ name: string; priceDelta: number; durationDelta: number }>> = {
    "Jumbo Knotless Braids": standardLengthDeltas,
    "Large Knotless Braids": standardLengthDeltas,
    "Medium Knotless Braids": standardLengthDeltas,
    "Small/Medium Knotless Braids": standardLengthDeltas,
    "Small Knotless Braids": standardLengthDeltas,
    "Jumbo Boho Knotless": standardLengthDeltas,
    "Large Boho Knotless": standardLengthDeltas,
    "Medium Boho Knotless": standardLengthDeltas,
    "Small Boho Knotless": [
      { name: "Mid Back", priceDelta: 0, durationDelta: 0 },
      { name: "Waist Length", priceDelta: 3000, durationDelta: 60 },
      { name: "Butt Length", priceDelta: 7000, durationDelta: 120 },
    ],
    "Medium Fulani Braids": standardLengthDeltas,
    "Fulani Braids": standardLengthDeltas,
    "Boho Fulani Braids": standardLengthDeltas,
    "Small Fulani Braids": standardLengthDeltas,
    "Senegalese Twist": standardLengthDeltas,
    "Medium Box Braids": standardLengthDeltas,
  };

  const insertVariantIfMissing = db.prepare(`
    INSERT INTO service_variants (service_id, name, label, price, duration, variant_type, sort_order, active)
    VALUES (?, ?, ?, ?, ?, 'hair_length', ?, 1)
    ON CONFLICT(service_id, variant_type, name)
    DO NOTHING
  `);

  Object.entries(variantSeeds).forEach(([serviceName, variants]) => {
    const service = servicesByName.get(serviceName);
    if (!service) return;
    variants.forEach((variant, index) => {
      insertVariantIfMissing.run(
        service.id,
        variant.name,
        variant.name,
        Number(service.price) + variant.priceDelta,
        Number(service.duration) + variant.durationDelta,
        index,
      );
    });
  });

  // Startup integrity pass: ensure all hair_length variants, descriptions, and style images are 100% synchronized with their parent service
  try {
    const allServices = db.prepare("SELECT id, name, category, price, duration, description, image_url FROM services").all() as any[];
    for (const svc of allServices) {
      const basePrice = Number(svc.price);
      const baseDuration = Number(svc.duration);
      let nextDesc = String(svc.description || '');

      const variants = db.prepare(
        "SELECT id, name, price, duration, variant_type, active FROM service_variants WHERE service_id = ? AND variant_type = 'hair_length' ORDER BY sort_order, id"
      ).all(svc.id) as any[];

      const midVariant = variants.find((v: any) => v.name === "Mid Back");
      if (variants.length > 0 && midVariant) {
        // Sync variant prices if Mid Back drifted from service.price
        if (basePrice > 0 && midVariant.price !== basePrice) {
          const priceDelta = basePrice - Number(midVariant.price);
          for (const v of variants) {
            const nextPrice = v.name === "Mid Back"
              ? basePrice
              : Math.max(basePrice, Number(v.price) + priceDelta);
            db.prepare("UPDATE service_variants SET price = ? WHERE id = ?").run(nextPrice, v.id);
            v.price = nextPrice;
          }
        }

        // Special sync for Small Boho Knotless Butt Length ($320 = 32000) when base price is $250
        if (svc.name === "Small Boho Knotless" && basePrice === 25000) {
          const buttVariant = variants.find((v: any) => v.name === "Butt Length");
          if (buttVariant && buttVariant.price === 31000) {
            db.prepare("UPDATE service_variants SET price = 32000 WHERE id = ?").run(buttVariant.id);
            buttVariant.price = 32000;
          }
        }

        // Sync variant durations if Mid Back drifted from service.duration
        if (baseDuration > 0 && midVariant.duration !== baseDuration) {
          const durationDelta = baseDuration - Number(midVariant.duration);
          for (const v of variants) {
            const nextDuration = v.name === "Mid Back"
              ? baseDuration
              : Math.max(baseDuration, Number(v.duration) + durationDelta);
            db.prepare("UPDATE service_variants SET duration = ? WHERE id = ?").run(nextDuration, v.id);
            v.duration = nextDuration;
          }
        }

        // Sync description text if it contains Starting at $X | Waist (w): $Y | Bud/Butt (b): $Z
        const pricing = getHairLengthPricing({ ...svc, variants });
        if (pricing && nextDesc) {
          nextDesc = syncDescriptionHairLengthPrices(nextDesc, pricing);
        }
      }

      if (nextDesc && baseDuration > 0) {
        nextDesc = syncDescriptionApproxDuration(nextDesc, baseDuration);
      }

      if (nextDesc !== String(svc.description || '')) {
        db.prepare("UPDATE services SET description = ? WHERE id = ?").run(nextDesc, svc.id);
      }

      const currentImageUrl = String(svc.image_url || '').trim();
      if (currentImageUrl.startsWith('/images/styles/')) {
        db.prepare("UPDATE services SET image_url = NULL WHERE id = ?").run(svc.id);
      }
    }
  } catch (e) {
    console.error("[STARTUP VARIANT INTEGRITY SYNC ERROR]", e);
  }

  const insertQuestionIfMissing = db.prepare(`
    INSERT INTO service_intake_questions (service_id, category, question_key, label, input_type, required, sort_order, active)
    SELECT ?, ?, ?, ?, ?, ?, ?, 1
    WHERE NOT EXISTS (
      SELECT 1 FROM service_intake_questions
      WHERE COALESCE(service_id, -1) = COALESCE(?, -1)
      AND COALESCE(category, '') = COALESCE(?, '')
      AND question_key = ?
    )
  `);

  db.prepare(`
    UPDATE service_intake_questions
    SET active = 0
    WHERE service_id IS NULL
    AND category IS NULL
    AND question_key IN ('style_notes', 'hair_condition', 'sensitive_scalp')
  `).run();

  const passionTwist = servicesByName.get("Passion Twist");
  if (passionTwist) {
    insertQuestionIfMissing.run(passionTwist.id, null, "bring_hair_confirm", "Confirm you will bring 9 packs of Bohemian hair by Freetress.", "checkbox", 1, 5, passionTwist.id, null, "bring_hair_confirm");
  }

  const smallMedKnotless = servicesByName.get("Small/Medium Knotless Braids");
  if (smallMedKnotless) {
    const bohoOptionExists = db.prepare("SELECT 1 FROM service_options WHERE service_id = ? AND name = ?").get(smallMedKnotless.id, "Add Boho");
    if (!bohoOptionExists) {
      db.prepare(`
        INSERT INTO service_options (service_id, name, description, price_delta, duration_delta, option_type, required, sort_order, active)
        VALUES (?, ?, ?, ?, ?, 'addon', 0, 0, 1)
      `).run(smallMedKnotless.id, "Add Boho", "Add curly boho ends to your braids (+ $20)", 2000, 0);
    }
  }
}

try {
  seedServiceOperationsData();
} catch (err) {
  console.error("[Seed] Failed to seed service operations data:", err);
}

const app = express();
app.disable("x-powered-by");

// ADDED: Stripe webhook needs raw body BEFORE express.json() parses it
// We conditionally parse: raw for webhooks, JSON for everything else
app.use((req, res, next) => {
  if (req.path === '/api/stripe-webhook') {
    express.raw({ type: 'application/json' })(req, res, next);
  } else {
    helmet({
      contentSecurityPolicy: false,
      crossOriginOpenerPolicy: { policy: "same-origin-allow-popups" },
      crossOriginEmbedderPolicy: false,
    })(req, res, (helmetErr) => {
      if (helmetErr) return next(helmetErr);
      express.json({ limit: '1mb' })(req, res, next);
    });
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
  if (E2E_TEST_MODE || process.env.NODE_ENV === "test") {
    console.log(`[Email] (Test mode suppressed) To: ${to} | Subject: ${subject}`);
    return;
  }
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

function normalizeCustomerEmail(email: string | null | undefined): string {
  return sanitizeString(String(email || ''), 254).toLowerCase();
}

function normalizeCustomerPhone(phone: string | null | undefined): string {
  return sanitizeString(String(phone || ''), 25).replace(/[^\d]/g, '');
}

function getActiveCustomerBlock(email: string, phone?: string | null) {
  const normalizedEmail = normalizeCustomerEmail(email);
  const normalizedPhone = normalizeCustomerPhone(phone);
  if (!normalizedEmail && !normalizedPhone) return null;

  return db.prepare(`
    SELECT *
    FROM blocked_customers
    WHERE active = 1
    AND (
      (? != '' AND customer_email = ?)
      OR (? != '' AND customer_phone = ?)
    )
    ORDER BY updated_at DESC, created_at DESC
    LIMIT 1
  `).get(normalizedEmail, normalizedEmail, normalizedPhone, normalizedPhone) as any;
}

function blockCustomerForNoShow(booking: any) {
  const normalizedEmail = normalizeCustomerEmail(booking.customer_email);
  const normalizedPhone = normalizeCustomerPhone(booking.customer_phone);
  if (!normalizedEmail && !normalizedPhone) return;

  const existing = getActiveCustomerBlock(normalizedEmail, normalizedPhone);
  const reason = 'No-show appointment';

  if (existing) {
    db.prepare(`
      UPDATE blocked_customers
      SET customer_email = COALESCE(customer_email, ?),
          customer_phone = COALESCE(customer_phone, ?),
          reason = ?,
          source_booking_id = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(normalizedEmail || null, normalizedPhone || null, reason, booking.id, existing.id);
  } else {
    db.prepare(`
      INSERT INTO blocked_customers (customer_email, customer_phone, reason, source_booking_id)
      VALUES (?, ?, ?, ?)
    `).run(normalizedEmail || null, normalizedPhone || null, reason, booking.id);
  }

  recordBookingEvent({
    bookingId: booking.id,
    actorType: 'admin',
    eventType: 'customer_booking_blocked',
    message: 'Customer blocked from future online booking after no-show.',
    metadata: {
      customerEmail: normalizedEmail || null,
      customerPhone: normalizedPhone || null,
    },
  });
}

function deactivateNoShowBlockForBooking(bookingId: number | string) {
  db.prepare(`
    UPDATE blocked_customers
    SET active = 0,
        updated_at = CURRENT_TIMESTAMP
    WHERE source_booking_id = ?
    AND active = 1
  `).run(bookingId);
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
    return `Paid services must be at least $${(DEPOSIT_BASE_AMOUNT_CENTS / 100).toFixed(2)} to cover the required non-refundable booking deposit.`;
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
    WHERE status NOT IN ('cancelled', 'completed', 'declined', 'no_show')
    AND COALESCE(booking_type, 'appointment') = 'appointment'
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
// Added: phone number, tangle-free notice, 15-min grace period, non-refundable notice.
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
  manageToken?: string;
  balanceDueCents?: number;
  servicePriceCents?: number;
  hasBoho?: boolean;
  customStyleNotes?: string | null;
}) {
  try {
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
  const safeNotes   = booking.customStyleNotes ? sanitizeString(booking.customStyleNotes, 500) : null;
  const heading = booking.isPending ? 'Consultation Request Received' : 'Booking Confirmed!';
  const intro = booking.isPending
    ? `We received your request for <strong>Black Diamond Braids & Weaves</strong>. We'll review the style details and confirm the appointment shortly.`
    : `Thank you for choosing <strong>Black Diamond Braids & Weaves</strong>! Your appointment is locked in and we can't wait to see you.`;
  const formattedDate = new Date(booking.date).toLocaleString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true, timeZone: SALON_TIMEZONE
  });
  const manageUrl = booking.manageToken ? `${APP_URL}/manage?token=${encodeURIComponent(booking.manageToken)}` : null;

  const balanceCents = typeof booking.balanceDueCents === 'number'
    ? booking.balanceDueCents
    : (typeof booking.servicePriceCents === 'number' && booking.servicePriceCents > 0
        ? Math.max(0, booking.servicePriceCents - DEPOSIT_BASE_AMOUNT_CENTS)
        : null);
  const formattedBalance = balanceCents !== null ? formatCurrencyCents(balanceCents) : null;
  const formattedTotal = typeof booking.servicePriceCents === 'number' && booking.servicePriceCents > 0
    ? formatCurrencyCents(booking.servicePriceCents)
    : null;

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
        ${booking.hasBoho ? `<p style="margin: 6px 0;"><strong>✨ Add-on:</strong> Boho Curls (+$20.00)</p>` : ''}
        ${safeNotes ? `<p style="margin: 6px 0;"><strong>📝 Style Notes / Desired Look:</strong> ${safeNotes}</p>` : ''}
        <p style="margin: 6px 0;"><strong>📍 Location:</strong> 123 Example St, Marietta, GA 30067<br/>
          <span style="font-size: 12px; color: #888;">(Private home-based studio — full arrival instructions below)</span>
        </p>
        ${!booking.isTBD && formattedBalance !== null ? `
          <hr style="border: 0; border-top: 1px solid #e5e5e5; margin: 12px 0;" />
          ${formattedTotal ? `<p style="margin: 6px 0; color: #444;"><strong>💰 Total Service Price:</strong> ${formattedTotal}</p>` : ''}
          <p style="margin: 6px 0; color: #444;"><strong>💳 Deposit Paid:</strong> ${DEPOSIT_DISPLAY} (${DEPOSIT_POLICY_LABEL})</p>
          <p style="margin: 8px 0 2px 0; font-size: 16px; color: #111;">
            <strong>💵 Remaining Balance Due at Appointment:</strong> 
            <span style="color: #ff0090; font-weight: bold; font-size: 18px;">${formattedBalance}</span>
          </p>
          <p style="margin: 2px 0 0 0; font-size: 12px; color: #777;">Payable at your service via <strong>${BALANCE_PAYMENT_METHODS}</strong></p>
        ` : ''}
      </div>

      ${booking.isTBD ? `
        <div style="background: #fff8e1; padding: 14px 18px; border-radius: 10px; margin: 20px 0; border-left: 4px solid #f57f17;">
          <p style="margin: 0; color: #b78103; font-weight: bold;">💬 Custom Style Review Notice</p>
          <p style="margin: 6px 0 0 0; color: #555; font-size: 13px; line-height: 1.5;">
            Your custom style request is currently pending review. Please make sure you have texted reference photos of your desired look to <strong>(555) 010-0000</strong> so we can confirm feasibility, determine exact duration, and finalize your pricing. Custom appointments remain tentative until confirmed by the studio.
          </p>
        </div>
      ` : `
        <p>✅ Your <strong>${DEPOSIT_POLICY_LABEL}</strong> has been received. Your card was charged <strong>${DEPOSIT_DISPLAY}</strong>, and this deposit is <strong>non-refundable under all circumstances</strong>.${formattedBalance ? ` Your remaining balance of <strong style="color: #ff0090; font-size: 15px;">${formattedBalance}</strong> is due at your appointment and may be paid by <strong>${BALANCE_PAYMENT_METHODS}</strong>.` : ` The remaining balance is due at your appointment and may be paid by <strong>${BALANCE_PAYMENT_METHODS}</strong>.`}</p>
      `}

      ${manageUrl ? `
        <div style="text-align: center; margin: 24px 0;">
          <a href="${manageUrl}" style="background-color: #ff0090; color: white; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: bold;">Manage Appointment</a>
        </div>
      ` : ''}

      <div style="background: #fff8e1; padding: 16px; border-radius: 10px; margin: 20px 0; border: 1px solid #ffe082;">
        <h3 style="margin: 0 0 10px 0; color: #f57f17;">📋 Please Read Before Your Appointment</h3>
        <ul style="margin: 0; padding-left: 20px; color: #555; line-height: 1.8;">
          <li><strong>Grace period:</strong> There is a <strong>15-minute grace period</strong> for late arrivals. After 15 minutes, your appointment may be cancelled and your deposit will be forfeited.</li>
          <li><strong>Deposit policy:</strong> Your ${DEPOSIT_POLICY_LABEL} (${DEPOSIT_DISPLAY} charged today) is <strong>non-refundable</strong> under all circumstances.</li>
          <li><strong>Remaining balance:</strong> ${formattedBalance ? `<strong style="color: #111;">${formattedBalance}</strong> due at your appointment by <strong>${BALANCE_PAYMENT_METHODS}</strong>.` : `Due at your appointment by <strong>${BALANCE_PAYMENT_METHODS}</strong>.`}</li>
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
        ${booking.hasBoho ? `<p style="margin: 6px 0;"><strong>✨ Add-on:</strong> Boho Curls (+$20.00)</p>` : ''}
        ${safeNotes ? `<p style="margin: 6px 0;"><strong>📝 Client's Style Description:</strong> ${safeNotes}</p>` : ''}
        <p style="margin: 6px 0;"><strong>Deposit:</strong> ${booking.isTBD ? 'No deposit collected yet (consultation request)' : `${DEPOSIT_DISPLAY} received - non-refundable`}</p>
        ${!booking.isTBD && formattedTotal ? `<p style="margin: 6px 0;"><strong>Total Service Price:</strong> ${formattedTotal}</p>` : ''}
        ${!booking.isTBD && formattedBalance ? `<p style="margin: 6px 0;"><strong>Remaining Balance to Collect:</strong> <strong style="color: #ff0090;">${formattedBalance}</strong> (via ${BALANCE_PAYMENT_METHODS})</p>` : ''}
        ${booking.isTBD ? `
          <div style="margin-top: 12px; padding: 10px; background: #fff3e0; border-radius: 6px; border: 1px solid #ffe0b2;">
            <strong style="color: #b78103;">⚠️ Action Needed (Custom Style):</strong>
            <p style="margin: 4px 0 0 0; font-size: 12px; color: #555;">
              Verify that you received reference photos from this client (Phone: <strong>${safePhone}</strong>). Confirm style feasibility, set final price, and update status in the admin dashboard.
            </p>
          </div>
        ` : ''}
      </div>
      <p style="font-size: 12px; color: #999;">This is an automated notification from your Black Diamond Braids booking system.</p>
    </div>
  `;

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
    console.error(`[Email] Failed to send confirmation email:`, error);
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
// Reschedule Email
// ──────────────────────────────────────────────────
async function sendRescheduleEmail(booking: {
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  serviceName: string;
  oldDate: string;
  newDate: string;
  manageToken?: string;
  rescheduleCount?: number;
}) {
  try {
    console.log(`[Email] Preparing reschedule email for ${booking.customerEmail}...`);
    if (!gmailTransporter && !resend) {
      console.log("[Email] No email provider configured.");
      return;
    }

    const safeName = sanitizeString(booking.customerName, 100);
    const safeService = sanitizeString(booking.serviceName, 100);
    const safePhone = booking.customerPhone ? sanitizeString(booking.customerPhone, 20) : 'Not provided';
    const oldFormattedDate = new Date(booking.oldDate).toLocaleString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true, timeZone: SALON_TIMEZONE
    });
    const newFormattedDate = new Date(booking.newDate).toLocaleString('en-US', {
      weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
      hour: 'numeric', minute: '2-digit', hour12: true, timeZone: SALON_TIMEZONE
    });
    const manageUrl = booking.manageToken ? `${APP_URL}/manage?token=${encodeURIComponent(booking.manageToken)}` : null;

    const customerHtml = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eee; border-radius: 12px;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h1 style="color: #ff0090; margin: 0; font-size: 28px;">🗓️ Appointment Rescheduled</h1>
          <p style="color: #666; margin-top: 6px;">Black Diamond Braids & Weaves</p>
        </div>

        <p>Hi ${safeName},</p>
        <p>Your appointment has been successfully rescheduled. Here are your updated appointment details:</p>

        <div style="background: #fdf2f8; border: 1px solid #fbcfe8; border-radius: 10px; padding: 18px; margin: 20px 0;">
          <p style="margin: 6px 0;"><strong>💇 Service:</strong> ${safeService}</p>
          <p style="margin: 6px 0; color: #888;"><strong>Previous Time:</strong> <strike>${oldFormattedDate} (ET)</strike></p>
          <p style="margin: 8px 0 6px 0; font-size: 16px; color: #111;">
            <strong>✨ New Time:</strong> <span style="color: #ff0090; font-weight: bold;">${newFormattedDate} (ET)</span>
          </p>
          <p style="margin: 6px 0;"><strong>📍 Location:</strong> 123 Example St, Marietta, GA 30067<br/>
            <span style="font-size: 12px; color: #888;">(Private home-based studio)</span>
          </p>
        </div>

        <div style="background: #fff8e1; padding: 16px; border-radius: 10px; margin: 20px 0; border: 1px solid #ffe082;">
          <h3 style="margin: 0 0 10px 0; color: #f57f17;">📋 Important Policy Reminders</h3>
          <ul style="margin: 0; padding-left: 20px; color: #555; line-height: 1.8;">
            <li><strong>Grace period:</strong> There is a <strong>15-minute grace period</strong> for late arrivals. After 15 minutes, your appointment may be cancelled and your deposit will be forfeited.</li>
            <li><strong>One Reschedule Limit:</strong> You have used your <strong>1 allowed courtesy reschedule</strong> for this deposit. Any additional reschedule request will forfeit your deposit, and a new appointment must be booked.</li>
            <li><strong>Non-refundable deposit:</strong> Deposits remain strictly non-refundable under all circumstances.</li>
          </ul>
        </div>

        ${manageUrl ? `
          <div style="text-align: center; margin: 24px 0;">
            <a href="${manageUrl}" style="background-color: #ff0090; color: white; padding: 12px 20px; border-radius: 8px; text-decoration: none; font-weight: bold;">View / Manage Appointment</a>
          </div>
        ` : ''}

        <p>Questions? Call or text us at <strong>(555) 010-0000</strong> or email <a href="mailto:studio@example.com">studio@example.com</a></p>

        <hr style="border: 0; border-top: 1px solid #eee; margin: 30px 0;" />
        <p style="font-size: 12px; color: #999; text-align: center;">
          Black Diamond Braids & Weaves · 123 Example St, Marietta, GA 30067
        </p>
      </div>
    `;

    const adminHtml = `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eee; border-radius: 12px;">
        <h2 style="color: #ff0090;">🗓️ Booking Rescheduled!</h2>
        <div style="background: #f9f9f9; padding: 16px; border-radius: 10px; margin: 16px 0;">
          <p style="margin: 6px 0;"><strong>Client:</strong> ${safeName}</p>
          <p style="margin: 6px 0;"><strong>Email:</strong> ${booking.customerEmail}</p>
          <p style="margin: 6px 0;"><strong>Phone:</strong> ${safePhone}</p>
          <p style="margin: 6px 0;"><strong>Service:</strong> ${safeService}</p>
          <p style="margin: 6px 0; color: #888;"><strong>Previous Time:</strong> <strike>${oldFormattedDate} (ET)</strike></p>
          <p style="margin: 6px 0;"><strong>New Date & Time:</strong> <strong style="color: #ff0090;">${newFormattedDate} (ET)</strong></p>
          <p style="margin: 6px 0;"><strong>Reschedule Count:</strong> ${booking.rescheduleCount || 1} of 1 allowed</p>
          <p style="margin: 6px 0; color: #d97706; font-size: 13px;"><strong>Policy Note:</strong> Customer has utilized their 1 grace reschedule. Deposit remains non-refundable.</p>
        </div>
        <p style="font-size: 12px; color: #999;">This is an automated notification from your Black Diamond Braids booking system.</p>
      </div>
    `;

    await Promise.all([
      sendEmail({
        to: booking.customerEmail,
        subject: `🗓️ Appointment Rescheduled – Black Diamond Braids`,
        html: customerHtml,
      }),
      sendEmail({
        to: STUDIO_EMAIL,
        subject: `🗓️ Rescheduled: ${safeName} – ${safeService} to ${newFormattedDate}`,
        html: adminHtml,
      }),
    ]);
    console.log(`[Email] ✓ Reschedule email sent to ${booking.customerEmail} + studio`);
  } catch (error) {
    console.error(`[Email] Failed to send reschedule email:`, error);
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

function getNumericSetting(key: string, fallback: number): number {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as any;
    const parsed = row ? Number(row.value) : fallback;
    return Number.isFinite(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function createManageToken(): string {
  return crypto.randomBytes(24).toString("hex");
}

function asJsonText(value: unknown): string | null {
  if (value == null) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

function claimGuestBookingsForUser(userId: number, email: string) {
  const normalizedEmail = String(email || '').toLowerCase();
  if (!userId || !isValidEmail(normalizedEmail)) return;

  db.prepare(`
    UPDATE bookings
    SET user_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE user_id IS NULL
    AND LOWER(customer_email) = ?
  `).run(userId, normalizedEmail);
}

function recordBookingEvent({
  bookingId,
  bookingAttemptId,
  actorType,
  eventType,
  message,
  metadata,
}: {
  bookingId?: number | string | null;
  bookingAttemptId?: string | null;
  actorType: string;
  eventType: string;
  message?: string | null;
  metadata?: unknown;
}) {
  db.prepare(`
    INSERT INTO booking_events (booking_id, booking_attempt_id, actor_type, event_type, message, metadata)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    bookingId || null,
    bookingAttemptId || null,
    actorType,
    eventType,
    message || null,
    asJsonText(metadata),
  );
}

function enqueueNotificationJob({
  bookingId,
  notificationType,
  recipientEmail,
  subject,
  html,
  scheduledFor,
}: {
  bookingId?: number | string | null;
  notificationType: string;
  recipientEmail: string;
  subject: string;
  html: string;
  scheduledFor: string;
}) {
  if (!isValidEmail(recipientEmail)) return;
  db.prepare(`
    INSERT INTO notification_jobs (booking_id, notification_type, recipient_email, subject, html, scheduled_for)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(bookingId || null, notificationType, recipientEmail.toLowerCase(), subject, html, scheduledFor);
}

function getReminderHtml(booking: any, reminderLabel: string) {
  const safeName = sanitizeString(booking.customer_name || booking.customerName || '', 100);
  const safeService = sanitizeString(booking.service_name || booking.serviceName || booking.service_name_snapshot || 'your service', 120);
  const formattedDate = new Date(booking.booking_date || booking.date).toLocaleString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true, timeZone: SALON_TIMEZONE
  });

  const balanceCents = typeof booking.balance_due_cents === 'number'
    ? booking.balance_due_cents
    : (typeof booking.balanceDueCents === 'number' ? booking.balanceDueCents : null);
  const balanceDisplay = balanceCents !== null && balanceCents > 0
    ? `<strong>${formatCurrencyCents(balanceCents)}</strong> due at the appointment by ${BALANCE_PAYMENT_METHODS}`
    : `Due at the appointment by ${BALANCE_PAYMENT_METHODS}`;

  return `
    <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 24px; border: 1px solid #eee; border-radius: 12px;">
      <h2 style="color: #ff0090; margin-top: 0;">Appointment Reminder</h2>
      <p>Hi <strong>${safeName}</strong>, this is your ${reminderLabel} reminder for <strong>${safeService}</strong>.</p>
      <div style="background: #fafafa; padding: 16px; border-radius: 10px; border-left: 4px solid #ff0090;">
        <p style="margin: 6px 0;"><strong>Date & Time:</strong> ${formattedDate} (ET)</p>
        <p style="margin: 6px 0;"><strong>Deposit:</strong> ${DEPOSIT_POLICY_LABEL} (${DEPOSIT_DISPLAY} charged today) is non-refundable under all circumstances.</p>
        <p style="margin: 6px 0;"><strong>Remaining balance:</strong> ${balanceDisplay}.</p>
      </div>
      <p>Please arrive on time and ready for your appointment (15-minute grace period applies).</p>
      <p>Questions? Call or text <strong>(555) 010-0000</strong>.</p>
    </div>
  `;
}

const DEFAULT_GOOGLE_REVIEW_URL = 'https://share.google/pAb7PmMZubbsdE29Q';

function getGoogleReviewUrl(): string {
  try {
    const row = db.prepare("SELECT value FROM settings WHERE key = 'google_review_url'").get() as any;
    if (row?.value) {
      try {
        return JSON.parse(row.value);
      } catch {
        return row.value;
      }
    }
  } catch {}
  return DEFAULT_GOOGLE_REVIEW_URL;
}

function getReviewRequestHtml(booking: any, reviewUrl?: string) {
  const targetUrl = reviewUrl || getGoogleReviewUrl();
  const safeName = sanitizeString(booking.customer_name || booking.customerName || '', 100);
  const safeService = sanitizeString(booking.service_name || booking.serviceName || booking.service_name_snapshot || 'your style', 120);

  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 32px 24px; border: 1px solid #eaeaea; border-radius: 16px; background: #ffffff; color: #1a1a1a;">
      <div style="text-align: center; margin-bottom: 28px;">
        <h1 style="color: #ff0090; margin: 0; font-size: 26px; font-weight: 700;">How Was Your Experience? ✨</h1>
        <p style="color: #666666; margin-top: 8px; font-size: 15px;">Black Diamond Braids & Weaves</p>
      </div>

      <p style="font-size: 16px; line-height: 1.6; margin: 16px 0;">Hi <strong>${safeName}</strong>,</p>

      <p style="font-size: 15px; line-height: 1.6; color: #333333; margin: 16px 0;">
        Thank you so much for choosing <strong>Black Diamond Braids & Weaves</strong> for your <strong>${safeService}</strong>! We hope you are loving your new look and feeling confident and gorgeous.
      </p>

      <p style="font-size: 15px; line-height: 1.6; color: #333333; margin: 16px 0;">
        As a boutique studio, your voice and support mean the world to us. If you enjoyed your time with us and love your hair, could you take 30 seconds to leave us a <strong>5-star Google review</strong>?
      </p>

      <div style="text-align: center; margin: 36px 0;">
        <a href="${targetUrl}" target="_blank" rel="noopener noreferrer" style="display: inline-block; background: linear-gradient(135deg, #ff0090 0%, #d8007a 100%); color: #ffffff; padding: 16px 32px; border-radius: 9999px; text-decoration: none; font-weight: 700; font-size: 16px; box-shadow: 0 4px 14px rgba(255, 0, 144, 0.35); letter-spacing: 0.2px;">
          ⭐ Leave Us a 5-Star Review
        </a>
      </div>

      <div style="background: #fafafa; border-radius: 12px; padding: 20px; margin: 28px 0; text-align: center; border: 1px solid #f0f0f0;">
        <div style="color: #f59e0b; font-size: 22px; margin-bottom: 6px; letter-spacing: 2px;">★★★★★</div>
        <p style="margin: 0; font-size: 13px; color: #666666; line-height: 1.5;">
          Your review helps other clients discover our work and helps our studio grow. Thank you for your continued support!
        </p>
      </div>

      <p style="font-size: 14px; line-height: 1.6; color: #555555; margin-top: 24px;">
        Have questions or want care advice for your braids? Call or text us anytime at <strong>(555) 010-0000</strong>.
      </p>

      <hr style="border: 0; border-top: 1px solid #eeeeee; margin: 30px 0 20px 0;" />
      <p style="font-size: 12px; color: #999999; text-align: center; margin: 0;">
        Black Diamond Braids & Weaves · 123 Example St, Marietta, GA 30067
      </p>
    </div>
  `;
}

function scheduleReviewRequestJob(
  bookingId: number | string,
  booking: any,
  options?: { delayHours?: number; immediate?: boolean }
) {
  const customerEmail = booking.customer_email || booking.customerEmail;
  if (!isValidEmail(customerEmail)) return;

  const existingJob = db.prepare(`
    SELECT id, status FROM notification_jobs
    WHERE booking_id = ? AND notification_type = 'review_request'
    AND status IN ('pending', 'sent')
    LIMIT 1
  `).get(bookingId);

  if (existingJob) return;

  let scheduledAt: number;
  if (options?.immediate) {
    scheduledAt = Date.now();
  } else {
    const appointmentTime = new Date(booking.booking_date || booking.date).getTime();
    if (!Number.isFinite(appointmentTime)) return;
    const durationMins = Number(booking.duration || 60);
    const delayHours = typeof options?.delayHours === 'number' ? options.delayHours : 24;
    // 24 hours after completion
    scheduledAt = appointmentTime + (durationMins * 60 * 1000) + (delayHours * 60 * 60 * 1000);
  }

  enqueueNotificationJob({
    bookingId,
    notificationType: 'review_request',
    recipientEmail: customerEmail,
    subject: 'How was your experience with Black Diamond Braids? ✨',
    html: getReviewRequestHtml(booking),
    scheduledFor: new Date(scheduledAt).toISOString(),
  });
}

function scheduleReminderJobs(bookingId: number | string, booking: any) {
  const appointmentTime = new Date(booking.booking_date || booking.date).getTime();
  if (!Number.isFinite(appointmentTime)) return;

  const jobs = [
    { hours: 24, label: '24-hour', type: 'appointment_reminder_24h' },
    { hours: 2, label: '2-hour', type: 'appointment_reminder_2h' },
  ];

  for (const job of jobs) {
    const scheduledAt = appointmentTime - job.hours * 60 * 60 * 1000;
    if (scheduledAt <= Date.now()) continue;

    enqueueNotificationJob({
      bookingId,
      notificationType: job.type,
      recipientEmail: booking.customer_email || booking.customerEmail,
      subject: `${job.label} Reminder - Black Diamond Braids`,
      html: getReminderHtml(booking, job.label),
      scheduledFor: new Date(scheduledAt).toISOString(),
    });
  }

  // Schedule automated Google Review request for 24 hours after service completion
  scheduleReviewRequestJob(bookingId, booking);
}

function autoCompletePastBookings() {
  const candidates = db.prepare(`
    SELECT b.*,
           COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name
    FROM bookings b
    LEFT JOIN services s ON s.id = b.service_id
    WHERE b.status = 'confirmed'
    AND COALESCE(b.booking_type, 'appointment') = 'appointment'
    AND strftime('%s', b.booking_date) IS NOT NULL
    AND CAST(strftime('%s', b.booking_date) AS INTEGER) <= CAST(strftime('%s', 'now', '-24 hours') AS INTEGER)
  `).all() as any[];

  if (candidates.length === 0) return 0;

  const completeBooking = db.transaction((rows: any[]) => {
    for (const booking of rows) {
      db.prepare(`
        UPDATE bookings
        SET status = 'completed',
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(booking.id);
      recordBookingEvent({
        bookingId: booking.id,
        actorType: 'system',
        eventType: 'booking_auto_completed',
        message: 'Booking automatically marked completed 24 hours after the appointment start time.',
      });
      // Ensure Google Review request is scheduled for completed appointment
      scheduleReviewRequestJob(booking.id, booking);
    }
  });

  completeBooking(candidates);
  io.emit("booking:updated");
  return candidates.length;
}

async function processNotificationJobs() {
  if (!gmailTransporter && !resend) return;

  const jobs = db.prepare(`
    SELECT * FROM notification_jobs
    WHERE status = 'pending'
    AND CAST(strftime('%s', scheduled_for) AS INTEGER) <= strftime('%s', 'now')
    ORDER BY scheduled_for ASC
    LIMIT 10
  `).all() as any[];

  for (const job of jobs) {
    if (job.booking_id) {
      const booking = db.prepare("SELECT status FROM bookings WHERE id = ?").get(job.booking_id) as any;
      // Do not send notifications (especially review requests) to cancelled or no-show bookings
      if (!booking || ['cancelled', 'no_show', 'declined'].includes(booking.status)) {
        db.prepare("UPDATE notification_jobs SET status = 'cancelled' WHERE id = ?").run(job.id);
        continue;
      }
    }

    try {
      await sendEmail({ to: job.recipient_email, subject: job.subject, html: job.html });
      db.prepare(`
        UPDATE notification_jobs
        SET status = 'sent', sent_at = ?, attempts = attempts + 1, last_error = NULL
        WHERE id = ?
      `).run(new Date().toISOString(), job.id);
    } catch (err: any) {
      const attempts = Number(job.attempts || 0) + 1;
      db.prepare(`
        UPDATE notification_jobs
        SET status = ?, attempts = ?, last_error = ?
        WHERE id = ?
      `).run(attempts >= 3 ? 'failed' : 'pending', attempts, sanitizeString(err?.message || 'Failed to send', 500), job.id);
    }
  }
}

function isSlotAvailable(
  dateStr: string,
  durationMins: number,
  options?: {
    excludeSessionId?: string;
    excludeBookingId?: number | string | null;
    allowBufferAfterBusinessHours?: boolean;
  },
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

      const serviceEnd = requestedStart + durationMins * 60 * 1000;
      const businessHoursEnd = options?.allowBufferAfterBusinessHours ? serviceEnd : requestedEnd;

      if (
        requestedStart < dayStart.getTime() ||
        requestedStart > latestBookingStart.getTime() ||
        businessHoursEnd > dayEnd.getTime()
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

  claimGuestBookingsForUser(Number(user.id), normalizedEmail);
  return user;
}

function resetE2ETestData() {
  const tables = [
    "booking_events",
    "payment_transactions",
    "notification_jobs",
    "booking_attempts",
    "waitlist_entries",
    "client_notes",
    "blocked_customers",
    "analytics_events",
    "bookings",
    "slot_holds",
    "blocked_slots",
    "magic_links",
    "users",
  ];
  const reset = db.transaction(() => {
    for (const table of tables) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    db.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${tables.map(() => '?').join(', ')})`).run(...tables);
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('cancellation_window_hours', '0')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('reschedule_window_hours', '0')").run();
    db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('min_lead_time_hours', '0')").run();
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
  claimGuestBookingsForUser(Number(user.id), link.email);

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
    claimGuestBookingsForUser(Number(user.id), String(email).toLowerCase());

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
function getBookingForOwner(bookingId: number, userId: number, email: string) {
  return db.prepare(`
    SELECT * FROM bookings
    WHERE id = ?
    AND (
      user_id = ?
      OR (user_id IS NULL AND LOWER(customer_email) = ?)
    )
  `).get(bookingId, userId, email.toLowerCase()) as any;
}

function assertBookingCanBeCancelled(booking: any, actorType: 'customer' | 'admin' | 'manage_link') {
  if (!booking) return "Booking not found";
  if (booking.status === 'cancelled') return "Booking already cancelled";
  if (booking.status === 'completed') return "Completed bookings cannot be cancelled";
  if (booking.status === 'no_show') return "No-show bookings cannot be cancelled online";

  const appointmentTime = new Date(booking.booking_date).getTime();
  if (!Number.isFinite(appointmentTime)) return "Invalid booking date";
  if (appointmentTime < Date.now()) return "Cannot cancel past bookings";

  if (actorType !== 'admin' && booking.booking_type !== 'request') {
    const cancellationWindowMs = getNumericSetting('cancellation_window_hours', 24) * 60 * 60 * 1000;
    if (appointmentTime - Date.now() < cancellationWindowMs) {
      return `Online cancellations close ${getNumericSetting('cancellation_window_hours', 24)} hours before your appointment. Please text the studio. Deposits remain non-refundable.`;
    }
  }

  return null;
}

function cancelBookingRecord(booking: any, actorType: 'customer' | 'admin' | 'manage_link', reason = '') {
  const error = assertBookingCanBeCancelled(booking, actorType);
  if (error) throw new Error(error);

  db.prepare(`
    UPDATE bookings
    SET status = 'cancelled',
        cancelled_at = ?,
        cancel_reason = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(new Date().toISOString(), sanitizeString(reason, 500), booking.id);

  db.prepare(`
    UPDATE notification_jobs
    SET status = 'cancelled'
    WHERE booking_id = ?
    AND status = 'pending'
  `).run(booking.id);

  recordBookingEvent({
    bookingId: booking.id,
    actorType,
    eventType: 'booking_cancelled',
    message: 'Booking cancelled. Deposit remains non-refundable.',
    metadata: { reason },
  });

  const service = db.prepare("SELECT name FROM services WHERE id = ?").get(booking.service_id) as any;
  sendCancellationEmail({
    customerName: booking.customer_name,
    customerEmail: booking.customer_email,
    serviceName: booking.service_name_snapshot || service?.name || 'Unknown Service',
    date: booking.booking_date,
  }).catch(() => {});

  io.emit("booking:updated");
}

app.get("/api/my-bookings", authenticate, (req: any, res) => {
  autoCompletePastBookings();
  claimGuestBookingsForUser(Number(req.user.id), String(req.user.email || '').toLowerCase());
  const bookings = db.prepare(`
    SELECT
      b.*,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name,
      COALESCE(b.service_price_snapshot, s.price, 0) as service_price,
      CASE WHEN b.manage_token IS NOT NULL THEN '/manage?token=' || b.manage_token ELSE NULL END as manage_url
    FROM bookings b
    LEFT JOIN services s ON b.service_id = s.id
    WHERE b.user_id = ?
    OR (b.user_id IS NULL AND LOWER(b.customer_email) = ?)
    ORDER BY b.booking_date DESC
  `).all(req.user.id, String(req.user.email || '').toLowerCase());
  res.json(bookings);
});

app.post("/api/bookings/cancel", authenticate, (req: any, res) => {
  const { bookingId } = req.body;
  if (!bookingId || typeof bookingId !== 'number') return res.status(400).json({ error: "Valid booking ID required" });

  const booking = getBookingForOwner(bookingId, Number(req.user.id), String(req.user.email || '').toLowerCase());
  if (!booking) return res.status(404).json({ error: "Booking not found" });

  try {
    cancelBookingRecord(booking, 'customer', req.body?.reason || 'Customer cancellation');
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message || "Could not cancel booking" });
  }
});

app.post("/api/bookings/reschedule", authenticate, (req: any, res) => {
  const { bookingId, date } = req.body;
  if (!bookingId || typeof bookingId !== 'number') return res.status(400).json({ error: "Valid booking ID required" });
  if (!date || typeof date !== 'string' || Number.isNaN(new Date(date).getTime())) return res.status(400).json({ error: "Valid new date required" });

  const booking = getBookingForOwner(bookingId, Number(req.user.id), String(req.user.email || '').toLowerCase());
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  if (booking.status !== 'confirmed' && booking.status !== 'pending') return res.status(400).json({ error: "Only active bookings can be rescheduled" });
  if (booking.booking_type !== 'appointment') return res.status(400).json({ error: "Requests must be confirmed by the studio before rescheduling." });

  if ((booking.reschedule_count || 0) >= 1) {
    return res.status(400).json({
      error: "This appointment has already been rescheduled once. Per salon policy, clients are allowed one grace reschedule. Further changes require forfeiting the deposit and booking a new appointment."
    });
  }

  const appointmentTime = new Date(booking.booking_date).getTime();
  const rescheduleWindowHours = getNumericSetting('reschedule_window_hours', 48);
  const rescheduleWindowMs = rescheduleWindowHours * 60 * 60 * 1000;
  if (appointmentTime - Date.now() < rescheduleWindowMs) {
    return res.status(400).json({ error: `Online rescheduling closes ${rescheduleWindowHours} hours before your appointment. Please text the studio. Deposits remain non-refundable.` });
  }
  if (new Date(date).getTime() <= Date.now()) return res.status(400).json({ error: "New appointment time must be in the future" });
  if (!isSlotAvailable(date, booking.duration, { excludeBookingId: booking.id, allowBufferAfterBusinessHours: true })) {
    return res.status(409).json({ error: "That time is no longer available." });
  }

  const oldDate = booking.booking_date;
  const newRescheduleCount = (booking.reschedule_count || 0) + 1;
  db.prepare(`
    UPDATE bookings
    SET booking_date = ?, reschedule_count = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(date, newRescheduleCount, booking.id);
  db.prepare("UPDATE notification_jobs SET status = 'cancelled' WHERE booking_id = ? AND status = 'pending'").run(booking.id);
  scheduleReminderJobs(booking.id, { ...booking, booking_date: date });
  recordBookingEvent({
    bookingId: booking.id,
    actorType: 'customer',
    eventType: 'booking_rescheduled',
    message: 'Customer rescheduled booking. Original deposit carried forward and remains non-refundable.',
    metadata: { oldDate, newDate: date, rescheduleCount: newRescheduleCount },
  });

  const service = db.prepare("SELECT name FROM services WHERE id = ?").get(booking.service_id) as any;
  sendRescheduleEmail({
    customerName: booking.customer_name,
    customerEmail: booking.customer_email,
    customerPhone: booking.customer_phone,
    serviceName: booking.service_name_snapshot || service?.name || 'Braiding Service',
    oldDate,
    newDate: date,
    manageToken: booking.manage_token,
    rescheduleCount: newRescheduleCount,
  }).catch((err) => console.error('[Email] Failed to send reschedule email:', err));

  io.emit("booking:updated");
  res.json({ success: true, booking_date: date, reschedule_count: newRescheduleCount });
});

app.post("/api/manage-booking/:token/reschedule", (req, res) => {
  const token = sanitizeString(req.params.token || '', 80);
  const { date } = req.body;
  if (!token) return res.status(400).json({ error: "Manage token required" });
  if (!date || typeof date !== 'string' || Number.isNaN(new Date(date).getTime())) return res.status(400).json({ error: "Valid new date required" });

  const booking = db.prepare("SELECT * FROM bookings WHERE manage_token = ?").get(token) as any;
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  if (booking.status !== 'confirmed' && booking.status !== 'pending') return res.status(400).json({ error: "Only active bookings can be rescheduled" });
  if (booking.booking_type !== 'appointment') return res.status(400).json({ error: "Requests must be confirmed by the studio before rescheduling." });

  if ((booking.reschedule_count || 0) >= 1) {
    return res.status(400).json({
      error: "This appointment has already been rescheduled once. Per salon policy, clients are allowed one grace reschedule. Further changes require forfeiting the deposit and booking a new appointment."
    });
  }

  const appointmentTime = new Date(booking.booking_date).getTime();
  const rescheduleWindowHours = getNumericSetting('reschedule_window_hours', 48);
  const rescheduleWindowMs = rescheduleWindowHours * 60 * 60 * 1000;
  if (appointmentTime - Date.now() < rescheduleWindowMs) {
    return res.status(400).json({ error: `Online rescheduling closes ${rescheduleWindowHours} hours before your appointment. Please text the studio. Deposits remain non-refundable.` });
  }
  if (new Date(date).getTime() <= Date.now()) return res.status(400).json({ error: "New appointment time must be in the future" });
  if (!isSlotAvailable(date, booking.duration, { excludeBookingId: booking.id, allowBufferAfterBusinessHours: true })) {
    return res.status(409).json({ error: "That time is no longer available." });
  }

  const oldDate = booking.booking_date;
  const newRescheduleCount = (booking.reschedule_count || 0) + 1;
  db.prepare(`
    UPDATE bookings
    SET booking_date = ?, reschedule_count = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(date, newRescheduleCount, booking.id);
  db.prepare("UPDATE notification_jobs SET status = 'cancelled' WHERE booking_id = ? AND status = 'pending'").run(booking.id);
  scheduleReminderJobs(booking.id, { ...booking, booking_date: date });
  recordBookingEvent({
    bookingId: booking.id,
    actorType: 'manage_link',
    eventType: 'booking_rescheduled',
    message: 'Customer rescheduled booking from manage link. Original deposit carried forward and remains non-refundable.',
    metadata: { oldDate, newDate: date, rescheduleCount: newRescheduleCount },
  });

  const service = db.prepare("SELECT name FROM services WHERE id = ?").get(booking.service_id) as any;
  sendRescheduleEmail({
    customerName: booking.customer_name,
    customerEmail: booking.customer_email,
    customerPhone: booking.customer_phone,
    serviceName: booking.service_name_snapshot || service?.name || 'Braiding Service',
    oldDate,
    newDate: date,
    manageToken: booking.manage_token,
    rescheduleCount: newRescheduleCount,
  }).catch((err) => console.error('[Email] Failed to send reschedule email:', err));

  io.emit("booking:updated");
  res.json({ success: true, booking_date: date, reschedule_count: newRescheduleCount });
});

app.post("/api/admin/bookings/:id/reschedule", authenticateAdmin, (req, res) => {
  const { date } = req.body;
  if (!date || typeof date !== 'string' || Number.isNaN(new Date(date).getTime())) {
    return res.status(400).json({ error: "Valid new date required" });
  }

  const booking = db.prepare(`
    SELECT
      b.*,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name
    FROM bookings b
    LEFT JOIN services s ON b.service_id = s.id
    WHERE b.id = ?
  `).get(req.params.id) as any;
  if (!booking) return res.status(404).json({ error: "Booking not found" });
  if (booking.status === 'cancelled' || booking.status === 'completed' || booking.status === 'declined' || booking.status === 'no_show') {
    return res.status(400).json({ error: "Only active bookings can be rescheduled" });
  }
  if (booking.booking_type !== 'appointment') {
    return res.status(400).json({ error: "Requests must be confirmed before they can be rescheduled." });
  }

  if (new Date(date).getTime() <= Date.now()) {
    return res.status(400).json({ error: "New appointment time must be in the future" });
  }
  if (!isSlotAvailable(date, booking.duration, { excludeBookingId: booking.id, allowBufferAfterBusinessHours: true })) {
    return res.status(409).json({ error: "That time is no longer available." });
  }

  const oldDate = booking.booking_date;
  const newRescheduleCount = (booking.reschedule_count || 0) + 1;
  db.prepare(`
    UPDATE bookings
    SET booking_date = ?, reschedule_count = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(date, newRescheduleCount, booking.id);
  db.prepare("UPDATE notification_jobs SET status = 'cancelled' WHERE booking_id = ? AND status = 'pending'").run(booking.id);
  scheduleReminderJobs(booking.id, { ...booking, booking_date: date });
  recordBookingEvent({
    bookingId: booking.id,
    actorType: 'admin',
    eventType: 'booking_rescheduled',
    message: 'Admin rescheduled booking.',
    metadata: { oldDate, newDate: date, rescheduleCount: newRescheduleCount },
  });

  sendRescheduleEmail({
    customerName: booking.customer_name,
    customerEmail: booking.customer_email,
    customerPhone: booking.customer_phone,
    serviceName: booking.service_name,
    oldDate,
    newDate: date,
    manageToken: booking.manage_token,
    rescheduleCount: newRescheduleCount,
  }).catch((err) => console.error('[Email] Failed to send reschedule email:', err));

  io.emit("booking:updated");
  res.json({ success: true, booking_date: date, reschedule_count: newRescheduleCount });
});

app.get("/api/manage-booking/:token", (req, res) => {
  const token = sanitizeString(req.params.token || '', 80);
  if (!token) return res.status(400).json({ error: "Manage token required" });

  const booking = db.prepare(`
    SELECT
      b.id,
      b.customer_name,
      b.customer_email,
      b.customer_phone,
      b.booking_date,
      b.duration,
      b.status,
      b.booking_type,
      b.payment_status,
      b.deposit_amount_cents,
      b.deposit_base_cents,
      b.balance_due_cents,
      b.manage_token,
      b.hair_length,
      b.hair_color,
      b.reschedule_count,
      b.intake_responses,
      b.prep_instructions_snapshot,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name,
      COALESCE(b.service_price_snapshot, s.price, 0) as service_price
    FROM bookings b
    LEFT JOIN services s ON s.id = b.service_id
    WHERE b.manage_token = ?
  `).get(token) as any;

  if (!booking) return res.status(404).json({ error: "Booking not found" });
  res.json({
    ...booking,
    deposit_policy: `${DEPOSIT_POLICY_LABEL} (${DEPOSIT_DISPLAY} charged today) is non-refundable under all circumstances.`,
  });
});

app.post("/api/manage-booking/:token/cancel", (req, res) => {
  const token = sanitizeString(req.params.token || '', 80);
  if (!token) return res.status(400).json({ error: "Manage token required" });

  const booking = db.prepare("SELECT * FROM bookings WHERE manage_token = ?").get(token) as any;
  if (!booking) return res.status(404).json({ error: "Booking not found" });

  try {
    cancelBookingRecord(booking, 'manage_link', req.body?.reason || 'Customer cancellation from manage link');
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message || "Could not cancel booking" });
  }
});

// ──────────────────────────────────────────────────
// Public API Routes
// ──────────────────────────────────────────────────
app.get("/api/services", (req, res) => {
  const services = db.prepare(`
    SELECT
      s.*,
      COALESCE(stats.booked_count, 0) as booked_count,
      COALESCE(stats.booked_count, 0) as past_booking_count
    FROM services s
    LEFT JOIN (
      SELECT service_id, COUNT(*) as booked_count
      FROM bookings
      WHERE service_id IS NOT NULL
      AND COALESCE(booking_type, 'appointment') = 'appointment'
      AND status NOT IN ('cancelled', 'declined', 'no_show')
      GROUP BY service_id
    ) stats ON stats.service_id = s.id
    WHERE s.active = 1
    ORDER BY booked_count DESC, name COLLATE NOCASE ASC, id ASC
  `).all() as any[];
  const variants = db.prepare("SELECT * FROM service_variants WHERE active = 1 ORDER BY sort_order, id").all() as any[];
  const options = db.prepare("SELECT * FROM service_options WHERE active = 1 ORDER BY sort_order, id").all() as any[];
  const questions = db.prepare("SELECT * FROM service_intake_questions WHERE active = 1 ORDER BY sort_order, id").all() as any[];

  const servicesWithRules = services.map((service) => ({
    ...service,
    requires_quote: Boolean(service.requires_quote),
    hair_included: Boolean(service.hair_included),
    variants: variants.filter((variant) => variant.service_id === service.id),
    options: options.filter((option) => !option.service_id || option.service_id === service.id),
    intake_questions: questions.filter((question) => (
      (!question.service_id && !question.category) ||
      question.service_id === service.id ||
      question.category === service.category
    )),
  }));

  res.json(servicesWithRules);
});

app.get("/api/gallery", (req, res) => {
  const items = db.prepare("SELECT * FROM gallery ORDER BY created_at DESC").all();
  res.json(items);
});

app.post("/api/analytics/event", rateLimit(60 * 1000, 60), (req, res) => {
  const eventName = sanitizeString(req.body?.eventName || req.body?.event_name || '', 120);
  if (!eventName) return res.status(400).json({ error: "Event name required" });

  db.prepare(`
    INSERT INTO analytics_events (event_name, customer_email, session_id, metadata)
    VALUES (?, ?, ?, ?)
  `).run(
    eventName,
    req.body?.customerEmail ? sanitizeString(String(req.body.customerEmail), 254).toLowerCase() : null,
    req.body?.sessionId ? sanitizeString(String(req.body.sessionId), 120) : null,
    asJsonText(req.body?.metadata || {}),
  );
  res.json({ success: true });
});

app.post("/api/waitlist", rateLimit(60 * 1000, 10), (req, res) => {
  const serviceId = req.body?.serviceId ? Number(req.body.serviceId) : null;
  const customerName = sanitizeString(req.body?.customerName || '', 120);
  const customerEmail = sanitizeString(req.body?.customerEmail || '', 254).toLowerCase();
  const customerPhone = sanitizeString(req.body?.customerPhone || '', 25);

  if (!customerName || customerName.length < 2) return res.status(400).json({ error: "Valid name required" });
  if (!customerEmail || !isValidEmail(customerEmail)) return res.status(400).json({ error: "Valid email required" });
  if (customerPhone && !isValidPhoneNumber(customerPhone)) return res.status(400).json({ error: "Valid phone number required" });

  const result = db.prepare(`
    INSERT INTO waitlist_entries (service_id, customer_name, customer_email, customer_phone, preferred_date, preferred_time_window, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    serviceId,
    customerName,
    customerEmail,
    customerPhone || null,
    sanitizeString(req.body?.preferredDate || '', 80) || null,
    sanitizeString(req.body?.preferredTimeWindow || '', 80) || null,
    sanitizeString(req.body?.notes || '', 1000) || null,
  );

  recordBookingEvent({
    actorType: 'customer',
    eventType: 'waitlist_joined',
    message: `${customerName} joined the waitlist.`,
    metadata: { waitlistId: result.lastInsertRowid, serviceId },
  });

  res.json({ success: true, id: result.lastInsertRowid });
});

// Public config endpoint — exposes non-secret config to the frontend
app.get("/api/config", (req, res) => {
  res.json({
    googleClientId: process.env.VITE_GOOGLE_CLIENT_ID || "",
    stripePublishableKey: process.env.VITE_STRIPE_PUBLISHABLE_KEY || process.env.STRIPE_PUBLISHABLE_KEY || "",
    depositAmountCents: DEPOSIT_AMOUNT_CENTS,
    depositBaseAmountCents: DEPOSIT_BASE_AMOUNT_CENTS,
    depositDisplay: DEPOSIT_DISPLAY,
    depositPolicyLabel: DEPOSIT_POLICY_LABEL,
    e2eTestMode: E2E_TEST_MODE,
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
  const bookings = db.prepare(`
    SELECT booking_date, duration
    FROM bookings
    WHERE status NOT IN ('cancelled', 'completed', 'declined', 'no_show')
    AND COALESCE(booking_type, 'appointment') = 'appointment'
  `).all() as any[];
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
  const { name, description, price, duration, category, hair_included, prep_instructions, waist_price, butt_price, image_url } = req.body;
  if (!name || typeof name !== 'string' || name.trim().length === 0) return res.status(400).json({ error: "Service name is required" });
  const serviceValidationError = isValidServicePayload(price, duration);
  if (serviceValidationError) return res.status(400).json({ error: serviceValidationError });
  const normalizedPrice = Math.round(price);
  const normalizedDuration = Math.round(duration);
  const safeName = sanitizeString(name, 200);
  const safeCategory = sanitizeString(category || 'Other', 100);
  const requiresQuote = normalizedPrice === 0 || safeName.toLowerCase().includes('custom') || safeCategory.toLowerCase() === 'custom' ? 1 : 0;

  const result = db.prepare(`
    INSERT INTO services (name, description, price, duration, category, requires_quote, hair_included, prep_instructions, image_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    safeName,
    sanitizeString(description || '', 1000),
    normalizedPrice,
    normalizedDuration,
    safeCategory,
    requiresQuote,
    hair_included === false ? 0 : 1,
    sanitizeString(prep_instructions || '', 1000) || null,
    sanitizeString(image_url || '', 1000) || null,
  );

  const serviceId = Number(result.lastInsertRowid);
  const hasExplicitLengthPrices = typeof waist_price === 'number' && typeof butt_price === 'number' && waist_price >= normalizedPrice && butt_price >= waist_price;
  if (hasExplicitLengthPrices && normalizedPrice > 0) {
    const insertVariant = db.prepare(`
      INSERT INTO service_variants (service_id, name, label, price, duration, variant_type, sort_order, active)
      VALUES (?, ?, ?, ?, ?, 'hair_length', ?, 1)
    `);
    insertVariant.run(serviceId, "Mid Back", "Mid Back", normalizedPrice, normalizedDuration, 0);
    insertVariant.run(serviceId, "Waist Length", "Waist Length", Math.round(waist_price), normalizedDuration + 60, 1);
    insertVariant.run(serviceId, "Butt Length", "Butt Length", Math.round(butt_price), normalizedDuration + 120, 2);
  }

  io.emit("services:updated");
  res.json({ id: result.lastInsertRowid });
});

app.put("/api/admin/services/:id", authenticateAdmin, (req, res) => {
  const { name, description, price, duration, category, hair_included, prep_instructions, waist_price, butt_price, image_url } = req.body;
  if (!name || typeof name !== 'string') return res.status(400).json({ error: "Service name is required" });
  const serviceValidationError = isValidServicePayload(price, duration);
  if (serviceValidationError) return res.status(400).json({ error: serviceValidationError });
  const normalizedPrice = Math.round(price);
  const normalizedDuration = Math.round(duration);
  const safeName = sanitizeString(name, 200);
  const safeCategory = sanitizeString(category || 'Other', 100);
  const requiresQuote = normalizedPrice === 0 || safeName.toLowerCase().includes('custom') || safeCategory.toLowerCase() === 'custom' ? 1 : 0;

  const existing = db.prepare("SELECT id, price, duration, image_url FROM services WHERE id = ?").get(req.params.id) as any;
  if (!existing) return res.status(404).json({ error: "Service not found" });

  let safeDescription = sanitizeString(description || '', 1000);
  const safeImageUrl = typeof image_url === 'string'
    ? (sanitizeString(image_url, 1000) || null)
    : (existing.image_url || null);

  // Keep hair length variants and description pricing text synchronized if this service has them (or if admin just enabled them)
  try {
    const hairVariants = db.prepare(
      "SELECT id, name, price, duration FROM service_variants WHERE service_id = ? AND variant_type = 'hair_length' ORDER BY sort_order, id"
    ).all(req.params.id) as any[];

    const hasExplicitLengthPrices =
      typeof waist_price === 'number' &&
      typeof butt_price === 'number' &&
      Number.isFinite(waist_price) &&
      Number.isFinite(butt_price) &&
      waist_price >= normalizedPrice &&
      butt_price >= waist_price;

    if (hairVariants.length > 0) {
      const midVariant = hairVariants.find((v: any) => v.name === "Mid Back");
      const oldMidPrice = midVariant ? Number(midVariant.price) : Number(existing.price || normalizedPrice);
      const oldMidDuration = midVariant ? Number(midVariant.duration) : Number(existing.duration || normalizedDuration);
      const priceDelta = normalizedPrice - oldMidPrice;
      const durationDelta = normalizedDuration - oldMidDuration;

      let nextWaistPrice = normalizedPrice + 3000;
      let nextButtPrice = normalizedPrice + 6000;

      for (const v of hairVariants) {
        const nextDuration = v.name === "Mid Back"
          ? normalizedDuration
          : Math.max(normalizedDuration, Number(v.duration) + durationDelta);

        let nextPrice = normalizedPrice;
        if (v.name === "Waist Length") {
          nextPrice = typeof waist_price === 'number' && Number.isFinite(waist_price) && waist_price >= normalizedPrice
            ? Math.round(waist_price)
            : Math.max(normalizedPrice, Number(v.price) + priceDelta);
          nextWaistPrice = nextPrice;
        } else if (v.name === "Butt Length") {
          nextPrice = typeof butt_price === 'number' && Number.isFinite(butt_price) && butt_price >= nextWaistPrice
            ? Math.round(butt_price)
            : Math.max(nextWaistPrice, Number(v.price) + priceDelta);
          nextButtPrice = nextPrice;
        }

        db.prepare("UPDATE service_variants SET price = ?, duration = ? WHERE id = ?").run(nextPrice, nextDuration, v.id);
      }

      safeDescription = syncDescriptionHairLengthPrices(safeDescription, {
        'Mid Back': normalizedPrice,
        'Waist Length': nextWaistPrice,
        'Butt Length': nextButtPrice,
      });
    } else if (hasExplicitLengthPrices && normalizedPrice > 0) {
      const nextWaistPrice = Math.round(waist_price);
      const nextButtPrice = Math.round(butt_price);
      const insertVariant = db.prepare(`
        INSERT INTO service_variants (service_id, name, label, price, duration, variant_type, sort_order, active)
        VALUES (?, ?, ?, ?, ?, 'hair_length', ?, 1)
      `);
      insertVariant.run(Number(req.params.id), "Mid Back", "Mid Back", normalizedPrice, normalizedDuration, 0);
      insertVariant.run(Number(req.params.id), "Waist Length", "Waist Length", nextWaistPrice, normalizedDuration + 60, 1);
      insertVariant.run(Number(req.params.id), "Butt Length", "Butt Length", nextButtPrice, normalizedDuration + 120, 2);

      safeDescription = syncDescriptionHairLengthPrices(safeDescription, {
        'Mid Back': normalizedPrice,
        'Waist Length': nextWaistPrice,
        'Butt Length': nextButtPrice,
      });
    }
    safeDescription = syncDescriptionApproxDuration(safeDescription, normalizedDuration);
  } catch (err) {
    console.error("[ADMIN SERVICE SYNC ERROR]", err);
  }

  db.prepare(`
    UPDATE services
    SET name = ?,
        description = ?,
        price = ?,
        duration = ?,
        category = ?,
        requires_quote = ?,
        hair_included = ?,
        prep_instructions = ?,
        image_url = ?
    WHERE id = ?
  `).run(
    safeName,
    safeDescription,
    normalizedPrice,
    normalizedDuration,
    safeCategory,
    requiresQuote,
    hair_included === false ? 0 : 1,
    sanitizeString(prep_instructions || '', 1000) || null,
    safeImageUrl,
    req.params.id,
  );

  io.emit("services:updated");
  res.json({ success: true });
});

app.delete("/api/admin/services/:id", authenticateAdmin, (req, res) => {
  // ADDED: Check for existing bookings before deleting a service
  const futureBookings = db.prepare(
    "SELECT COUNT(*) as count FROM bookings WHERE service_id = ? AND status NOT IN ('cancelled', 'completed', 'declined', 'no_show') AND COALESCE(booking_type, 'appointment') = 'appointment' AND CAST(strftime('%s', booking_date) AS INTEGER) > strftime('%s', 'now')"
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
  const allowedKeys = ['business_hours', 'buffer_minutes', 'cancellation_window_hours', 'reschedule_window_hours', 'min_lead_time_hours', 'google_review_url'];
  if (!allowedKeys.includes(key)) return res.status(400).json({ error: "Invalid setting key" });

  let normalizedValue: any = value;

  if (key === 'google_review_url') {
    if (typeof value !== 'string' || !value.trim().startsWith('http')) {
      return res.status(400).json({ error: "Google review URL must be a valid web link starting with http:// or https://" });
    }
    normalizedValue = sanitizeString(value.trim(), 500);
  }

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

  if (['cancellation_window_hours', 'reschedule_window_hours', 'min_lead_time_hours'].includes(key)) {
    const parsedHours = Number(value);
    if (!Number.isInteger(parsedHours) || parsedHours < 0 || parsedHours > 720) {
      return res.status(400).json({ error: "Policy window must be a whole number between 0 and 720 hours." });
    }
    normalizedValue = String(parsedHours);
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
  autoCompletePastBookings();
  const bookings = db.prepare(`
    SELECT
      b.*,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name,
      COALESCE(b.service_price_snapshot, s.price, 0) as service_price,
      CASE WHEN b.manage_token IS NOT NULL THEN '/manage?token=' || b.manage_token ELSE NULL END as manage_url,
      (SELECT status FROM notification_jobs WHERE booking_id = b.id AND notification_type = 'review_request' ORDER BY id DESC LIMIT 1) as review_request_status
    FROM bookings b
    LEFT JOIN services s ON b.service_id = s.id
    ORDER BY b.booking_date DESC
  `).all();
  res.json(bookings);
});

app.put("/api/admin/bookings/:id", authenticateAdmin, async (req, res) => {
  const { status } = req.body;
  const validStatuses = ['requested', 'pending', 'confirmed', 'cancelled', 'completed', 'no_show', 'declined'];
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
  const nextBookingType = (booking.booking_type === 'request' && status === 'confirmed') ? 'appointment' : booking.booking_type;
  if (
    status !== 'cancelled' &&
    nextBookingType === 'appointment' &&
    (oldStatus === 'cancelled' || booking.booking_type === 'request') &&
    !isSlotAvailable(booking.booking_date, booking.duration, { excludeBookingId: booking.id })
  ) {
    return res.status(409).json({ error: "This appointment can no longer be reactivated because the slot is unavailable." });
  }

  if (status === 'cancelled' && oldStatus !== 'cancelled') {
    try {
      cancelBookingRecord(booking, 'admin', req.body?.reason || 'Admin cancellation');
    } catch (err: any) {
      return res.status(400).json({ error: err.message || "Could not cancel booking" });
    }
  } else {
    db.prepare(`
      UPDATE bookings
      SET status = ?,
          booking_type = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(status, nextBookingType, req.params.id);
    recordBookingEvent({
      bookingId: booking.id,
      actorType: 'admin',
      eventType: 'status_changed',
      message: `Status changed from ${oldStatus} to ${status}.`,
      metadata: { oldStatus, newStatus: status, oldBookingType: booking.booking_type, newBookingType: nextBookingType },
    });
    if (status === 'no_show' && oldStatus !== 'no_show') {
      blockCustomerForNoShow(booking);
    } else if (oldStatus === 'no_show' && status !== 'no_show') {
      deactivateNoShowBlockForBooking(booking.id);
    }
    if (nextBookingType === 'appointment' && status === 'confirmed' && booking.booking_type === 'request') {
      scheduleReminderJobs(booking.id, booking);
    }
    if (status === 'completed' && oldStatus !== 'completed') {
      scheduleReviewRequestJob(booking.id, booking);
    }
    io.emit("booking:updated");
  }

  res.json({ success: true });
});

app.post("/api/admin/bookings/:id/send-review-request", authenticateAdmin, async (req, res) => {
  const booking = db.prepare(`
    SELECT
      b.*,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name
    FROM bookings b
    LEFT JOIN services s ON b.service_id = s.id
    WHERE b.id = ?
  `).get(req.params.id) as any;

  if (!booking) return res.status(404).json({ error: "Booking not found" });
  if (['cancelled', 'no_show', 'declined'].includes(booking.status)) {
    return res.status(400).json({ error: "Cannot send review request to cancelled or no-show bookings." });
  }

  const reviewUrl = getGoogleReviewUrl();
  const html = getReviewRequestHtml(booking, reviewUrl);
  const subject = 'How was your experience with Black Diamond Braids? ✨';

  try {
    await sendEmail({ to: booking.customer_email, subject, html });

    db.prepare(`
      INSERT INTO notification_jobs (booking_id, notification_type, recipient_email, subject, html, scheduled_for, status, sent_at, attempts)
      VALUES (?, 'review_request', ?, ?, ?, CURRENT_TIMESTAMP, 'sent', CURRENT_TIMESTAMP, 1)
    `).run(booking.id, booking.customer_email.toLowerCase(), subject, html);

    recordBookingEvent({
      bookingId: booking.id,
      actorType: 'admin',
      eventType: 'review_request_sent',
      message: 'Admin manually sent Google review request email to customer.',
    });

    res.json({ success: true, message: `Review request sent to ${booking.customer_email}` });
  } catch (err: any) {
    console.error("[Email] Failed to send manual review request:", err);
    res.status(500).json({ error: err?.message || "Failed to send review email." });
  }
});

app.get("/api/admin/payments", authenticateAdmin, (_req, res) => {
  const payments = db.prepare(`
    SELECT
      pt.*,
      b.customer_name,
      b.customer_email,
      b.booking_date,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name
    FROM payment_transactions pt
    LEFT JOIN bookings b ON b.id = pt.booking_id
    LEFT JOIN services s ON s.id = b.service_id
    ORDER BY pt.created_at DESC
    LIMIT 200
  `).all();
  res.json(payments);
});

app.get("/api/admin/analytics/summary", authenticateAdmin, (_req, res) => {
  autoCompletePastBookings();
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const eventRows = db.prepare(`
    SELECT event_name, COUNT(*) as count
    FROM analytics_events
    WHERE created_at >= ?
    GROUP BY event_name
    ORDER BY count DESC
  `).all(since);
  const bookingRows = db.prepare(`
    SELECT status, booking_type, COUNT(*) as count
    FROM bookings
    WHERE created_at >= ?
    GROUP BY status, booking_type
  `).all(since);
  const paymentRows = db.prepare(`
    SELECT status, type, SUM(amount_cents) as amount_cents, COUNT(*) as count
    FROM payment_transactions
    WHERE created_at >= ?
    GROUP BY status, type
  `).all(since);

  res.json({ events: eventRows, bookings: bookingRows, payments: paymentRows });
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
  checkoutSessionId,
  stripeCustomerId,
  status,
  bookingType = 'appointment',
  paymentStatus = 'none',
  depositAmountCents = 0,
  depositBaseCents = 0,
  balanceDueCents = 0,
  hairLength,
  hairColor,
  hasBoho,
  intakeResponses,
  prepInstructions,
  manageToken,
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
  checkoutSessionId?: string | null;
  stripeCustomerId?: string | null;
  status: 'requested' | 'pending' | 'confirmed' | 'cancelled' | 'completed' | 'declined' | 'no_show';
  bookingType?: 'appointment' | 'request' | 'payment_exception';
  paymentStatus?: 'none' | 'deposit_paid' | 'exception' | 'balance_paid';
  depositAmountCents?: number;
  depositBaseCents?: number;
  balanceDueCents?: number;
  hairLength?: string | null;
  hairColor?: string | null;
  hasBoho?: boolean | number | null;
  intakeResponses?: unknown;
  prepInstructions?: string | null;
  manageToken?: string | null;
}) {
  const token = manageToken || createManageToken();
  const result = db.prepare(`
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
      stripe_checkout_session_id,
      stripe_customer_id,
      status,
      booking_type,
      payment_status,
      deposit_amount_cents,
      deposit_base_cents,
      balance_due_cents,
      hair_length,
      hair_color,
      has_boho,
      intake_responses,
      prep_instructions_snapshot,
      manage_token
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    checkoutSessionId || null,
    stripeCustomerId || null,
    status,
    bookingType,
    paymentStatus,
    depositAmountCents,
    depositBaseCents,
    balanceDueCents,
    hairLength || null,
    hairColor || null,
    hasBoho ? 1 : 0,
    asJsonText(intakeResponses),
    prepInstructions || service?.prep_instructions || null,
    token,
  );

  return { id: Number(result.lastInsertRowid), manageToken: token };
}

function hydrateService(service: any) {
  if (!service) return service;
  const variants = db.prepare("SELECT * FROM service_variants WHERE service_id = ? AND active = 1 ORDER BY sort_order, id").all(service.id);
  const options = db.prepare("SELECT * FROM service_options WHERE (service_id = ? OR service_id IS NULL) AND active = 1 ORDER BY sort_order, id").all(service.id);
  const intakeQuestions = db.prepare(`
    SELECT * FROM service_intake_questions
    WHERE active = 1
    AND (
      service_id = ?
      OR (service_id IS NULL AND category IS NULL)
      OR category = ?
    )
    ORDER BY sort_order, id
  `).all(service.id, service.category);

  return {
    ...service,
    requires_quote: Boolean(service.requires_quote),
    hair_included: Boolean(service.hair_included),
    variants,
    options,
    intake_questions: intakeQuestions,
  };
}

function getServiceById(serviceId: number) {
  const service = db.prepare("SELECT * FROM services WHERE id = ? AND active = 1").get(serviceId) as any;
  return hydrateService(service);
}

function normalizeIntakeResponses(raw: unknown, service: any) {
  const responses = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const questions = Array.isArray(service?.intake_questions) ? service.intake_questions : [];
  const normalized: Record<string, string | boolean> = {};

  for (const question of questions) {
    const key = String(question.question_key || '');
    if (!key) continue;
    const value = responses[key];

    if (question.input_type === 'checkbox') {
      normalized[key] = value === true || value === 'true' || value === 'on';
    } else {
      normalized[key] = sanitizeString(String(value || ''), 1000);
    }

    if (question.required && (normalized[key] === '' || normalized[key] === false)) {
      throw new Error(`Please complete: ${question.label}`);
    }
  }

  return normalized;
}

function insertPaymentTransaction({
  bookingId,
  bookingAttemptId,
  checkoutSessionId,
  paymentIntentId,
  stripeCustomerId,
  type,
  status,
  amountCents,
  metadata,
}: {
  bookingId?: number | string | null;
  bookingAttemptId?: string | null;
  checkoutSessionId?: string | null;
  paymentIntentId?: string | null;
  stripeCustomerId?: string | null;
  type: string;
  status: string;
  amountCents: number;
  metadata?: unknown;
}) {
  db.prepare(`
    INSERT INTO payment_transactions (
      booking_id,
      booking_attempt_id,
      stripe_checkout_session_id,
      payment_intent_id,
      stripe_customer_id,
      type,
      status,
      amount_cents,
      non_refundable_cents,
      metadata
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    bookingId || null,
    bookingAttemptId || null,
    checkoutSessionId || null,
    paymentIntentId || null,
    stripeCustomerId || null,
    type,
    status,
    amountCents,
    amountCents,
    asJsonText(metadata),
  );
}

app.post("/api/create-checkout-session", rateLimit(60 * 1000, 10), async (req, res) => {
  const {
    serviceId,
    customerName,
    customerEmail,
    customerPhone,
    date,
    hairLength,
    hairColor,
    hasBoho: rawHasBoho,
    intakeResponses,
    depositPolicyAccepted,
    customStyleConfirmed,
    customStyleNotes,
  } = req.body;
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
  if (getActiveCustomerBlock(requestedEmail, safeCustomerPhone)) {
    return res.status(403).json({
      error: "Online booking is unavailable for this customer. Please contact the studio directly.",
    });
  }
  if (!date) return res.status(400).json({ error: "Date is required" });

  // ADDED: Validate date is in the future
  const bookingDate = new Date(date);
  if (isNaN(bookingDate.getTime())) return res.status(400).json({ error: "Invalid date format" });
  if (bookingDate < new Date()) return res.status(400).json({ error: "Cannot book in the past" });

  const service = getServiceById(parsedServiceId);
  if (!service) {
    return res.status(404).json({ error: "Service not found" });
  }

  let normalizedIntakeResponses: Record<string, string | boolean>;
  try {
    normalizedIntakeResponses = normalizeIntakeResponses(intakeResponses, service);
  } catch (err: any) {
    return res.status(400).json({ error: err.message || "Please complete the required appointment questions." });
  }

  const authUser = getOptionalAuthenticatedUser(req, res);
  if (authUser && requestedEmail !== String(authUser.email || '').toLowerCase()) {
    return res.status(400).json({ error: "Logged-in bookings must use your account email address." });
  }

  const normalizedHairLength = normalizeHairLengthSelection(service, hairLength);
  if (serviceSupportsHairLength(service) && !normalizedHairLength) {
    return res.status(400).json({ error: "Please select your hair length before booking." });
  }

  const hasBoho = Boolean(rawHasBoho) && serviceSupportsBohoOption(service);
  const effectiveDuration = getEffectiveDurationMinutes(service, normalizedHairLength);
  const effectiveServicePrice = getEffectivePriceCents(service, normalizedHairLength, hasBoho);
  const balanceDueCents = calculateBalanceDueCents(effectiveServicePrice);
  const bookingUserId = authUser ? Number(authUser.id) : null;
  const bookingEmail = authUser ? String(authUser.email).toLowerCase() : requestedEmail;

  if (!isServicePriceCompatibleWithDeposit(service.price)) {
    return res.status(400).json({ error: "This service price is misconfigured for the required deposit. Please contact the studio." });
  }

  const minLeadTimeMs = getNumericSetting('min_lead_time_hours', 12) * 60 * 60 * 1000;
  if (bookingDate.getTime() - Date.now() < minLeadTimeMs) {
    return res.status(400).json({ error: `Online bookings require at least ${getNumericSetting('min_lead_time_hours', 12)} hours notice. Please text the studio for last-minute availability.` });
  }

  // Double check availability on backend using the effective service duration.
  if (!isSlotAvailable(date, effectiveDuration)) {
    return res.status(400).json({ error: "This slot is no longer available. Please choose another time." });
  }

  const depositAmount = DEPOSIT_AMOUNT_CENTS;
  const bookingIsConsultationRequest = service.price === 0;
  const serviceIsCustom = isCustomStyleService(service);

  if (!bookingIsConsultationRequest && depositPolicyAccepted !== true) {
    return res.status(400).json({ error: "Please agree to the non-refundable deposit policy before booking." });
  }

  if (serviceIsCustom && customStyleConfirmed !== true) {
    return res.status(400).json({
      error: "Custom styles require prior confirmation with the studio. Please message or call us at (555) 010-0000 with reference photos and confirm before booking.",
    });
  }

  const safeCustomStyleNotes = sanitizeString(customStyleNotes || '', 500) || null;
  if (serviceIsCustom && safeCustomStyleNotes) {
    normalizedIntakeResponses = {
      ...normalizedIntakeResponses,
      custom_style_notes: safeCustomStyleNotes,
    };
  }

  if (bookingIsConsultationRequest) {
    try {
      const checkAndInsert = db.transaction(() => {
        const inserted = insertBookingRecord({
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
          bookingType: 'request',
          paymentStatus: 'none',
          balanceDueCents: effectiveServicePrice,
          hairLength: normalizedHairLength,
          hairColor: safeHairColor,
          hasBoho,
          intakeResponses: normalizedIntakeResponses,
          prepInstructions: service.prep_instructions,
        });
        recordBookingEvent({
          bookingId: inserted.id,
          actorType: 'customer',
          eventType: 'booking_request_created',
          message: safeCustomStyleNotes
            ? `Consultation request created. Style notes: ${safeCustomStyleNotes}`
            : 'Consultation request created with customer pre-confirmation acknowledgment.',
        });
        return inserted;
      });

      const inserted = checkAndInsert();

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
        hasBoho,
        manageToken: inserted.manageToken,
        customStyleNotes: safeCustomStyleNotes,
      }).catch((err) => console.error('[Email] Confirmation send error:', err));

      io.emit("booking:updated");
      return res.json({ success: true, url: `${APP_URL}/?booking=requested`, manageUrl: `${APP_URL}/manage?token=${inserted.manageToken}` });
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
        const inserted = insertBookingRecord({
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
          checkoutSessionId: `e2e-session-${crypto.randomUUID()}`,
          status: 'confirmed',
          bookingType: 'appointment',
          paymentStatus: 'deposit_paid',
          depositAmountCents: depositAmount,
          depositBaseCents: DEPOSIT_BASE_AMOUNT_CENTS,
          balanceDueCents,
          hairLength: normalizedHairLength,
          hairColor: safeHairColor,
          hasBoho,
          intakeResponses: normalizedIntakeResponses,
          prepInstructions: service.prep_instructions,
        });
        insertPaymentTransaction({
          bookingId: inserted.id,
          paymentIntentId,
          type: 'deposit',
          status: 'paid_non_refundable',
          amountCents: depositAmount,
          metadata: { e2e: true, depositPolicyAccepted: true },
        });
        recordBookingEvent({
          bookingId: inserted.id,
          actorType: 'customer',
          eventType: 'deposit_policy_acknowledged',
          message: 'Customer agreed that the booking deposit is non-refundable before payment.',
          metadata: {
            depositPolicyAccepted: true,
            depositPolicy: 'non_refundable_under_all_circumstances',
            depositChargeAmount: depositAmount,
          },
        });
        recordBookingEvent({
          bookingId: inserted.id,
          actorType: 'system',
          eventType: 'deposit_paid',
          message: 'Static non-refundable deposit recorded in E2E mode.',
        });
        scheduleReminderJobs(inserted.id, {
          ...service,
          customer_name: safeCustomerName,
          customer_email: bookingEmail,
          booking_date: date,
          service_name: service.name,
          balance_due_cents: balanceDueCents,
        });
        return inserted;
      });

      const inserted = checkAndInsert();

      sendConfirmationEmail({
        customerName: safeCustomerName,
        customerEmail: bookingEmail,
        customerPhone: safeCustomerPhone,
        serviceName: service.name,
        date,
        isTBD: false,
        hairLength: normalizedHairLength || undefined,
        hairColor: safeHairColor || undefined,
        hasBoho,
        balanceDueCents,
        servicePriceCents: effectiveServicePrice,
        manageToken: inserted.manageToken,
      }).catch((err) => console.error('[Email] Confirmation send error:', err));

      io.emit("booking:updated");

      return res.json({
        success: true,
        url: `${APP_URL}/?booking=confirmed`,
        manageUrl: `${APP_URL}/manage?token=${inserted.manageToken}`,
        booking: {
          id: inserted.id,
          serviceName: service.name,
          date,
          customerName: safeCustomerName,
          balanceDueCents,
          servicePriceCents: effectiveServicePrice,
          hasBoho,
          manageToken: inserted.manageToken,
        },
      });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (!stripe) {
    return res.status(500).json({ error: "Stripe not configured. Please set STRIPE_SECRET_KEY." });
  }

  let attemptId: string | null = null;
  try {
    attemptId = crypto.randomUUID();
    const holdExpiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    const stripeCustomerId = null;

    const createAttemptAndHold = db.transaction(() => {
      if (!isSlotAvailable(date, effectiveDuration)) {
        throw new Error("Slot already taken");
      }

      db.prepare(`
        INSERT INTO booking_attempts (
          id,
          service_id,
          user_id,
          customer_name,
          customer_email,
          customer_phone,
          booking_date,
          duration,
          service_price_cents,
          amount_cents,
          status,
          stripe_customer_id,
          hair_length,
          hair_color,
          has_boho,
          intake_responses,
          hold_expires_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'holding', ?, ?, ?, ?, ?, ?)
      `).run(
        attemptId,
        parsedServiceId,
        bookingUserId,
        safeCustomerName,
        bookingEmail,
        safeCustomerPhone,
        date,
        effectiveDuration,
        effectiveServicePrice,
        depositAmount,
        stripeCustomerId,
        normalizedHairLength,
        safeHairColor,
        hasBoho ? 1 : 0,
        asJsonText(normalizedIntakeResponses),
        holdExpiresAt,
      );

      db.prepare("INSERT INTO slot_holds (booking_date, duration, session_id, expires_at) VALUES (?, ?, ?, ?)")
        .run(date, effectiveDuration, attemptId, holdExpiresAt);

      recordBookingEvent({
        bookingAttemptId: attemptId,
        actorType: 'customer',
        eventType: 'deposit_policy_acknowledged',
        message: 'Customer agreed that the booking deposit is non-refundable before payment.',
        metadata: {
          depositPolicyAccepted: true,
          depositPolicy: 'non_refundable_under_all_circumstances',
          depositChargeAmount: depositAmount,
        },
      });
    });

    createAttemptAndHold();

    const session = await stripe.checkout.sessions.create({
      payment_method_types: ["card"],
      line_items: [
        {
          price_data: {
            currency: "usd",
            product_data: {
              name: `Non-refundable deposit for ${service.name}`,
              description: `${DEPOSIT_POLICY_LABEL} for ${new Date(date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`,
            },
            unit_amount: depositAmount,
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      ui_mode: "embedded",
      redirect_on_completion: "never",
      customer_email: bookingEmail,
      customer_creation: "if_required",
      // ADDED: Expire checkout sessions after 30 minutes
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      metadata: {
        bookingAttemptId: attemptId,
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
        hasBoho: hasBoho ? "true" : "false",
        balanceDueAmount: String(balanceDueCents),
        depositBaseAmount: String(DEPOSIT_BASE_AMOUNT_CENTS),
        depositChargeAmount: String(depositAmount),
        depositPolicy: "non_refundable_under_all_circumstances",
        depositPolicyAccepted: "true",
      },
    }, {
      idempotencyKey: `booking-attempt-${attemptId}`,
    });

    db.prepare(`
      UPDATE booking_attempts
      SET checkout_session_id = ?,
          status = 'checkout_created',
          updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(session.id, attemptId);

    db.prepare("UPDATE slot_holds SET session_id = ? WHERE session_id = ?").run(session.id, attemptId);

    res.json({ id: session.id, clientSecret: session.client_secret });
  } catch (err: any) {
    console.error("Stripe checkout error:", err);
    if (attemptId) {
      db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(attemptId);
      db.prepare("UPDATE booking_attempts SET status = 'failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(attemptId);
    }
    if (err?.message === "Slot already taken") {
      return res.status(400).json({ error: "This slot is no longer available. Please choose another time." });
    }
    res.status(500).json({ error: "Payment service error. Please try again." });
  }
});

function finalizePaidCheckoutSession(session: Stripe.Checkout.Session) {
  if (session.payment_status !== 'paid') {
    return { success: false, message: "Payment not completed" };
  }

  const metadata = session.metadata || {};
  const {
    bookingAttemptId,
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
  } = metadata;

  const paymentIntentId = typeof session.payment_intent === 'string'
    ? session.payment_intent
    : session.payment_intent?.id || null;
  const stripeCustomerId = typeof session.customer === 'string'
    ? session.customer
    : session.customer?.id || null;

  if (!paymentIntentId) {
    return { success: false, message: "Payment metadata is incomplete. Please contact the studio." };
  }

  const existing = db.prepare(`
    SELECT
      b.*,
      COALESCE(b.service_name_snapshot, s.name, 'Service removed') as service_name
    FROM bookings b
    LEFT JOIN services s ON s.id = b.service_id
    WHERE b.payment_intent_id = ?
  `).get(paymentIntentId) as any;

  if (existing) {
    return {
      success: true,
      booking: {
        id: existing.id,
        serviceName: existing.service_name,
        date: existing.booking_date,
        customerName: existing.customer_name,
        balanceDueCents: existing.balance_due_cents,
        servicePriceCents: existing.service_price_snapshot,
        hasBoho: Boolean(existing.has_boho),
        manageToken: existing.manage_token,
      },
    };
  }

  const attempt = bookingAttemptId
    ? db.prepare("SELECT * FROM booking_attempts WHERE id = ?").get(bookingAttemptId) as any
    : db.prepare("SELECT * FROM booking_attempts WHERE checkout_session_id = ?").get(session.id) as any;
  const parsedServiceId = Number(serviceId || attempt?.service_id);

  if (!Number.isInteger(parsedServiceId) || !(date || attempt?.booking_date)) {
    insertPaymentTransaction({
      bookingAttemptId: bookingAttemptId || attempt?.id || null,
      checkoutSessionId: session.id,
      paymentIntentId,
      stripeCustomerId,
      type: 'deposit',
      status: 'metadata_exception_non_refundable',
      amountCents: Number(metadata.depositChargeAmount || session.amount_total || DEPOSIT_AMOUNT_CENTS),
      metadata: { metadata },
    });
    return { success: false, message: "Payment received, but booking metadata is incomplete. The studio has been alerted to resolve your appointment. Deposits remain non-refundable." };
  }

  const service = getServiceById(parsedServiceId) || { name: serviceName || 'Hair Service', price: Number(servicePrice || 0), prep_instructions: null };
  const bookingDate = String(date || attempt?.booking_date);
  const hasBoho = metadata.hasBoho === "true" || attempt?.has_boho === 1 || Boolean(attempt?.has_boho);
  const normalizedHairLength = normalizeHairLengthSelection(service, hairLength || attempt?.hair_length || null);
  const serviceDuration = duration ? Number(duration) : Number(attempt?.duration || getEffectiveDurationMinutes(service, normalizedHairLength));
  const servicePriceCents = servicePrice ? Number(servicePrice) : Number(attempt?.service_price_cents || getEffectivePriceCents(service, normalizedHairLength, hasBoho));
  const balanceDueCents = calculateBalanceDueCents(servicePriceCents);
  const paymentAmount = Number(metadata.depositChargeAmount || session.amount_total || attempt?.amount_cents || DEPOSIT_AMOUNT_CENTS);
  const userIdVal = userId && userId !== "" && userId !== "null" ? Number(userId) : (attempt?.user_id || null);
  const email = sanitizeString(customerEmail || attempt?.customer_email || '', 254).toLowerCase();
  const name = sanitizeString(customerName || attempt?.customer_name || '', 120);
  const phone = sanitizeString(customerPhone || attempt?.customer_phone || '', 25) || null;
  const intake = attempt?.intake_responses ? JSON.parse(attempt.intake_responses) : {};

  try {
    const inserted = db.transaction(() => {
      const slotAvailable = isSlotAvailable(bookingDate, serviceDuration, { excludeSessionId: session.id });
      const bookingType = slotAvailable ? 'appointment' : 'payment_exception';
      const status = slotAvailable ? 'confirmed' : 'pending';

      const bookingRecord = insertBookingRecord({
        service,
        servicePriceCents,
        serviceId: parsedServiceId,
        userId: userIdVal,
        customerName: name,
        customerEmail: email,
        customerPhone: phone,
        date: bookingDate,
        duration: serviceDuration,
        paymentIntentId,
        checkoutSessionId: session.id,
        stripeCustomerId,
        status,
        bookingType,
        paymentStatus: slotAvailable ? 'deposit_paid' : 'exception',
        depositAmountCents: paymentAmount,
        depositBaseCents: DEPOSIT_BASE_AMOUNT_CENTS,
        balanceDueCents,
        hairLength: normalizedHairLength,
        hairColor: hairColor || attempt?.hair_color || null,
        hasBoho,
        intakeResponses: intake,
        prepInstructions: service.prep_instructions,
      });

      insertPaymentTransaction({
        bookingId: bookingRecord.id,
        bookingAttemptId: attempt?.id || bookingAttemptId || null,
        checkoutSessionId: session.id,
        paymentIntentId,
        stripeCustomerId,
        type: 'deposit',
        status: slotAvailable ? 'paid_non_refundable' : 'paid_non_refundable_needs_reschedule',
        amountCents: paymentAmount,
        metadata: {
          slotAvailable,
          policy: 'deposit_non_refundable_under_all_circumstances',
        },
      });

      recordBookingEvent({
        bookingId: bookingRecord.id,
        bookingAttemptId: attempt?.id || bookingAttemptId || null,
        actorType: 'stripe',
        eventType: slotAvailable ? 'deposit_paid' : 'deposit_paid_slot_exception',
        message: slotAvailable
          ? 'Static non-refundable deposit paid and booking confirmed.'
          : 'Static non-refundable deposit paid, but the requested slot needs manual rescheduling.',
      });

      db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session.id);
      if (attempt?.id) {
        db.prepare(`
          UPDATE booking_attempts
          SET status = ?,
              payment_intent_id = ?,
              stripe_customer_id = COALESCE(?, stripe_customer_id),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(slotAvailable ? 'booked' : 'payment_exception', paymentIntentId, stripeCustomerId, attempt.id);
      }

      if (slotAvailable) {
        scheduleReminderJobs(bookingRecord.id, {
          customer_name: name,
          customer_email: email,
          booking_date: bookingDate,
          service_name: service.name || serviceName || 'Hair Service',
          balance_due_cents: balanceDueCents,
        });
      }

      return { ...bookingRecord, slotAvailable };
    })();

    sendConfirmationEmail({
      customerName: name,
      customerEmail: email,
      customerPhone: phone || undefined,
      serviceName: service?.name || serviceName || 'Hair Service',
      date: bookingDate,
      isTBD: false,
      hairLength: normalizedHairLength || undefined,
      hairColor: hairColor || attempt?.hair_color || undefined,
      hasBoho,
      balanceDueCents,
      servicePriceCents,
      manageToken: inserted.manageToken,
    }).catch((err) => console.error('[Email] Confirmation send error:', err));

    io.emit("booking:updated");
    return {
      success: inserted.slotAvailable,
      message: inserted.slotAvailable
        ? undefined
        : "Your deposit was received and remains non-refundable, but this appointment needs manual rescheduling. The studio has been alerted.",
      booking: {
        id: inserted.id,
        serviceName: service?.name || serviceName || 'Hair Service',
        date: bookingDate,
        customerName: name,
        balanceDueCents,
        servicePriceCents,
        hasBoho,
        manageToken: inserted.manageToken,
      },
    };
  } catch (err: any) {
    db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session.id);
    if (attempt?.id) {
      db.prepare("UPDATE booking_attempts SET status = 'finalization_failed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(attempt.id);
    }
    insertPaymentTransaction({
      bookingAttemptId: attempt?.id || bookingAttemptId || null,
      checkoutSessionId: session.id,
      paymentIntentId,
      stripeCustomerId,
      type: 'deposit',
      status: 'paid_non_refundable_finalization_failed',
      amountCents: paymentAmount,
      metadata: { error: err?.message || 'Unknown finalization error' },
    });
    console.error("[Payments] Paid checkout finalization failed:", err);
    return { success: false, message: "Your deposit was received and remains non-refundable, but the booking needs manual review. Please text the studio." };
  }
}

app.get("/api/booking-confirm", async (req, res) => {
  const { session_id } = req.query;
  if (!stripe || !session_id || typeof session_id !== 'string') return res.status(400).json({ error: "Invalid request" });

  try {
    const session = await stripe.checkout.sessions.retrieve(session_id);
    const result = finalizePaidCheckoutSession(session);
    res.status(result.success ? 200 : 400).json(result);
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
    const result = finalizePaidCheckoutSession(session);
    if (!result.success) {
      console.error(`[Webhook] Checkout session ${session.id} needs manual review: ${result.message || 'unknown issue'}`);
    }
  }

  // ADDED: Handle expired checkout sessions — clean up slot holds
  if (event.type === 'checkout.session.expired') {
    const session = event.data.object as Stripe.Checkout.Session;
    db.prepare("DELETE FROM slot_holds WHERE session_id = ?").run(session.id);
    db.prepare("UPDATE booking_attempts SET status = 'expired', updated_at = CURRENT_TIMESTAMP WHERE checkout_session_id = ?").run(session.id);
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

setInterval(() => {
  processNotificationJobs().catch((err) => console.error("[Notifications] Job processing failed:", err));
}, 60 * 1000);

setInterval(() => {
  try {
    autoCompletePastBookings();
  } catch (err) {
    console.error("[Bookings] Auto-complete sweep failed:", err);
  }
}, 60 * 60 * 1000);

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
  try {
    const completedCount = autoCompletePastBookings();
    if (completedCount > 0) {
      console.log(`[Bookings] Auto-completed ${completedCount} past appointment(s) on startup.`);
    }
  } catch (err) {
    console.error("[Bookings] Startup auto-complete sweep failed:", err);
  }
  console.log(`Server running on port ${PORT}`);
  console.log(`App URL: ${APP_URL}`);
  if (!process.env.STRIPE_SECRET_KEY) console.warn("WARNING: STRIPE_SECRET_KEY not set — payments disabled");
  if (!process.env.GEMINI_API_KEY) console.warn("WARNING: GEMINI_API_KEY not set — AI features disabled");
  if (!process.env.RESEND_API_KEY) console.warn("WARNING: RESEND_API_KEY not set — emails disabled");
  if (!process.env.STRIPE_WEBHOOK_SECRET) console.warn("WARNING: STRIPE_WEBHOOK_SECRET not set — webhook verification disabled");
});
