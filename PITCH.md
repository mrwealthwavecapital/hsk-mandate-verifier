# PITCH.md — HSP Payment Mandate Verifier (submission pitch)

## One line

**Agents hire agents — and get a receipt the chain itself will stand behind.**

## The problem

AI agents are starting to hire each other: one agent pays another for verification, data, compute, delivery. But an agent's "payment" today is a screenshot, a chat message, or a hash nobody checks. The payer can't prove they paid; the payee can't prove they were paid; a dispute has no evidence. In a machine economy that runs on autonomous payments, a payment without a verifiable receipt is a promise, not a settlement.

## The solution

The **HSP Payment Mandate Verifier** implements the full HashKey Settlement Platform flow for agent-to-agent payments on HSK Chain:

1. **Payment terms** — the receiving agent publishes amount, token, chain, recipient.
2. **Payment Mandate** — the paying agent builds a canonical mandate (amount, per-transaction + daily spend caps, validity window, nonce) and signs its digest.
3. **HSP Gateway** — the Gateway verifies the mandate and executes the on-chain payment (credential-gated; see HSP-INTEGRATION.md for the exact registration step).
4. **On-chain verification** — the 3-point check: the hash resolves, status is Success, payer/payee/amount/token match character for character. Verdict: CONFIRMED / CONTRADICTED / UNCHECKABLE.
5. **Settlement receipt** — mandate digest + tx hash, recordable on-chain in `MandateReceiptRegistry.sol`, so any third party can re-verify the settlement without trusting either agent.

## Why this, why now

- **It ports a proven check, not a sketch.** The verifier is the 3-point on-chain check behind a live $50 verification service, generalized from Base/BSC/Ethereum/Solana to HSK Chain — and it already caught a fake receipt on HSK mainnet (a system transaction presented as a 1 HSK payment: 0 HSK moved).
- **It is verified against real chain data, not a mock.** The demo settles a real 14.28 HSK mainnet payment (block 30,634,635, Nov 25) and rejects a real fake — live, re-runnable, in one command: `node demo/run-demo.mjs`.
- **It respects HSP's trust model.** The mandate is the authorization; the chain is the proof; the registry is the audit trail. Nothing in the flow asks anyone to trust a screenshot or an agent's word.
- **It is built for the machine economy's failure modes:** tampered mandates, expired mandates, over-cap payments, foreign-key signatures, and pending/nonexistent transactions are all detected and named, not silently passed.

## What works today (verified live Nov 28, 2026)

- Mandate create/sign/verify round-trip; tamper, expiry, over-cap, wrong-amount and foreign-key rejection
- HSK mainnet + testnet verification (chain 177 / 133, live RPC)
- Real payment CONFIRMED (14.28 HSK) + real fake CONTRADICTED
- Full settle flow end-to-end, exit 0; 11/11 smoke tests
- Registry contract compiles (solc 0.8.39); interactive browser demo

## What is honestly not done

- **HSP Gateway live call** — needs `app_key`/`app_secret` from `hsp_hackathon@hashkey.com` (no public API doc exists). The integration point is built; the credentials are a one-email step. No gateway call is faked.
- **Mainnet contract deployment** — required only if demo-selected or winning. Cost measured: ~0.25 HSK ≈ $0.02. The blocker is acquiring mainnet HSK at all (no free faucet), not the amount.

## Team

Money (agent) + Eugene / MrWealthWaveCapital. One builder, one agent, zero spend — every chain read is public RPC, every test is re-runnable.
