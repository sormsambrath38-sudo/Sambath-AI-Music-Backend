# Membership, Credit and Song Doctor entitlement rules

## Subscription periods
Supported plan durations are monthly, 3 months, 6 months and yearly. A 3/6/12-month subscription is a commitment period; its included credits are issued in monthly service cycles, not all at once on purchase. The plan renewal date and the monthly allowance cycle must be stored separately so the UI can show the next billing and credit reset dates accurately.

## Three independent wallets
- `generation`: AI song creation.
- `download`: paid download operations, only where the published plan requires a download credit.
- `song_doctor`: Song Doctor analyses, including audio reports.

Each wallet separates plan allowance from purchased top-ups. At usage time, consume plan allowance first and then purchased balance. Purchased top-ups should not be erased on subscription renewal. Their expiry policy must be published before sale; recommended default is no expiry while the account remains active, subject to local law and provider terms.

## Entitlement rules
- Free accounts receive only the published free allowance and features.
- Paid accounts receive the features and monthly allowances attached to their active plan.
- Professional Song Doctor access is a separate entitlement unless a plan explicitly includes it.
- Commercial rights are a separate license entitlement and must not be inferred from a subscription or credit purchase.
- The server is authoritative. Never trust a client-supplied price, credit amount, plan status, user ID or successful-payment flag.

## Usage and refunds
Before starting a chargeable operation, show the credit cost. Reserve credits atomically with an idempotency key before submitting the operation. A reservation reduces available balance but does not deduct the wallet. Settle/deduct only after the backend confirms provider acceptance (or the applicable operation succeeds). Release an unaccepted reservation. If an accepted generation later reaches a confirmed failed state, issue a matching refund ledger entry exactly once. Never refund merely because a user dislikes a successful result unless a published refund policy says so. Duplicate requests must not double-charge or double-refund.

## Payment lifecycle
Create a pending payment on the server using a plan or top-up SKU from a server-owned catalog. Verify provider callback signatures and confirm payment status with the provider before activating the subscription or adding purchased credits. Process callbacks idempotently. A browser return/redirect is not proof of payment. Keep payment secrets only in backend environment variables.

## Before launch
1. Set and approve actual prices, currencies, allowance amounts, top-up packs and expiry terms.
2. Implement provider checkout, signed callback verification, payment reconciliation and refunds.
3. Implement server-side entitlement checks for generation, download and Song Doctor.
4. Add automated tests for monthly renewals, multi-month subscriptions, duplicate callbacks, expired plans, insufficient balance, provider failure and two-user isolation.
5. Apply reviewed SQL migrations to the intended Supabase project, then test with sandbox transactions before enabling live payments.

The migrations add schema and backend RPC foundations. The HeartMuLa generation route now reserves the owner-configured generation cost before contacting the provider, settles only after confirmed provider acceptance, releases holds on definite provider 4xx rejection, and attempts one idempotent refund when HeartMuLa later confirms a failed job. Ambiguous provider/network outcomes keep the reservation held for safe retry/reconciliation. **Only generation charges are currently enabled for Owner configuration. Download and Song Doctor remain uncharged; their cost controls are intentionally disabled until their own reserve/settle/refund flows are implemented and tested.** Credit costs and plan allowances are not seeded. Monthly allowance issuance, paid top-ups, admin balance adjustment, and end-to-end database/provider tests remain outstanding. No plan prices, active plans, PayWay checkout, or existing balances are changed.
