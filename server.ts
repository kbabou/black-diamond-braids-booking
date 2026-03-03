import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import Stripe from "stripe";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { Resend } from 'resend';
import dns from "dns";
import jwt from "jsonwebtoken";
import cookieParser from "cookie-parser";
import { OAuth2Client } from "google-auth-library";
import crypto from "crypto";
import http from "http";
import { Server } from "socket.io";

// Force IPv4 resolution globally to prevent ENETUNREACH errors on IPv6-enabled networks like Render
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder("ipv4first");
}

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const db = new Database("salon.db");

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
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    booking_date TEXT NOT NULL,
    duration INTEGER NOT NULL DEFAULT 60,
    status TEXT DEFAULT 'pending',
    payment_intent_id TEXT,
    FOREIGN KEY (service_id) REFERENCES services (id),
    FOREIGN KEY (user_id) REFERENCES users (id)
  );
`);

// Migration: Add user_id and duration to bookings if they don't exist
try {
  db.exec("ALTER TABLE bookings ADD COLUMN user_id INTEGER REFERENCES users(id)");
} catch (e) {}
try {
  db.exec("ALTER TABLE bookings ADD COLUMN duration INTEGER NOT NULL DEFAULT 60");
} catch (e) {}

// Seed services only if empty
const serviceCount = db.prepare("SELECT COUNT(*) as count FROM services").get() as any;
if (serviceCount.count === 0) {
  const insert = db.prepare("INSERT INTO services (name, description, price, duration, category) VALUES (?, ?, ?, ?, ?)");
  insert.run("Medium Knotless Braids", "Classic medium knotless braids. Please note that price depends on length.", 18000, 300, "Knotless");
  insert.run("Bob Knotless with Human Hair", "Shoulder length bob knotless. $220 if you provide hair, $340 if we provide human hair.", 22000, 400, "Knotless");
  insert.run("Fulani Braids", "Beautiful Fulani style braids with intricate patterns. 5h 20m session.", 25000, 320, "Braids");
  insert.run("Stitch Cornrows", "Neat and professional stitch cornrows. 3h 20m session.", 17000, 200, "Cornrows");
  insert.run("Small/Medium Knotless Braids", "Small to medium sized knotless braids for a fuller look. 5h session.", 30000, 300, "Knotless");
  insert.run("Butterfly Locs", "Distressed butterfly locs. Shoulder length included ($300). Mid-back is $450.", 30000, 400, "Locs");
  insert.run("Passion Twist", "Mid-back passion twists. Hair not included (please purchase 9 packs of bohemian hair by freetress).", 20000, 400, "Twists");
  insert.run("Tribal Braids", "Classic tribal braids. Hair is not included. 6h 40m session.", 20000, 400, "Braids");
  insert.run("Senegalese Twist", "Classic Senegalese twists. 5h 50m session. All prices depend on length.", 28000, 350, "Twists");
  insert.run("Kids Styles Box Braids", "Box braids for kids ages 10-15 years. 3h 20m session.", 15000, 200, "Kids");
  insert.run("Other / Custom Style", "Don't see your style? Book this and we'll discuss your custom look! We will determine the price after consultation.", 0, 240, "Custom");
}

// Seed gallery only if empty
const galleryCount = db.prepare("SELECT COUNT(*) as count FROM gallery").get() as any;
if (galleryCount.count === 0) {
  const insertGallery = db.prepare("INSERT INTO gallery (title, image_url, category) VALUES (?, ?, ?)");
  insertGallery.run("Knotless Braids", "https://picsum.photos/seed/braids2/800/1200", "Knotless");
  insertGallery.run("Boho Braids", "https://picsum.photos/seed/braids3/800/1200", "Boho");
  insertGallery.run("Stitch Braids", "https://picsum.photos/seed/braids4/800/1200", "Cornrows");
  insertGallery.run("Traditional Sew-in", "https://picsum.photos/seed/braids5/800/1200", "Sew-in");
  insertGallery.run("Fulani Braids", "https://picsum.photos/seed/braids6/800/1200", "Braids");
  insertGallery.run("Passion Twists", "https://picsum.photos/seed/braids7/800/1200", "Twists");
  insertGallery.run("Butterfly Locs", "https://picsum.photos/seed/braids8/800/1200", "Locs");
  insertGallery.run("Box Braids", "https://picsum.photos/seed/braids9/800/1200", "Braids");
}

// Seed settings only if empty
const settingsCount = db.prepare("SELECT COUNT(*) as count FROM settings").get() as any;
if (settingsCount.count === 0) {
  const insertSetting = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?)");
  insertSetting.run("business_hours", JSON.stringify({
    1: { start: "09:00", end: "20:00", active: true }, // Mon
    2: { start: "09:00", end: "20:00", active: true }, // Tue
    3: { start: "09:00", end: "20:00", active: true }, // Wed
    4: { start: "09:00", end: "20:00", active: true }, // Thu
    5: { start: "09:00", end: "20:00", active: true }, // Fri
    6: { start: "09:00", end: "20:00", active: true }, // Sat
    0: { start: "09:00", end: "20:00", active: false } // Sun
  }));
}

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"]
  }
});
app.use(express.json());
app.use(cookieParser());

const PORT = Number(process.env.PORT) || 3000;
const APP_URL = process.env.APP_URL || `http://localhost:${PORT}`;
const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;
const JWT_SECRET = process.env.JWT_SECRET || "salon-secret-key";
const googleClient = process.env.VITE_GOOGLE_CLIENT_ID ? new OAuth2Client(process.env.VITE_GOOGLE_CLIENT_ID) : null;
const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null;
const ADMIN_EMAIL = "owner@example.com";

// Auth Middleware
const authenticate = (req: any, res: any, next: any) => {
  const token = req.cookies.auth_token;
  if (!token) return res.status(401).json({ error: "Unauthorized" });
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as any;
    req.user = decoded;
    next();
  } catch (err) {
    res.status(401).json({ error: "Invalid token" });
  }
};

const authenticateAdmin = (req: any, res: any, next: any) => {
  authenticate(req, res, () => {
    if (req.user.email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
      return res.status(403).json({ error: "Forbidden: Admin access required" });
    }
    next();
  });
};

async function sendConfirmationEmail(booking: {
  customerName: string;
  customerEmail: string;
  serviceName: string;
  date: string;
  isTBD: boolean;
}) {
  console.log(`[Email] Preparing confirmation email for ${booking.customerEmail}...`);
  if (!resend) {
    console.log("[Email] Error: RESEND_API_KEY environment variable is missing. Skipping email.");
    return;
  }

  try {
    const data = await resend.emails.send({
      from: 'onboarding@resend.dev',
      to: booking.customerEmail,
      subject: 'Booking Confirmation - Black Diamond Braids',
      html: `
        <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
          <h2 style="color: #ff0090; text-align: center;">Booking Confirmed!</h2>
          <p>Hi ${booking.customerName},</p>
          <p>Thank you for choosing <strong>Black Diamond Braids & Weaves</strong>. Your appointment has been successfully scheduled.</p>
          
          <div style="background: #f9f9f9; padding: 15px; border-radius: 8px; margin: 20px 0;">
            <p style="margin: 5px 0;"><strong>Service:</strong> ${booking.serviceName}</p>
            <p style="margin: 5px 0;"><strong>Date & Time:</strong> ${new Date(booking.date).toLocaleString('en-US', { 
              weekday: 'long', 
              year: 'numeric', 
              month: 'long', 
              day: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              hour12: true
            })}</p>
            <p style="margin: 5px 0;"><strong>Location:</strong> 123 Example St, Marietta, GA 30067 (Private Home-Based Studio)</p>
          </div>

          ${booking.isTBD ? `
            <p style="color: #666; font-style: italic;">Note: Since you booked a custom style, we will contact you shortly to discuss the specific details and determine the final price.</p>
          ` : `
            <p>Your deposit has been received. The remaining balance will be due at the time of your appointment.</p>
          `}

          <p>If you need to reschedule or have any questions, please contact us at <strong>(555) 010-0000</strong>.</p>
          
          <hr style="border: 0; border-top: 1px solid #eee; margin: 30px 0;" />
          <p style="font-size: 12px; color: #999; text-align: center;">
            Black Diamond Braids & Weaves<br />
            123 Example St, Marietta, GA 30067
          </p>
        </div>
      `
    });
    console.log(`[Email] Success! Confirmation email sent to ${booking.customerEmail}`);
  } catch (error) {
    console.error(`[Email] Failed to send to ${booking.customerEmail}:`, error);
  }
}

// Auth Routes
app.post("/api/auth/magic-link", async (req, res) => {
  const { email } = req.body;
  if (!email) return res.status(400).json({ error: "Email required" });
  if (!resend) return res.status(500).json({ error: "Email service not configured. Please set RESEND_API_KEY." });

  const token = crypto.randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString(); // 15 mins

  db.prepare("INSERT INTO magic_links (email, token, expires_at) VALUES (?, ?, ?)").run(email, token, expiresAt);

  const magicLink = `${APP_URL}/api/auth/verify-magic-link?token=${token}`;

  try {
    const data = await resend.emails.send({
      from: 'onboarding@resend.dev',
      to: email,
      subject: "Your Login Link - Black Diamond Braids",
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
    res.status(500).json({ error: err.message || "Failed to send email" });
  }
});

app.get("/api/auth/verify-magic-link", (req, res) => {
  const { token } = req.query;
  if (!token) return res.status(400).json({ error: "Token required" });

  const link = db.prepare("SELECT * FROM magic_links WHERE token = ? AND expires_at > CURRENT_TIMESTAMP").get(token) as any;
  if (!link) return res.status(400).json({ error: "Invalid or expired token" });

  db.prepare("DELETE FROM magic_links WHERE id = ?").run(link.id);

  let user = db.prepare("SELECT * FROM users WHERE email = ?").get(link.email) as any;
  if (!user) {
    const result = db.prepare("INSERT INTO users (email) VALUES (?)").run(link.email);
    user = { id: result.lastInsertRowid, email: link.email };
  }

  const authToken = jwt.sign({ id: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
  res.cookie("auth_token", authToken, { 
    httpOnly: true, 
    secure: process.env.NODE_ENV === "production", 
    sameSite: "none", 
    maxAge: 7 * 24 * 60 * 60 * 1000 
  });
  res.redirect("/");
});

app.post("/api/auth/google", async (req, res) => {
  const { credential } = req.body;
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
    res.cookie("auth_token", authToken, { 
      httpOnly: true, 
      secure: process.env.NODE_ENV === "production", 
      sameSite: "none", 
      maxAge: 7 * 24 * 60 * 60 * 1000 
    });
    
    const isAdmin = user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    res.json({ success: true, user: { id: user.id, email: user.email, name: user.name, isAdmin } });
  } catch (err) {
    console.error("Google auth error:", err);
    res.status(400).json({ error: "Invalid Google token" });
  }
});

app.get("/api/auth/me", authenticate, (req: any, res) => {
  const user = db.prepare("SELECT id, email, name FROM users WHERE id = ?").get(req.user.id) as any;
  if (user) {
    user.isAdmin = user.email && user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    console.log(`Auth check for ${user.email}: isAdmin=${user.isAdmin}`);
  }
  res.json(user);
});

app.post("/api/auth/logout", (req, res) => {
  res.clearCookie("auth_token");
  res.json({ success: true });
});

// User Booking Routes
app.get("/api/my-bookings", authenticate, (req: any, res) => {
  const bookings = db.prepare(`
    SELECT b.*, s.name as service_name, s.price as service_price 
    FROM bookings b 
    JOIN services s ON b.service_id = s.id 
    WHERE b.user_id = ? 
    ORDER BY b.booking_date DESC
  `).all(req.user.id);
  res.json(bookings);
});

app.post("/api/bookings/cancel", authenticate, (req: any, res) => {
  const { bookingId } = req.body;
  const booking = db.prepare("SELECT * FROM bookings WHERE id = ? AND user_id = ?").get(bookingId, req.user.id) as any;
  if (!booking) return res.status(404).json({ error: "Booking not found" });

  db.prepare("UPDATE bookings SET status = 'cancelled' WHERE id = ?").run(bookingId);
  res.json({ success: true });
});

// Helper for availability check
function isSlotAvailable(dateStr: string, durationMins: number) {
  const date = new Date(dateStr);
  const requestedStart = date.getTime();
  if (isNaN(requestedStart)) return true;
  const requestedEnd = requestedStart + durationMins * 60 * 1000;

  // Check business hours
  const settingsRow = db.prepare("SELECT value FROM settings WHERE key = 'business_hours'").get() as any;
  if (settingsRow) {
    try {
      const businessHours = JSON.parse(settingsRow.value);
      const dayOfWeek = date.getDay();
      const dayConfig = businessHours[dayOfWeek];
      
      if (!dayConfig || !dayConfig.active) return false;
      
      const [startH, startM] = dayConfig.start.split(':').map(Number);
      const [endH, endM] = dayConfig.end.split(':').map(Number);
      
      const dayStart = new Date(date);
      dayStart.setHours(startH, startM, 0, 0);
      const dayEnd = new Date(date);
      dayEnd.setHours(endH, endM, 0, 0);
      
      if (requestedStart < dayStart.getTime() || requestedEnd > dayEnd.getTime()) {
        return false;
      }
    } catch (e) {
      console.error("Error parsing business hours in isSlotAvailable", e);
    }
  }

  // Two intervals [s1, e1] and [s2, e2] overlap if s1 < e2 AND s2 < e1
  // We use unixepoch for comparison in SQLite
  // We filter out rows where strftime returns null (incompatible date formats)
  const overlaps = db.prepare(`
    SELECT * FROM bookings 
    WHERE status != 'cancelled' 
    AND strftime('%s', booking_date) IS NOT NULL
    AND CAST(strftime('%s', booking_date) AS INTEGER) < ?
    AND CAST(strftime('%s', booking_date, '+' || duration || ' minutes') AS INTEGER) > ?
  `).all(
    Math.floor(requestedEnd / 1000), 
    Math.floor(requestedStart / 1000)
  );

  return overlaps.length === 0;
}

// API Routes
app.get("/api/services", (req, res) => {
  const services = db.prepare("SELECT * FROM services").all();
  res.json(services);
});

app.get("/api/gallery", (req, res) => {
  const items = db.prepare("SELECT * FROM gallery ORDER BY created_at DESC").all();
  res.json(items);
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

// Admin Routes
app.post("/api/admin/services", authenticateAdmin, (req, res) => {
  const { name, description, price, duration, category } = req.body;
  const result = db.prepare("INSERT INTO services (name, description, price, duration, category) VALUES (?, ?, ?, ?, ?)")
    .run(name, description, price, duration, category);
  io.emit("services:updated");
  res.json({ id: result.lastInsertRowid });
});

app.put("/api/admin/services/:id", authenticateAdmin, (req, res) => {
  const { name, description, price, duration, category } = req.body;
  db.prepare("UPDATE services SET name = ?, description = ?, price = ?, duration = ?, category = ? WHERE id = ?")
    .run(name, description, price, duration, category, req.params.id);
  io.emit("services:updated");
  res.json({ success: true });
});

app.delete("/api/admin/services/:id", authenticateAdmin, (req, res) => {
  db.prepare("DELETE FROM services WHERE id = ?").run(req.params.id);
  io.emit("services:updated");
  res.json({ success: true });
});

app.post("/api/admin/gallery", authenticateAdmin, (req, res) => {
  const { title, image_url, category } = req.body;
  const result = db.prepare("INSERT INTO gallery (title, image_url, category) VALUES (?, ?, ?)")
    .run(title, image_url, category);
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
  const stringValue = typeof value === 'string' ? value : JSON.stringify(value);
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)")
    .run(key, stringValue);
  io.emit("settings:updated", { key });
  res.json({ success: true });
});

app.get("/api/admin/bookings", authenticateAdmin, (req, res) => {
  const bookings = db.prepare(`
    SELECT b.*, s.name as service_name 
    FROM bookings b 
    LEFT JOIN services s ON b.service_id = s.id 
    ORDER BY b.booking_date DESC
  `).all();
  res.json(bookings);
});

app.put("/api/admin/bookings/:id", authenticateAdmin, (req, res) => {
  const { status } = req.body;
  db.prepare("UPDATE bookings SET status = ? WHERE id = ?").run(status, req.params.id);
  io.emit("booking:updated");
  res.json({ success: true });
});


app.get("/api/booked-slots", (req, res) => {
  const bookings = db.prepare("SELECT booking_date, duration FROM bookings WHERE status != 'cancelled'").all() as any[];
  res.json(bookings);
});

app.post("/api/create-checkout-session", async (req, res) => {
  if (!stripe) {
    return res.status(500).json({ error: "Stripe not configured" });
  }

  const { serviceId, customerName, customerEmail, date, userId } = req.body;

  const service = db.prepare("SELECT * FROM services WHERE id = ?").get(serviceId) as any;
  if (!service) {
    return res.status(404).json({ error: "Service not found" });
  }

  // Double check availability on backend
  if (!isSlotAvailable(date, service.duration)) {
    return res.status(400).json({ error: "This slot is no longer available. Please choose another time." });
  }

  // Deposit is 20% of the price
  const depositAmount = Math.round(service.price * 0.2);

  if (depositAmount === 0) {
    // No deposit needed for TBD services
    try {
      const checkAndInsert = db.transaction(() => {
        if (!isSlotAvailable(date, service.duration)) {
          throw new Error("Slot already taken");
        }
        db.prepare("INSERT INTO bookings (service_id, user_id, customer_name, customer_email, booking_date, duration, status) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(serviceId, userId || null, customerName, customerEmail, date, service.duration, 'confirmed');
      });
      
      checkAndInsert();

      // Send confirmation email
      sendConfirmationEmail({
        customerName,
        customerEmail,
        serviceName: service.name,
        date,
        isTBD: true
      });

      return res.json({ success: true, url: `${APP_URL}/?direct=true` });
    } catch (err: any) {
      return res.status(400).json({ error: err.message });
    }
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
              description: `Booking for ${date}`,
            },
            unit_amount: depositAmount,
          },
          quantity: 1,
        },
      ],
      mode: "payment",
      success_url: `${APP_URL}/?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${APP_URL}/`,
      customer_email: customerEmail,
      metadata: {
        serviceId: String(serviceId),
        customerName: String(customerName),
        customerEmail: String(customerEmail),
        date: String(date),
        userId: String(userId || "")
      },
    });

    res.json({ id: session.id, url: session.url });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/booking-confirm", async (req, res) => {
  const { session_id } = req.query;
  if (!stripe || !session_id) return res.status(400).send("Invalid request");

  try {
    const session = await stripe.checkout.sessions.retrieve(session_id as string);
    if (session.payment_status === "paid") {
      const { serviceId, customerName, customerEmail, date, userId } = session.metadata!;
      const userIdVal = userId && userId !== "" && userId !== "null" ? Number(userId) : null;
      
      // Final double booking check before confirming
      const service = db.prepare("SELECT * FROM services WHERE id = ?").get(serviceId) as any;
      
      // Check if already booked to prevent duplicates from page refreshes
      const existing = db.prepare("SELECT * FROM bookings WHERE payment_intent_id = ?").get(session.payment_intent);
      
      if (!existing) {
        try {
          const checkAndInsert = db.transaction(() => {
            if (!isSlotAvailable(date, service.duration)) {
              throw new Error("Slot already taken");
            }
            db.prepare("INSERT INTO bookings (service_id, user_id, customer_name, customer_email, booking_date, duration, payment_intent_id, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
              .run(serviceId, userIdVal, customerName, customerEmail, date, service.duration, session.payment_intent as string, 'confirmed');
          });
          
          checkAndInsert();

          // Send confirmation email
          sendConfirmationEmail({
            customerName,
            customerEmail,
            serviceName: service.name,
            date,
            isTBD: false
          });
        } catch (err: any) {
          if (err.message === "Slot already taken") {
            return res.status(400).json({ success: false, message: "This slot was just booked by someone else. Please contact us for a refund or reschedule." });
          }
          throw err;
        }
      }
      
      io.emit("booking:updated");
      res.json({ success: true, booking: { serviceId, date, customerName } });
    } else {
      res.status(400).json({ success: false, message: "Payment not completed" });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Vite middleware for development
if (process.env.NODE_ENV !== "production") {
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: "spa",
  });
  app.use(vite.middlewares);
} else {
  app.use(express.static("dist"));
  app.get("*", (req, res) => {
    res.sendFile(path.resolve(__dirname, "dist", "index.html"));
  });
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
