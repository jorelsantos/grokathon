# Spiffy

Spiffy books indoor party cleanup in Ann Arbor. One employed crew of ten cleaners works Sunday morning. Customers get a flat price from a fixed rate card. The crew is paid 60 percent of that price, split evenly.

## Run it locally

Install dependencies, then start the dev servers:

```bash
npm install
npm run dev
```

Open http://localhost:5173. The dev server proxies `/api` to the API on port 3000.

To run the production build:

```bash
npm install --include=dev
npm run build
npm start
```

`npm start` listens on `0.0.0.0` and `PORT`. When `PORT` is unset, it uses 3000. The process serves `/api` and the built pages. Opening `/ops`, `/quote/:id`, or `/track/:id` directly loads the app.

Node 20 or newer is required.

## Try the four screens

1. Inquiry, at `/`. Click **Try sample** to fill the Hill St party, then **Get instant quote**.
2. Quote. The note says about 90 guests, so the price is **$648**. Turn on **Inside fridge** to add **$39** (**$687**). Turn it off to return to **$648**. **Continue** changes to **Confirm booking**.
3. Tracker, at `/track/:id`. It shows the arrival window and, once a crew is assigned, who is coming.
4. Operations, at `/ops`. Sunday starts with one job at 814 Hill St. Maya leads John and Dre. Priya, Sam, and Marcus are on the bench. **Approve & dispatch** sends that job. **Simulate drop** replaces John with Priya and keeps **10:00–10:30 AM**. **Customer tracker** opens the tracker, which then says **With Dre & Priya**. **Reset demo** puts Maya, John, and Dre back on Hill St and returns Priya, Sam, and Marcus to the bench.

A small apartment for 15 guests, with no add-ons, quotes **$169** and books immediately. A large home stays in review until someone clicks **Approve & dispatch**. With the webhooks unset, that review does not take cleaners off the bench.

## Checks

```bash
npm test
npm run build
npm run verify:e2e
```

`npm run verify:ui` checks the inquiry and quote. `npm run verify:ops` checks the tracker and the operations board.

## Webhooks

Leave these unset to price the job and assign the crew on this machine.

- `INTAKE_WEBHOOK_URL` sends a new inquiry to a live routine. Spiffy includes a callback token on that request. If the call fails, or takes longer than 8 seconds, Spiffy prices the note locally and holds the job for review.
- `DISPATCH_WEBHOOK_URL` asks a live routine to assign the crew. If it is unset, or the call fails, Spiffy assigns the Sunday bench in roster order.
- `PUBLIC_BASE_URL` is the public origin Spiffy adds to the callback URL. Omit it to send only the callback path.

Do not commit tokens, `.env` files, or customer data. Customer pages and customer API responses do not include the callback token or crew pay.

## Deploy

`render.yaml` defines one free Node web service. The build command is `npm ci --include=dev && npm run build`, so TypeScript and Vite are installed when `NODE_ENV` is `production`. The start command is `npm start`. Render checks `/api/health`.
