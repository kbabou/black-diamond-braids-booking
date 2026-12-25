# Black Diamond Braids & Weaves: booking site

[![CI](https://github.com/kbabou/black-diamond-braids-booking/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/kbabou/black-diamond-braids-booking/actions/workflows/ci.yml)

A full-stack booking site I built for a home-based hair braiding studio in the Atlanta area. Clients pick a style, length and hair color, see live availability, pay a deposit and get confirmation emails. The owner runs everything from an admin panel.

The live site runs at blackdiamondbraids.com. The commit history is the original one from the private repo. Only contact details, the address and account emails were replaced with placeholders, and keys were never committed.

## Features

- Booking flow with style, length and braiding-hair color options, buffer times and per-booking time extensions
- Live availability and slot blocking, with real-time updates over Socket.io
- Stripe deposits (fees included) and webhook-confirmed bookings
- Google Sign-In accounts plus guest booking, with rescheduling and cancellation rules
- Admin panel for bookings, services, prices, calendar blocks and studio policies
- Transactional emails (confirmations, cancellations, review requests) through Resend or Gmail
- AI style advice through Google Gemini, called from the server so the key never reaches the browser
- Security hardening: Helmet, JWT auth in http-only cookies, server-side booking rules

## Stack

React 19, TypeScript, Vite, Tailwind CSS 4, Motion · Node, Express, SQLite (better-sqlite3), Socket.io · Stripe, Resend, Google Auth, Gemini · Playwright end-to-end tests · Docker on Fly.io

## Run locally

Prerequisites: Node.js 20+

1. `npm install`
2. Copy `.env.example` to `.env` and fill in your own keys
3. `npm run dev`, then open http://localhost:3000

## Tests

- `npm run lint` type-checks the project
- `npm run test:e2e` runs the Playwright booking, admin and security suites
- `npx tsx --test tests/bookingRules.test.ts` runs the booking rule unit tests

GitHub Actions runs all of these on every push.
