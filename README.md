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

`npm start` listens on `0.0.0.0` and `PORT`. When `PORT` is unset, it uses 3000. The process serves `/api` and the built pages. Opening `/ops`, `/quote/:id`, or `/track/:id` directly loads the app. `/crew` redirects to `/ops`.

Node 20 or newer is required.

## Architecture

Spiffy has two interfaces and one Express server.

Customers use `/`, `/quote/:id`, and `/track/:id`. Those pages call `POST /api/inquiries`, `GET /api/jobs/:id`, and `POST /api/jobs/:id/confirm`. A customer response has the price, the arrival window, and the crew names. It leaves out crew pay, the callback token, and the webhook secrets.

Employees use `/ops`. That page calls `GET /api/state`, `POST /api/jobs/:id/review`, `POST /api/jobs/:id/simulate-drop`, `POST /api/jobs/:id/progress`, and `POST /api/demo/reset`. An ops response adds crew pay, the route note, and the roster for one service date. A dispatched card shows the route note, the supplies, the 60 percent crew split, and **On my way** / **Done**.

`OPS_PASSCODE` is an environment variable. Leave it unset and the ops routes stay open. Local dev and the tests leave it unset. Set it and those five ops routes require a matching `X-Ops-Passcode` header. The comparison is timing-safe. A missing or wrong code returns 401. Health, inquiries, job reads, confirm, and the `/quote` and `/dispatch` callback routes stay open.

Each job stores its own `serviceDate`. December 6 keeps the seeded Sunday roster. Any other date starts with all ten cleaners on the bench. Marking a job done records the 60 percent crew split and returns that job's crew to the bench for that date.

## Try the screens

1. Inquiry, at `/`. Click **Demo: 90-guest frat house** or **Demo: 15-guest apartment**. Confirm the service address, then **Get instant quote**. The service date menu lists the next 14 days and starts on Sunday, Dec 6. Arrival runs from **9:00–9:30 AM** through **1:00–1:30 PM**.
2. Quote. The consistent Hill St demo is **$648**. If the note names more guests than the selected tier, the page says which tier was selected, what the note mentioned, and which tier was quoted. Turn on **Inside fridge** to add **$39** (**$687**). Turn it off to return to **$648**. **Continue** changes to **Confirm booking**. While Grok Bot is still reading the note, the page says **Grok Bot is checking your note…** and then **Checked by Grok Bot**.
3. Tracker, at `/track/:id`. It keeps four steps: Confirmed, Dispatched, On the way, and Done. Finished steps show a check. Before dispatch, a confirmed booking says **Waiting for Grok Bot crew assignment…**.
4. Operations, at `/ops`. Sunday, Dec 6 starts with one job at 814 Hill St. Maya leads John and Dre. Priya, Sam, and Marcus are on the bench. **Approve & dispatch** sends that job. The card then shows the route, the supplies, and the crew pay. **On my way** and **Done** move a dispatched job through the last two tracker steps. **Simulate drop** replaces John with Priya and keeps **10:00–10:30 AM**. **Customer tracker** opens the tracker, which then says **With Dre & Priya**. The date menu shows another day's roster. **Reset demo** puts Maya, John, and Dre back on Hill St and returns Priya, Sam, and Marcus to the bench.

A small apartment for 15 guests, with no add-ons, quotes **$169** and books immediately. A large home stays in review until someone clicks **Approve & dispatch**. With the webhooks unset, that review does not take cleaners off the bench.

## Checks

```bash
npm test
npm run build
npm run verify:e2e
```

`npm run verify:ui` checks the inquiry and quote. `npm run verify:ops` checks the tracker and the operations board.

## Webhooks

Leave the URL variables unset to price the job and assign the crew on this machine. The inquiry response always returns that local quote immediately.

- `INTAKE_WEBHOOK_URL` sends a new inquiry to Grok Bot. Spiffy includes a callback token on that request. A valid quote in the POST reply replaces the local quote until the customer confirms. `200` with a non-quote body, an empty `2xx`, or `202` means Spiffy waits for `POST /api/jobs/:id/quote`.
- `INTAKE_WEBHOOK_SECRET` is sent as `Authorization: Bearer` on the intake POST when set.
- `DISPATCH_WEBHOOK_URL` asks Grok Bot to assign the crew. The POST includes `available_cleaners`, the people on the bench at that moment, each with `id`, `name`, and `role`. A valid plan in the reply is assigned immediately. `200` with a non-plan body, an empty `2xx`, or `202` means Spiffy waits for `POST /api/jobs/:id/dispatch`.
- `DISPATCH_WEBHOOK_SECRET` is sent as `Authorization: Bearer` on the dispatch POST when set.
- `PUBLIC_BASE_URL` is the public origin Spiffy adds to the callback URL. Omit it to send only the callback path.
- `GROK_CALLBACK_WINDOW_MS` is how long Spiffy waits for a callback after an accepted POST. The default is `180000` (3 minutes). The POST itself still gives up after 8 seconds.

If the POST fails, or the callback misses that window, Spiffy keeps the local quote or assigns the bench for that job's date and records the fallback. A quote callback never changes the price after the customer confirms. It can still add a crew heads-up or a review flag before the job is locked. A second dispatch callback on a locked job returns 200 and changes nothing.

Do not commit tokens, `.env` files, or customer data. Customer pages and customer API responses do not include the callback token, the webhook secrets, or crew pay. A customer response adds `checkedByGrok` when Grok Bot priced the job or assigned the crew.

## Deploy

`render.yaml` defines one free Node web service. The build command is `npm ci --include=dev && npm run build`, so TypeScript and Vite are installed when `NODE_ENV` is `production`. The start command is `npm start`. Render checks `/api/health`.

`.github/workflows/keep-warm.yml` requests `https://spiffy-v1.onrender.com/api/health` every 10 minutes. You can also run that workflow by hand. The request keeps the free web service awake.
