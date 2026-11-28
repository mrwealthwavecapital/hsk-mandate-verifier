# HSP-INTEGRATION.md — the HSP Gateway credential step

## What HSP is

HSP (HashKey Settlement Platform) is HashKey's on-chain settlement infrastructure for AI agents and hardware: x402-compatible, it turns a payment authorization (**Payment Mandate**) into an executed on-chain payment and the resulting hash into an auditable, compliant financial credential. Track 2's spec, verbatim from the hackathon page:

> "Use HSP's API for agent-to-agent payments. The Payment Agent takes the receiving agent's payment terms and creates a Payment Mandate. After completing the wallet signature, it uses HSP's existing Gateway to verify and execute the on-chain payment."

## The credential gate (verified 2026-11-28)

There is **no public HSP API documentation**. What exists:

- The hackathon page links "HSP API documentation" and says "The HSP user manual is in the top menu at HashFans" — the manual is behind the HashFans portal.
- The only documented credential path, from fellow Track 2 entrant SplitSettl (https://split-settl.vercel.app/hsp-status): **"Query the HashKey Merchant Gateway (QA/staging/prod via `HSP_API_BASE`) using your server credentials. Register at hsp_hackathon@hashkey.com for `app_key` / `app_secret`."**
- A second entrant (AgentSettle, Ultravioleta DAO) reports the same state: "HSP Agentic Payment integration is built and tested. Its first QA payment is pending HashKey testnet USDC."
- Web searches for a public HSP API doc, endpoint list, or OpenAPI spec return nothing usable (Nov 28).

**Conclusion: the live gateway call requires an email registration. No gateway call is faked in this codebase.**

## What this project does instead — and why it is still a real Track 2 build

The mandate half of the HSP flow is fully implemented and tested (create, sign, verify, caps, expiry — 5 offline checks + full settle flow). The gateway half is implemented as an explicit integration point:

- `scripts/settle.mjs` reads `HSP_API_BASE`, `HSP_APP_KEY`, `HSP_APP_SECRET` from the environment. Without them it prints `HSP Gateway: NOT CONFIGURED — LOCAL VERIFICATION MODE` and verifies the mandate + the on-chain transaction directly against live HSK RPC. With them set, it prints the exact next step (call the gateway per the docs issued with the credentials, then verify with `--tx`).
- The mandate JSON schema is designed to map 1:1 onto the gateway's expected payload: payer/payee agent ids + addresses, payment terms (amount, token, chain, chainId, recipient), caps, validity window, purpose, nonce, digest, signature.

## Exact registration step (for the submitter)

1. Email **hsp_hackathon@hashkey.com** from the team's address with:
   - Subject: `HSK Chain Horizon Hackathon — HSP Merchant Gateway credentials request`
   - Body: project name (HSP Payment Mandate Verifier), track (Track 2 — Agent Payments & A2A Settlement), team/username (hacker3482a36 on DoraHacks), environment needed (QA/staging first, then prod), and the callback/return URL if any (the demo is static; none required).
2. On receipt of `app_key` / `app_secret` (+ `HSP_API_BASE` + endpoint paths + signing scheme), set:
   ```
   export HSP_API_BASE=<qa-or-prod-base-from-hashkey>
   export HSP_APP_KEY=<app_key>
   export HSP_APP_SECRET=<app_secret>
   ```
3. Run `node scripts/settle.mjs ... --tx <gateway-returned-tx-hash>` — the on-chain verification step is unchanged; only the payment execution moves from "worked example" to "live gateway payment".
4. For the demo, the first live gateway payment should be a small testnet-USDC payment (the same shape AgentSettle used: a 0.10 USDC QA payment), verified with `node scripts/verify-receipt.mjs --chain hsk-testnet --tx <hash> --token <usdc-contract>`.

## Testnet USDC note

AgentSettle's first QA payment was "pending HashKey testnet USDC" — testnet USDC is issued through the HSP QA environment, not a public faucet. Until the gateway credentials arrive, the on-chain worked example uses native HSK on mainnet (real, verifiable) and the token path is exercised by contract address (any ERC-20 Transfer log decodes the same way).
