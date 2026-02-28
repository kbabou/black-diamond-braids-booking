import express from "express";
import { createServer as createViteServer } from "vite";
import Database from "better-sqlite3";
import Stripe from "stripe";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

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

// API Routes
app.get("/api/services", (req, res) => {
  const services = db.prepare("SELECT * FROM services").all();
  res.json(services);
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
    return res.json({ success: true, url: `${process.env.APP_URL}/booking-success?direct=true` });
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
      success_url: `${process.env.APP_URL}/booking-success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${process.env.APP_URL}/booking-cancel`,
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
