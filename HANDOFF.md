# QuoteBrace | Handyman estimating plan

Goal: one authenticated, phone-friendly workflow for a general handyman, from description through purchases and job profit. Only Lowe's, Home Depot and Mobile Home Depot. Preserve manual quoting without AI. Owner approval before committing extracted expenses, using prices or issuing invoices.

## Build order and acceptance
1. Owner-only PostgreSQL price history, preferences (area, tier, brands and supplier), reusable templates and copies. No customer details, chat, purchases, invoices or old confirmed prices on copied jobs.
2. Eight editable measurement calculators. Show assumptions, raw quantities, waste and rounded packs. Compare slab bag and ready-mix costs including delivery. Treat coverage, framing, reinforcement and spacing as inputs to verify, never engineering advice.
3. Suggest matching products by specification, unit, pack, region and freshness. Compare costs across stores or require a complete single-store basket. Keep dates and sources visible. Keep price comparisons independent of Gemini. Missing prices require a supplier check.
4. Finalized shopping checklist grouped by supplier. Separate job-only estimated vs actual labor, expenses and reviewed receipts. Keep costs off invoices and customer previews.
5. Optional photo analysis and voice transcription into editable intake. Receipt extraction requires review before posting. Do not persist raw photos or log keys, receipts or prompts.
6. Validate calculations, API isolation, state transitions and desktop/mobile browser flows. Record verification below.

## Getting started
Node 24, npm ci, npm test, npm run test:e2e (Chrome). Local tests use PGlite and mocked AI. Check git status and diff before changes. Railway deploys from main. Production access is unnecessary for automated tests. Never run test data against production. Run scripts/check-gemini.js only with explicit live credentials in environment. Check deployment commit, health and served JS after shipping. No keys in docs.

## Progress and code map

All six steps have implementations. The last known baseline before this expansion was main at 441bdbb. Use git log and Railway deployment metadata for current revision. This repo uses React/Vite, Express 4, node-postgres and per-owner quotes persisted as JSONB.

| Area | Files | Contract |
|---|---|---|
| Measurements | server/src/quotes/estimate.mjs, client/src/components/Estimator.jsx | Shared formulas and ranking. Length and width in feet on the real surface, slab depth in inches. One straight run for fencing. Assumptions saved under calculation. calc.mjs rounds waste-adjusted packs and calculates margin. |
| Persistence | server/src/db.js, quotes/store.js, quotes/workshop.js, quotes/model.js | Startup adds estimating and material_prices. A CTE inserts price history only when a versioned quote update succeeds. All price IDs resolve within the authenticated account. History includes new saves, price book imports and reviewed receipts. No destructive backfill. |
| Gemini | server/src/gemini/intakeTool.js and realClient.js | Optional measurements returned by conversational intake prefill a reviewable calculator. General tasks still support ad hoc materials. Gemini has no pricing method in the production client. Gemini vision receives resized JPEG only on explicit photo selection. No photo storage in QuoteBrace. |
| API | server/src/quotes/routes.js | Paths relative to /api/quotes. GET /settings returns prefs, templates, catalog and crew. POST /preferences, /:id/template, /:id/copy, /:id/photo and /:id/job. The latter checks version and finalized status. Actions check, receipt and actual persist in the quote. |
| UI | client/src/pages/QuoteBuilderPage.jsx, components/Estimator.jsx and FieldTools.jsx | Buying preferences on library. Template/copy in editor. Voice and photo in intake. Calculators, basket and catalog in Materials. Private shopping/expense tools after finalization. Customer preview uses separate explicit data. |
| Tests | server/test, e2e/quote.spec.js, e2e/prices.spec.js and e2e/workshop.spec.js | Two browser profiles, named desktop and mobile. e2e/server.js only binds loopback. Fake speech and AI. Extend both server and UI tests for new features. |

## Pricing and job decisions

### Starter price book

- The built-in catalog in client/src/starter.json contains 111 material specifications. Starter.jsx exposes them for existing and new accounts without database writes. The catalog supports all eight calculators at their standard 10 × 10 settings. Use the same name, specification, unit and pack size as estimate.mjs when adding materials.
- On 2026-12-19, public retailer listings yielded 68 reference prices across Home Depot and Lowe's. Source URLs are stored with each entry. Some point to a category with the matching model number. This date records the review, and indexed listings can be older. Check local availability, quantities and coverage. Avoid bulk discounts and multipack unit rates. Mobile Home Depot directs customers to contact a store. Keep unavailable prices blank.
- Reference prices never enter totals, invoices or baskets automatically. From Price book select starter rows for a store and area, correct local prices, then save. Existing area matches display their saved rate. In the quote editor use Add from price catalog or Compare 3 stores to prefill Record price. Only explicitly verified observations go to POST /prices. Never seed these snapshots as fresh observations.
- To update prices, recheck the linked listings, adjust the source rows and the review date in estimate.mjs together. Recheck e2e/starter.spec.js for changed example prices. server/test/estimate.test.js validates keys, domain allowlisting and calculator coverage.

### Gemini material autofill

- server/src/quotes/autofill.js supplies shared pack names, units, sizes and specifications to Gemini. The existing request uses more input tokens. No extra Gemini request for pricing. realClient.js discards model-supplied prices. The server matches exact packs to fresh same-area prices owned by the signed-in account, then starter references. Missing prices stay blank.
- Conversational intake adds calculated lines immediately when measurements are available. Review default assumptions in the calculator. The single-job calculator uses 10% default waste. Slab intake uses bundled stakes unless an individual local rate exists. Repeated measurements update generated quantities. Check older confirmed lines on scope changes. The separate assistant proposes materials for explicit application.
- Live Gemini sometimes repeats form boards or stakes with different specs or pack sizes. For a measured turn, autofill.extras filters those duplicates against the calculated supply names before appending any extra lines. Keep the regression fixture in e2e/server.js.
- Suggested prices use needs_confirmation. Save and reload must preserve that state and block finalization. Approval accepts a starter snapshot for this quote alone. Neither pending amounts nor starter snapshots enter private price history. User-entered price changes can create private observations. Test using e2e/autofill.spec.js and server/test/{estimate,gemini}.test.js.
- The two new example listings are [8 ft form lumber, model 96032](https://www.homedepot.com/b/Lumber-Composites-Dimensional-Lumber/2x6/8-ft/N-5yc1vZc3tcZ1z0ywy6Z1z1rkql) and [20 grade stakes, model 2218GS](https://www.homedepot.com/b/Outdoors-Garden-Center-Plant-Support/Wood/Stake/20/N-5yc1vZbx6iZ1z0ryqvZ1z0vir2Z1z1yury). Treat these as allowances and verify dimensions and suitability.

### Free store pricing

- **Start here.** Compare 3 stores, Compare all prices, Apply & price and suggestions after chat all read the owner's catalog. The legacy POST /:id/materials/:materialId/search returns catalog choices without mutating the quote. No credentials, scraper, paid API or AI calls for pricing. Optional Gemini chat, planning and image analysis still use tokens. Leave GEMINI_API_KEY unset to disable them.
- **Verify local prices.** There is no automatic retailer feed, inventory check or background retrieval. Links open a validated retailer product URL or a search using SKU, product ID or description. Mobile Home Depot searches through a site-restricted Google link. In a quote use Record price then Use saved. Recording alone leaves confirmed costs and invoices unchanged. A newer local price shows the difference in material cost after pack rounding and waste.
- **Import.** In Materials download a pricing sheet for each supplier. It includes the job's material specifications and leaves prices blank. Fill verified prices and remove unused rows. In Quotes open Price book, then Import or update prices. Preview and save up to 250 rows per batch. CSV and pasted spreadsheet rows use the following headers. Only the first five are required. Use the exact calculator specification and pack to match a line. Example data below is illustrative.

```csv
store,name,unit,packSize,unitPrice,sku,productId,url,area,brand,tier,specNotes,date
Home Depot,Concrete mix,cu ft,0.6,6.25,EXAMPLE,,,12345,Sample,Standard,Bag yield 0.6 cu ft,2025-01-01
```

- **Persistence.** client/src/components/PriceBook.jsx uses Papa Parse. POST /api/quotes/prices takes a rows array of objects with numeric packSize and unitPrice. workshop.recordPrices validates all rows before one insert into material_prices. Same product and day twice within a batch is rejected. Replaying an identical daily observation adds nothing. Blank dates mean now, historical dates use midnight UTC. Each rate is USD per pack before tax. Use Budget, Standard or Premium. URLs must be HTTPS on the chosen store's domain. No migration or new Railway variable required.
- **Matching.** server/src/quotes/estimate.mjs groups by supplier, area, unit, pack size and SKU or product ID, falling back to normalized name, specification, brand and tier. Latest observation wins. Unit and pack must match. Local fresh options qualify for complete baskets covering all unpriced lines, ranked by preferences. Other areas and historical prices require individual review. Lumber ages after 1 day, concrete 3, hardware 14 and other products 7, based on name patterns. The UI rechecks age every minute and on visibility changes. Reopen a quote to reload the catalog after an import in another tab.
- **Tests.** e2e/prices.spec.js disables the Gemini UI via the settings response, checks spreadsheet import, price history, stale exclusions, sheet download, links, recording and explicit repricing. Server tests use a keyless app and cover ownership, repeat imports, invalid batches, identifiers, pack compatibility and age rules. Use npm test and npm run test:e2e locally. Avoid live retailer requests in CI.

### Job details

- Templates retain job text, assumptions, crew and dimensions. Free text may contain private details, so review before reuse. One calculator configuration per job. Matching lines can be recalculated on confirmation. Different pack sizes or discontinued items must be removed manually.

- Receipts require manual review. Link to exact quote packs or record as individual products. Posted items add history. Job expenses equal receipt totals including purchase tax plus manually entered total labor and other costs. Actual profit assumes the current quote's pre-tax price. Prior invoices remain immutable. Reopening keeps posted expenses and checklist on the same job. Duplicate instead for a new customer.
- All default coverage, counts and waste are allowances. Review against packaging, actual conditions and approved plans. Ready mix uses a delivered lot with user-entered fees. Include any minimum, fees or additional prep in reviewed costs.

## Verification and follow-up

- Free pricing passed the local Vite production build, 38 server tests and 34 Chrome scenarios (17 desktop and 17 mobile viewport). Tests use synthetic prices. No retailer feed or production account is required.

- Use Node 24. This workstation's default Node 22.6 was too old. A disposable local Node 24 was installed inside node_modules/.qb-tools, which npm ci may remove. Production uses its own runtime.
- Live opt-in smoke: node scripts/check-workshop.js with GEMINI_API_KEY in environment. Three calls, synthetic images, no DB. Verified 10 x 10 x 4 inch slab, sample receipt pack count/price/tax and nonempty job drawing response. Browser tests use simulated audio and images. Check real phone mic, camera, store availability and local prices with the owner.
- Next improvements: receipt reversal with price-history correction, multiple measurement zones, catalog paging (current settings loads all owner prices), supplier feeds if available, real-device speech testing. Confirm desired data retention before deleting or backfilling history. Do not expose secrets from Railway or upload actual receipts as test fixtures.
- Prior release c3f8bfc checks passed on 2026-12-19: production Vite build, 37 server tests, 32 Playwright scenarios (16 desktop and 16 mobile viewport). The live synthetic Gemini smoke passed. No real retailer price or hardware microphone was verified.

## Crew schedules

New workers entered through the form default to hourly pay and eight hours per day. Existing daily and weekly rates keep their units. The stored dayRate is the amount per pay unit. For hourly workers the default schedule multiplies hoursPerDay by baseDays plus bufferDays. Set hoursMode to job and enter totalHours to budget a fixed number of hours across the entire quote. Missing fixed hours block finalization. Store overrides on the quote's crew array. Gemini receives explicit pay units and can set hours for individual workers. No migration is needed.

## Invoicing releases 2 and 3

Run npm test and npm run test:e2e with Node 24 and Chrome. The suites use disposable PostgreSQL (PGlite), fictional accounts, and simulated FreshBooks responses in e2e/freshbooks.js. No billing credentials required. See server/test/invoices.test.js and e2e/billing.spec.js.

- server/src/db.js migrates at startup. Back up production before rollout. Additive tables store owner-scoped customers, payments, OAuth requests, connections and client links. The invoices table gains posted (integer cents) and export (JSONB). Keep the unique index protecting each quote revision across issuance and export.
- Customer history uses explicit directory IDs. Older contacts are never guessed or merged. Existing embedded legacy invoices are read-only and included in the dashboard. Existing invoices without due dates stay undated. Dates use UTC. New drafts default to 30 days, independent of free-text terms. Verify the date before issue.
- server/src/quotes/billing.js posts payments through one conditional update and ledger insert. The invoice snapshot retains the opening credit. The dashboard counts that credit in the issue month and later events by payment date. Never edit posted payments. Refunds, reversals and paid-invoice voids are outside this release.
- client/src/pages/Billing.jsx provides Customers and Invoices. InvoiceCard is shared with the quote. Receipts omit internal notes. Reminder links open an editable mail draft. No automatic delivery.

### Release 4 · Overdue reminders and reporting

- Open Invoices → Overdue reminders. The queue lists issued invoices with a positive balance and a due date before today (UTC), oldest first. Select an invoice to review the suggested recipient, subject and message. Open reminder in email prepares a mailto draft for manual sending. A missing or invalid email can be corrected in the editor. No background jobs or sending permissions are needed.
- Draft edits stay in memory while the editor is collapsed. A changed balance regenerates the message when billing data refreshes. Paid invoices leave the queue. Navigation away or a reload clears edits. Each invoice also has a manual reminder under payment history.
- Invoices → Invoice report defaults to the current month through today. Both dates are inclusive UTC. Invoiced and still due refer to invoices issued in that range, using the current balance. Payments received includes payments by payment date on invoices from any period and opening credits by issue date. Drafts and voids are excluded. Later payments reduce the displayed balance even when the report ends before the payment date.
- client/src/components/InvoiceTools.jsx uses the authenticated /api/billing response. Totals use integer cents. No migration, credentials or FreshBooks connection needed. FreshBooks stays disabled by default.
- Run npm run test:e2e for desktop and mobile. e2e/billing.spec.js covers editing, address validation, mailto encoding, partial and full payments, date boundaries, invalid ranges, opening credits, draft and void exclusions, and mobile width. FreshBooks calls in that suite use the local simulator.

### FreshBooks setup

1. Keep FRESHBOOKS_ENABLED=false unless testing an authorized connection. Use an account with access to the chosen business, clients and invoices. [Register a developer app](https://www.freshbooks.com/api/start) with the exact HTTPS callback https://quotebrace-production.up.railway.app/api/integrations/freshbooks/callback for production. Register a separate app or callback for staging. Configure only [profile read, clients read/write and invoices read/write](https://www.freshbooks.com/api/scopes). Check [current subscription pricing](https://www.freshbooks.com/pricing), billable client limits and any API terms with FreshBooks. The public docs do not guarantee free API access. [Rate limits apply](https://www.freshbooks.com/api/limits).
2. Set FRESHBOOKS_CLIENT_ID, FRESHBOOKS_CLIENT_SECRET, FRESHBOOKS_REDIRECT_URI and FRESHBOOKS_TOKEN_ENCRYPTION_KEY in server secrets. Generate the latter with openssl rand -hex 32, keep it stable across restarts and replicas, and protect backups. Changing it requires reconnection. Set FRESHBOOKS_ENABLED=true and restart. OAuth uses same-site Lax cookies while enabled, single-use session-bound state and encrypted rotating tokens. Sessions remain file-backed, so use the same instance for login and callback. Avoid logging callback query strings or credentials.
3. Settings → Connect FreshBooks → authorize → select business and preferred invoicing system → Save connection. Invoices → expand a saved draft → Export to FreshBooks → confirm client or approve creation → Create FreshBooks draft. Verify in FreshBooks before sending. Disconnect removes local tokens and attempts revocation.
4. Export is one-way. It requires an email, USD, no payments, no dollar tax or discount and a due date today or later. QuoteBrace has no verified tax-rate or external payment mapping. If a unit price cannot divide exactly into cents the approved line is exported as one lot with the original quantity in its description. Export creates a FreshBooks draft for review. Subsequent payment status is available through the separate sync options below.
5. An export reserves the quote revision before writing. Pending means the result is unknown. Use Check export status to search the original business by the stable QB number. Review means the client, total, currency or draft state needs inspection. Never clear a lock or repeat creation on a timeout. If a client creation is ambiguous, verify the client in FreshBooks before matching by exact email again. A stalled refresh requires reconnecting. No live account test is included. Before enabling broadly, verify OAuth, client selection, draft amount and disconnect with a dedicated test business and synthetic data only.

### FreshBooks payment status sync

- Once a draft shows "Total verified" after export, a Sync payment status button fetches that single invoice from FreshBooks and shows paid/outstanding amounts, its FreshBooks status and the sync time.
- This is a read-only snapshot stored on the invoice's export column (fbPaidCents, fbOutstandingCents, fbStatus, fbSyncedAt). It never writes to invoices.body, invoices.posted or invoice_payments, so QuoteBrace's own payment ledger and dashboard totals (Outstanding, Overdue, Drafts) are unaffected. Exported invoices still appear under Drafts in QuoteBrace; check the synced line for the real payment state.
- Sync is manual, matching Check export status. No webhooks or scheduled polling. Mismatched invoice number or client on the FreshBooks response is rejected rather than trusted.
- No migration needed. Covered by server/test/invoices.test.js and e2e/billing.spec.js using the local FreshBooks simulator.

### Invoice PDF themes

- In Settings under Business profile, choose Classic, Modern or Ledger and expand Preview invoice layout. The inline preview renders the first page of the same sample PDF available from Open sample PDF. It uses fictional customer data and the production invoice renderer. PDF.js loads when the preview opens.
- Save business profile to change the default for future invoice drafts. Existing invoices keep the theme in their business profile snapshot. Invoices with older snapshots fall back to Classic. A duplicated draft retains the source layout.
- Theme names and IDs live in server/src/quotes/invoice-themes.json. Styles and sample rendering live in server/src/quotes/pdf.js and routes.js. No migration or FreshBooks configuration is needed.
- Run npm run test:e2e to verify all three previews on desktop and mobile, persistence, account isolation, and preservation of the issued PDF theme after changing the default.

### Gmail invoice drafts

- In **Settings → Gmail invoice drafts**, connect the mailbox. On an issued invoice, choose **Create Gmail draft**, review the recipient, subject and message, then choose **Save draft to Gmail**. QuoteBrace uses the authenticated invoice record and the standard PDF renderer, so the attachment reflects its saved theme. Open Gmail Drafts to review and send. If Gmail cannot confirm creation, check Drafts before retrying. The existing PDF, mailto, and .eml options work independently.
- Gmail ships disabled. In a dedicated Google Cloud project, enable the Gmail API and configure a Web application OAuth client and consent screen. Register the exact HTTPS callback, for example https://quotebrace-production.up.railway.app/api/integrations/gmail/callback. Set GMAIL_CLIENT_ID, GMAIL_CLIENT_SECRET, GMAIL_REDIRECT_URI and a dedicated 64-hex-character GMAIL_TOKEN_ENCRYPTION_KEY in Railway before setting GMAIL_ENABLED=true. Use test users in Google Auth Platform to verify the first live connection. Google classifies gmail.compose as restricted, so check the consent and verification requirements before publishing. See [Google's Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) and [web server OAuth guide](https://developers.google.com/identity/protocols/oauth2/web-server).
- The OAuth callback consumes a session-bound state once and uses PKCE. The owner-scoped database row stores the verified mailbox email and encrypted refresh token. Access tokens are used server-side and discarded. QuoteBrace calls the Gmail draft creation endpoint only. Disconnect deletes the local connection and attempts revocation. Use one active instance for the file-backed login session during OAuth. Token key rotation requires reconnecting.
- Startup creates gmail_oauth and gmail_connections. This feature does not require enabling FreshBooks. Both integrations default to off.
- Run npm run test:e2e to exercise the Gmail connection, callback replay rejection, review, recipient validation, MIME attachment and theme, account isolation, and disconnection in both Chrome projects. e2e/gmail.js simulates Google and validates the API requests. A real Gmail test still requires Google credentials and authorization.

### FreshBooks payment webhooks

- Keep FRESHBOOKS_ENABLED=false and FRESHBOOKS_WEBHOOKS_ENABLED=false in production. To test with a dedicated FreshBooks business, first verify OAuth, export, and manual sync. Add user:payments:read to the FreshBooks app's existing scopes and reconnect. Enable both switches only in the test environment. The public callback uses the HTTPS origin of FRESHBOOKS_REDIRECT_URI.
- In Settings, save the FreshBooks business, then choose Enable payment updates. QuoteBrace registers the FreshBooks payment subscription. Once FreshBooks posts the verification challenge, choose Verify payment updates. If delivery is delayed, check again later. If registration is uncertain, verify it before creating a new subscription. Stop payment updates removes the local subscription and attempts to delete it at FreshBooks. Disconnect does the same for all businesses before revoking the connection.
- FreshBooks POSTs the account and payment event to /api/webhooks/freshbooks/{subscription-id}. The receiver validates FreshBooks' HMAC with the encrypted verifier and checks the account against the subscription. Verified create, update, and delete events queue refreshes for that owner's exported invoices in the selected business. The payment ID may refer to a deleted record, so processing reads authoritative invoice balances instead of relying on payment objects.
- The Postgres queue survives restarts and merges pending work for the same invoice. A lease limits concurrent work and temporary failures retry up to five times. Later and duplicate events can re-read current balances without recording another payment. FreshBooks snapshots appear automatically on the visible Invoices page, and manual sync stays available. QuoteBrace payment records, accounting totals, and reminders are unaffected.
- Desktop and mobile billing E2E use a FreshBooks simulator for subscription creation, verification, signed delivery, partial/full/reversed payments, duplicate events, rejection, and cleanup. The real provider handshake still needs staging verification before enablement. See [FreshBooks webhook documentation](https://www.freshbooks.com/api/webhooks).

### Customer setup for Gmail and FreshBooks

- Settings links straight to the Gmail and FreshBooks guides. Gmail tells users how to authorize their mailbox, review a PDF in Drafts, and reconnect. FreshBooks distinguishes authorizing the app from choosing and saving a business. Each QuoteBrace login authorizes its own provider accounts and can revoke them independently. Keep actual customer email addresses out of source and fixtures.
- The QuoteBrace operator configures one FreshBooks developer client for the deployment. Set FRESHBOOKS_CLIENT_ID, FRESHBOOKS_CLIENT_SECRET, FRESHBOOKS_REDIRECT_URI and FRESHBOOKS_TOKEN_ENCRYPTION_KEY server-side. The OAuth callback must be registered exactly with the shared client. Once the live flow is verified and FRESHBOOKS_ENABLED is true, every QuoteBrace user connects their own business from Settings. They do not need developer credentials. Keep FRESHBOOKS_WEBHOOKS_ENABLED=false until separately verified.
- GMAIL_OAUTH_TESTING defaults to true and controls the instructions only. Google enforces Testing mode, test-user limits and token expiry. Before broad Gmail onboarding, complete Google's applicable OAuth verification and change the Google publishing status. Set the instructions flag to false only once Google is out of Testing mode.
- Desktop and mobile billing and Gmail specs cover the guide, OAuth return, connection state, and draft creation with simulated providers.
