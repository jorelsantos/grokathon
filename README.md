# Spiffy

Spiffy is an Ann Arbor party-cleanup company. One employed crew of ten cleaners handles indoor cleanup the morning after a party. Customers get a flat price from a fixed rate card. The crew is paid 60 percent of that price, split evenly, with no pay floor.

## Run

```bash
npm install
npm test
npm run build
npm start
```

`npm start` listens on `0.0.0.0` and `PORT` (3000 if unset). It serves `/api/*` and the built client. `npm run dev` runs the API and the Vite dev server together. Vite proxies `/api` to port 3000.

## Pricing

The base visit includes bagging trash and taking it to the curb bins. Each add-on adds $49 or $39 and 30 minutes. It does not add a cleaner.

| Home | Hours | Cleaners | Under 25 | 25-60 | 60+ |
| --- | --- | --- | --- | --- | --- |
| Apartment, under 1,000 sq ft | 2.5 | 1 | $169 | $219 | $279 |
| House, 3-5 bedrooms | 3.5 | 2 | $299 | $349 | $429 |
| Large / Frat, 6+ bedrooms | 4 | 2, or 3 at 60+ | $379 | $479 | $599 |

Add-ons: Dishes & kitchen reset $49, Inside fridge $39.

A guest count in the note raises the tier when it is higher than the tier the customer clicked. It never lowers the tier. The quote then says which tier was used.

Broken glass and heavy trash are a heads-up for the crew. Vomit or other bodily fluids, biohazard, sewage, flooding, mold, and an unsafe entry pause dispatch for an operator. A large home, a total over $400, a pause, or a live intake that does not answer within 8 seconds also waits for review.

Cancellation: Free cancellation up to 24 hours before arrival, 50% fee inside 24 hours, non-refundable once dispatched.

## HTTP API

| Method | Path | What it does |
| --- | --- | --- |
| GET | `/api/health` | Process is up. |
| GET | `/api/state` | Roster, jobs, and pay for Sunday operations. |
| POST | `/api/inquiries` | Price a note, a home size, a guest tier, add-ons, photo names, an address, and a window. |
| GET | `/api/jobs/:id` | Customer view of one job. |
| POST | `/api/jobs/:id/quote` | Apply an intake result. Requires header `X-Callback-Token`. |
| POST | `/api/jobs/:id/confirm` | Customer confirms. Assigns a free crew. |
| POST | `/api/jobs/:id/dispatch` | Lock dispatch. Requires `X-Callback-Token`. |
| POST | `/api/jobs/:id/review` | Body `{ "decision": "approve" }` or `{ "decision": "hold" }`. |
| POST | `/api/jobs/:id/simulate-drop` | Body `{ "cleanerId": "john" }`. The first cleaner on the bench fills in. The arrival window stays put. |
| POST | `/api/demo/reset` | Restore the Sunday demo. |

Customer responses and `/api/state` omit each job's callback token. The token is created per job and is sent only on the outbound intake or dispatch webhook.

Set `INTAKE_WEBHOOK_URL` to price from a live intake. The request body uses `guest_count`, `guest_phrase`, `hazards`, and `suggested_add_ons`. If that call fails or exceeds 8 seconds, Spiffy prices the note locally and holds the job for review. Set `DISPATCH_WEBHOOK_URL` to assign the crew from a live dispatcher. The response uses `cleaner_ids`, `lead_id`, `arrival_window`, `supplies`, and `route_note`. If it is unset or fails, Spiffy assigns the Sunday bench in roster order. Set `PUBLIC_BASE_URL` when the webhook should receive an absolute callback URL.

`POST /api/inquiries` accepts header `Idempotency-Key`. The same key returns the same job.

## Sunday demo

The in-memory store loads `data/sunday-demo.json` on boot and on `POST /api/demo/reset`. Sunday, Dec 6 has one active job at 814 Hill St: Large / Frat, 60+ guests, dishes and kitchen reset, $648, arrival 10:00 to 10:30 AM, 4.5 hours. Maya leads John and Dre. Priya, Sam, and Marcus are on the bench. Devon, Elena, Tessa, and Noah are off. The note mentioned about 90 guests after a 25-60 click, so the job is waiting for review.

Maya's crew-lead number is (734) 555-0194. The dispatch text line is (734) 555-0100.
