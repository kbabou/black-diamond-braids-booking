import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import Stripe from "stripe";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import nodemailer from "nodemailer";
import dns from "dns";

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
  CREATE TABLE IF NOT EXISTS services (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT,
    price INTEGER NOT NULL,
    duration INTEGER NOT NULL,
    category TEXT
  );

  CREATE TABLE IF NOT EXISTS bookings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_id INTEGER,
    customer_name TEXT NOT NULL,
    customer_email TEXT NOT NULL,
    booking_date TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    payment_intent_id TEXT,
    FOREIGN KEY (service_id) REFERENCES services (id)
  );
`);

// Seed services
db.exec("DELETE FROM services");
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

const app = express();
app.use(express.json());

const stripe = process.env.STRIPE_SECRET_KEY ? new Stripe(process.env.STRIPE_SECRET_KEY) : null;

// Email Transporter
const transporter = nodemailer.createTransport({
  host: process.env.EMAIL_HOST,
  port: Number(process.env.EMAIL_PORT) || 587,
  secure: process.env.EMAIL_SECURE === 'true',
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_PASS,
  },
  // Force IPv4 to avoid ENETUNREACH errors on IPv6-enabled networks like Render
  family: 4,
} as any);

async function sendConfirmationEmail(booking: {
  customerName: string;
  customerEmail: string;
  serviceName: string;
  date: string;
  isTBD: boolean;
}) {
  console.log(`[Email] Preparing confirmation email for ${booking.customerEmail}...`);
  if (!process.env.EMAIL_USER) {
    console.log("[Email] Error: EMAIL_USER environment variable is missing. Skipping email.");
    return;
  }

  const mailOptions = {
    from: `"Black Diamond Braids" <${process.env.EMAIL_FROM || process.env.EMAIL_USER}>`,
    to: booking.customerEmail,
    subject: "Booking Confirmation - Black Diamond Braids",
    html: `
      <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 10px;">
        <h2 style="color: #ff0090; text-align: center;">Booking Confirmed!</h2>
        <p>Hi ${booking.customerName},</p>
        <p>Thank you for choosing <strong>Black Diamond Braids & Weaves</strong>. Your appointment has been successfully scheduled.</p>
        
        <div style="background: #f9f9f9; padding: 15px; border-radius: 8px; margin: 20px 0;">
          <p style="margin: 5px 0;"><strong>Service:</strong> ${booking.serviceName}</p>
          <p style="margin: 5px 0;"><strong>Date & Time:</strong> ${booking.date}</p>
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
    `,
  };

  try {
    console.log(`[Email] Attempting to send via ${process.env.EMAIL_HOST}:${process.env.EMAIL_PORT} (Secure: ${process.env.EMAIL_SECURE})...`);
    await transporter.sendMail(mailOptions);
    console.log(`[Email] Success! Confirmation email sent to ${booking.customerEmail}`);
  } catch (error) {
    console.error(`[Email] Failed to send to ${booking.customerEmail}:`, error);
  }
}

// API Routes
app.get("/api/services", (req, res) => {
  const services = db.prepare("SELECT * FROM services").all();
  res.json(services);
});

app.get("/api/test-email", async (req, res) => {
  console.log("[Test Email] Endpoint hit!");
  const testEmail = req.query.email as string || process.env.EMAIL_USER;
  if (!testEmail) {
    return res.status(400).json({ error: "No email provided and EMAIL_USER not set" });
  }

  console.log(`Attempting to send test email to ${testEmail}...`);
  try {
    await transporter.sendMail({
      from: `"Black Diamond Braids Test" <${process.env.EMAIL_FROM || process.env.EMAIL_USER}>`,
      to: testEmail,
      subject: "Test Email - Black Diamond Braids",
      text: "This is a test email to verify your configuration is working!",
      html: "<b>This is a test email to verify your configuration is working!</b>",
    });
    console.log("Test email sent successfully!");
    res.json({ success: true, message: `Test email sent to ${testEmail}` });
  } catch (error: any) {
    console.error("Test email failed:", error);
    res.status(500).json({ 
      success: false, 
      error: error.message,
      details: "Check your Render logs for the full error stack."
    });
  }
});

app.post("/api/create-checkout-session", async (req, res) => {
  if (!stripe) {
    return res.status(500).json({ error: "Stripe not configured" });
  }

  const { serviceId, customerName, customerEmail, date } = req.body;

  // Check for double booking
  const existingBooking = db.prepare("SELECT * FROM bookings WHERE booking_date = ? AND status = 'confirmed'").get(date);
  if (existingBooking) {
    return res.status(400).json({ error: "This time slot is already booked. Please choose another time." });
  }

  const service = db.prepare("SELECT * FROM services WHERE id = ?").get(serviceId) as any;

  if (!service) {
    return res.status(404).json({ error: "Service not found" });
  }

  // Deposit is 20% of the price
  const depositAmount = Math.round(service.price * 0.2);

  if (depositAmount === 0) {
    // No deposit needed for TBD services
    db.prepare("INSERT INTO bookings (service_id, customer_name, customer_email, booking_date, status) VALUES (?, ?, ?, ?, ?)")
      .run(serviceId, customerName, customerEmail, date, 'confirmed');
    
    // Send confirmation email
    sendConfirmationEmail({
      customerName,
      customerEmail,
      serviceName: service.name,
      date,
      isTBD: true
    });

    return res.json({ success: true, url: `${process.env.APP_URL}/?direct=true` });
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
      success_url: `${process.env.APP_URL}/?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.APP_URL}/`,
      customer_email: customerEmail,
      metadata: {
        serviceId,
        customerName,
        customerEmail,
        date,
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
      const { serviceId, customerName, customerEmail, date } = session.metadata!;
      
      // Final double booking check before confirming
      const alreadyBooked = db.prepare("SELECT * FROM bookings WHERE booking_date = ? AND status = 'confirmed'").get(date);
      if (alreadyBooked) {
        return res.status(400).json({ success: false, message: "This slot was just booked by someone else. Please contact us for a refund or reschedule." });
      }

      // Check if already booked to prevent duplicates from page refreshes
      const existing = db.prepare("SELECT * FROM bookings WHERE payment_intent_id = ?").get(session.payment_intent);
      if (!existing) {
        db.prepare("INSERT INTO bookings (service_id, customer_name, customer_email, booking_date, payment_intent_id, status) VALUES (?, ?, ?, ?, ?, ?)")
          .run(serviceId, customerName, customerEmail, date, session.payment_intent as string, 'confirmed');
        
        // Send confirmation email
        const service = db.prepare("SELECT * FROM services WHERE id = ?").get(serviceId) as any;
        sendConfirmationEmail({
          customerName,
          customerEmail,
          serviceName: service.name,
          date,
          isTBD: false
        });
      }
      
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

const PORT = process.env.PORT || 3000;
app.listen(Number(PORT), "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
});
