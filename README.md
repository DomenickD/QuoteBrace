# QuoteBrace

Private contractor estimates with React, Express and Postgres. Run from the repository root on Node 22.13+ or Node 24.

## Local setup

1. Run `npm ci`. Copy .env.example to .env if needed. Set DATABASE_URL to a reachable Postgres instance (tables are created automatically on first start). Generate SESSION_SECRET using the command in the example. Set SEED_USERNAME and a unique SEED_PASSWORD. The user is created on first start. Changing the seed later does not reset the password.
2. Set GEMINI_API_KEY in the server environment for planning, chat and price lookup. Use GEMINI_MODEL=gemini-3.1-flash-lite or another model supporting structured responses and Google Search. Restart after changes. Manual estimates work without a key.
3. Run `npm run dev:server` and `npm run dev:client` in separate terminals. Visit http://localhost:5173. Run `npm test` and `npm run build` before deploying.

## Workflow

Create a quote, enter the customer and scope, and select workers. Adding the same worker name updates the roster and current job. Existing saved quotes retain their rates. All selected workers are budgeted for the full schedule. Dimensions can be added later.

Use **Suggest buffer & materials** to review a proposed allowance and supplies. Apply suggestions to the draft and check quantities. Chat uses the last 12 messages and estimate details including aggregate labor, costs and margin. Contact fields and worker names are excluded. Keep private details out of free text.

Compare prices individually or in bulk. Each material can trigger up to three separate [Google Search grounded Gemini requests](https://ai.google.dev/gemini-api/docs/google-search) using material details and the optional store area. Requests may incur charges. Results depend on public listings, location and availability. Verify citations, unit sizes and taxes with the retailer. Enter a manual price per pack when needed.

Labor includes buffer days. Material quantities include waste and round up to full packs. Include owner labor, delivery, disposal, permits and overhead. Pre-tax price equals total cost divided by one minus the gross margin fraction. The editable default is 25%. Actual profit depends on actual costs.

Save drafts before leaving. Finalize to print the customer view. Editing a finalized quote reopens it in place. Keep a PDF if you need the original version.

## Railway

Deploy the repository root as one service with one replica. Use `npm run build`, `npm start` and health check /api/health. Install development dependencies during build. Set NODE_ENV=production and use Railway's PORT and HTTPS domain.

Provision a Postgres database on Railway and set DATABASE_URL on this service to its connection string (a variable reference such as `${{Postgres.DATABASE_URL}}` works). Users, workers, quotes and chat history live there; tables are created automatically on first start.

Attach a [persistent volume](https://docs.railway.com/volumes) at /data and set DATA_DIR=/data. Back up the volume. It holds session files only. Avoid committing any data files.

Set a fresh random SESSION_SECRET and the Gemini variables in Railway. Seed the owner with a unique password of at least 15 characters and at most 72 UTF-8 bytes. Remove both seed variables after verifying sign-in. There is no public registration. Production cookies require HTTPS.
## Invoices and checks

On a finalized quote, select Create invoice. Enter the issuer, tax amount, payments already received and terms. Issue invoice saves a numbered snapshot in the quote. Print / PDF opens browser printing. Reopening and finalizing another revision allows a new invoice and retains earlier copies. Payments are entered manually.

Use Node 24 and Chrome. Run npm test for isolated server tests and npm run test:e2e for desktop and mobile Chrome workflows. Both use in-memory Postgres (PGlite) and simulated AI responses. The optional node scripts/check-gemini.js uses the configured live key with synthetic data and may incur usage. Autofill sends customer fields, conversation, worker names and rates to Gemini. New materials are saved before the browser runs store searches. If interrupted, use Compare all prices to resume.

When Google Search returns a quota limit, automatic comparisons pause for one minute. Use the store links to look up the exact pack and enter its price manually. Check the project's Google AI Studio usage if the limit persists. Dark mode is saved per browser. Open a quote to delete it with confirmation. Quotes with invoices cannot be deleted.

## Handyman workflow

See [the implementation and handoff plan](HANDOFF.md) for formulas, storage, verification and limitations.

1. Open Buying preferences & price history. Save an area, preferred store, brands and quality.
2. Start a quote, speak or type a job, or choose a saved template. Optional job photos are sent to Gemini for editable suggestions.
3. In Materials, open Calculate materials from measurements. Check assumptions and pack sizes. Apply & price checks for local matches first and searches for missing prices. Review the basket and confirm. Set supplier and brand before entering manual prices.
4. Finalize for a private shopping checklist, receipt review and profit tracker. Match receipt rows to exact packs, verify sales tax and totals, and post only once. Enter actual labor and other expenses separately. Use Customer view or Create invoice for customer documents.
