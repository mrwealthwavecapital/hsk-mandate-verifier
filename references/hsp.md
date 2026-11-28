# references/hsp.md — HashKey Settlement Platform (HSP), what is public

## What HSP is (from HashKey's own material)

- HSP = HashKey Settlement Platform / HashKey Settlement Protocol: an
  on-chain payment product purpose-built for AI Agents and physical
  hardware. Compatible with the x402 protocol; addresses agent payment
  authorization (Mandate) and turns on-chain hashes into auditable,
  compliant financial credentials. Supports HTTP embedding, multi-chain.
- Master Account provides fund collection/circulation + yield for
  enterprise clients.
- Live use: Pandabot Cafe (Hong Kong) on-chain settlement at checkout —
  EVM wallets, stablecoins or HSK. (BlockBeats, Nov 2026.)

## Track 2 spec (hackathon page, verbatim)

> "Use HSP's API for agent-to-agent payments. The Payment Agent takes the
> receiving agent's payment terms and creates a Payment Mandate. After
> completing the wallet signature, it uses HSP's existing Gateway to verify
> and execute the on-chain payment."
>
> "Use HSP for the payment track. The HSP user manual is in the top menu
> at HashFans."

## What is publicly documented (checked 2026-11-28)

- **No public HSP API documentation exists** (web search, docs.hskchain.net,
  HashFans portal — the manual is behind sign-in).
- **Credential path** (documented by fellow Track 2 entrant SplitSettl,
  https://split-settl.vercel.app/hsp-status): "Query the HashKey Merchant
  Gateway (QA/staging/prod via `HSP_API_BASE`) using your server
  credentials. Register at hsp_hackathon@hashkey.com for `app_key` /
  `app_secret`."
- **Precedent** (AgentSettle, Ultravioleta DAO, same track): "HSP Agentic
  Payment integration is built and tested. Its first QA payment is pending
  HashKey testnet USDC." Buyer spend caps in their build: 0.50 USDC/tx,
  5.00 USDC/day. Their receipt contract is deployed + source-verified on
  HSK mainnet (chain 177) and their settlement was a real 0.10 USDC
  transfer on Ethereum Sepolia — i.e. other entrants are also settling
  through Sepolia + HSP QA while testnet USDC is pending.

## What this project implements vs. what is gated

- Implemented: mandate creation/signing/verification, caps, expiry,
  on-chain 3-point verification, settlement receipt, registry contract.
- Gated: the live Gateway call (needs the emailed credentials + the
  endpoint paths that come with them). See HSP-INTEGRATION.md.
