# QuoteBrace

Private contractor estimates with React, Express and Postgres. Run from the repository root on Node 22.13+ or Node 24.

## Local setup

1. Run `npm ci`. Copy .env.example to .env if needed. Set DATABASE_URL to a reachable Postgres instance (tables are created automatically on first start). Generate SESSION_SECRET using the command in the example. Set SEED_USERNAME and a unique SEED_PASSWORD. The user is created on first start. Changing the seed later does not reset the password.
2. Set GEMINI_API_KEY in the server environment for optional planning, chat and photo analysis. Use GEMINI_MODEL=gemini-3.1-flash-lite or another model supporting structured responses and image input. Restart after changes. Manual estimates work without a key.
3. Run `npm run dev:server` and `npm run dev:client` in separate terminals. Visit http://localhost:5173. Run `npm test` and `npm run build` before deploying.

## Workflow

Create a quote, enter the customer and scope, and select workers. Adding the same worker name updates the roster and current job. Existing saved quotes retain their rates. All selected workers are budgeted for the full schedule. Dimensions can be added later.

Use **Suggest buffer & materials** to review a proposed allowance and supplies. Apply suggestions to the draft and check quantities. Chat uses the last 12 messages and estimate details including aggregate labor, costs and margin. Contact fields and worker names are excluded. Keep private details out of free text.

**Fill out with Gemini.** Describe the work with units, for example “Pour a 10 ft by 10 ft slab, 4 inches thick, in two days.” Check the measurements and review suggested materials, packs, waste and prices. Fresh saved prices for the quote's area come first. Dated starter estimates are available to everyone. Edit individual rows or approve the suggested prices together. Fill any missing costs before finalizing. Approving a reference for a quote leaves your private price book unchanged.

**Get started quickly.** On the Quotes page open **Price book → Starter materials**. Pick a store, ZIP and trade. Check the linked listings and tick the items you use. Edit local pack prices and select **Save verified prices**. You can also search the 111 starter materials directly from **Add from price catalog** on a new quote. Public reference prices are dated examples. Mobile Home Depot requires a local price check.

**Compare 3 stores** and **Apply & price** use your private PostgreSQL price book. No AI tokens, paid pricing APIs or retailer accounts are required. These are saved observations. Open the retailer link to check the local pack, price, tax and availability. Use **Record price** to save a verified price, then **Use saved** to apply it to the quote. Missing prices stay blank.

For bulk pricing, choose **Download a pricing sheet** under Materials. Pick a supplier and fill in the pack prices. On the Quotes page, open **Price book** and **Import or update prices**. Upload the completed CSV or paste spreadsheet rows with headers, preview and save. The price book also shows changes over time and flags products due for review. See [HANDOFF.md](HANDOFF.md) for the format.

Labor includes buffer days. Material quantities include waste and round up to full packs. Include owner labor, delivery, disposal, permits and overhead. Pre-tax price equals total cost divided by one minus the gross margin fraction. The editable default is 25%. Actual profit depends on actual costs.

Save drafts before leaving. Finalize to print the customer view. Editing a finalized quote reopens it in place. Keep a PDF if you need the original version.

## Railway

Deploy the repository root as one service with one replica. Use `npm run build`, `node server/src/index.js` and health check /api/health. Install development dependencies during build. Set NODE_ENV=production and use Railway's PORT and HTTPS domain.

Provision a Postgres database on Railway and set DATABASE_URL on this service to its connection string (a variable reference such as `${{Postgres.DATABASE_URL}}` works). Users, workers, quotes and chat history live there; tables are created automatically on first start.

Attach a [persistent volume](https://docs.railway.com/volumes) at /data and set DATA_DIR=/data. Back up the volume. It holds session files only. Avoid committing any data files.

Set a fresh random SESSION_SECRET and the Gemini variables in Railway. Seed the owner with a unique password of at least 15 characters and at most 72 UTF-8 bytes. Remove both seed variables after verifying sign-in. There is no public registration. Production cookies require HTTPS.
## Invoices and checks

Set your business profile in Settings. Save contacts from a quote or under Customers. Choose a saved contact on each quote to link history and balances. Editing the directory leaves historical documents intact. Use Billing address when the job site differs.

On a finalized quote choose Create invoice draft. Review the due date, tax, terms and any payment already collected. The default due date is 30 days from draft creation. Issue invoice assigns a permanent number. Invoices shows outstanding and overdue balances, receipts this month, and drafts. Expand a row to download a PDF, open an email draft, record payments, download payment receipts, or draft a reminder. Check amounts before posting. Only unpaid invoices can be voided. A copy starts without payments and cannot be issued while another invoice for the same finalized revision is active. For new work, create a new quote or finalize a new revision.

For optional FreshBooks draft export see [Setup and operating limits](HANDOFF.md#freshbooks-setup). Connect in Settings, select your business, then open a saved draft in Invoices and choose Export to FreshBooks. Confirm the client and review the amounts. Send only after reviewing the resulting draft in FreshBooks.

Use Node 24 and Chrome. Run npm test for isolated server tests and npm run test:e2e for desktop and mobile Chrome workflows. Both use in-memory Postgres (PGlite) and simulated AI responses. The optional node scripts/check-gemini.js uses the configured live key with synthetic data and may incur usage. Autofill sends customer fields, conversation, worker names and rates to Gemini. After intake, new materials are matched against saved prices locally. No additional Gemini calls are made to compare prices.

Dark mode is saved per browser. Open a quote to delete it with confirmation. Quotes with invoices cannot be deleted.

## Handyman workflow

See [the implementation and handoff plan](HANDOFF.md) for formulas, storage, verification and limitations.

1. Open Buying preferences & price history. Save an area, preferred store, brands and quality.
2. Start a quote, speak or type a job, or choose a saved template. Optional job photos are sent to Gemini for editable suggestions.
3. In Materials, open Calculate materials from measurements. Check assumptions and pack sizes. Apply & price shows saved matches and retailer links. Review the basket and confirm. Set supplier and brand before entering manual prices.
4. Finalize for a private shopping checklist, receipt review and profit tracker. Match receipt rows to exact packs, verify sales tax and totals, and post only once. Enter actual labor and other expenses separately. Use Customer view or Create invoice for customer documents.
