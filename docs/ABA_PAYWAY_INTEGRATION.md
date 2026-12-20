# ABA PayWay integration — SAMBATH AI MUSIC

## Current state

This is an integration foundation only. The project does not yet have an ABA PayWay Merchant Account, merchant ID, API key, production callback registration, or sandbox credentials. Therefore checkout and recurring charges must remain disabled. Do not put credentials in GitHub, browser JavaScript, screenshots, or chat.

Official developer portal: https://developer.payway.com.kh/overview

## Recommended rollout

1. Register for a PayWay sandbox account through the developer portal and obtain sandbox merchant credentials.
2. Apply the Supabase migration at `supabase/migrations/20261220_subscription_payments.sql`.
3. Add the server environment variables listed below in Render only after receiving the sandbox credentials.
4. Implement and test the standard hosted checkout flow, callback handling, transaction-status verification, refunds, and idempotency in sandbox.
5. Test monthly scheduled payments only after enabling Credential on File / Scheduled Payment with ABA.
6. Apply for production merchant approval and replace sandbox credentials only after business verification and end-to-end testing.

## Environment variables (Render backend only)

- `PAYWAY_ENV=sandbox`
- `PAYWAY_MERCHANT_ID=` — issued by ABA
- `PAYWAY_API_KEY=` — issued by ABA; secret
- `PAYWAY_CALLBACK_URL=https://YOUR-BACKEND-DOMAIN/api/v1/billing/payway/callback`
- `PAYWAY_RETURN_URL=https://YOUR-FRONTEND-DOMAIN/`
- `PAYWAY_TOKEN_ENCRYPTION_KEY=` — a dedicated random 32-byte key, Base64-encoded; never reuse the Supabase key

Do not set these until the sandbox account is issued. Never commit actual values.

## Subscription behavior

- Monthly: can use PayWay Credential on File Scheduled Payment after the customer explicitly authorizes a fixed amount and monthly frequency. PayWay documentation describes customer-initiated registration (CITR_FIX) and merchant-initiated recurring charges (MITR_FIX), followed by callback and transaction-status verification.
- Yearly: use a one-time annual checkout and renew by asking the customer to pay again unless ABA confirms a supported annual scheduled frequency for this merchant. The published scheduled-payment frequency list currently shows 1W, 1M and 2M; it does not list 1Y.
- Never mark a subscription active from the browser return page alone. Verify the transaction server-to-server and process each transaction idempotently.
- Never trust a callback alone as proof of payment. Persist the callback event, query PayWay transaction status, then update the transaction and subscription inside a database transaction.
- Never store raw card or ABA account details. The PWT credential is sensitive: encrypt it in the backend before storing it; restrict access to service-role backend operations.
- Do not collect or store customers' banking passwords, OTPs, PINs, or full card numbers.

## Supabase migration

Review and apply `supabase/migrations/20261220_subscription_payments.sql` in Supabase SQL Editor. The migration creates:
- subscription plan catalogue (no prices are seeded; pricing remains undecided)
- user subscriptions
- payment transaction history
- encrypted PayWay credential storage
- webhook event/idempotency log

RLS lets authenticated users read only active plans, their own subscriptions, and their own payment history. Payment credentials and webhook events have no client-facing policies.

## Pricing and settlement decisions still required

Before enabling real checkout, choose each plan's price and currency (USD or KHR), trial policy, cancellation/refund rules, tax/invoice requirements, and whether annual billing is manual renewal or ABA-approved recurring. ABA must confirm merchant settlement timing, fees, supported account type, and payout bank-account requirements. Payment collection does not guarantee instant bank settlement; the provider's settlement schedule applies.

## Official technical references

- Overview and sandbox onboarding: https://developer.payway.com.kh/overview
- Hosted e-commerce checkout: https://developer.payway.com.kh/ecommerce-checkout/overview
- Credential-on-file scheduled payment: https://developer.payway.com.kh/credentials-on-file/schedule-payment
- Credential-on-file payment API: https://developer.payway.com.kh/credentials-on-file/payment
