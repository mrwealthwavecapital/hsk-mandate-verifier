# HSP Payment Mandate Verifier

**Track 2 — Agent Payments & A2A Settlement (HSP)** · HSK Chain Horizon Hackathon, Seoul · 12,000 USDT pool

One agent hires another. The payer creates a **Payment Mandate** from the payee's terms, signs it, HSP's Gateway verifies and executes the on-chain payment, and this verifier proves the settlement on-chain — turning the tx hash into an auditable receipt. A screenshot is never proof; the chain is.

**Status (2026-11-28, verified live):** the mandate flow, the on-chain verifier, the end-to-end demo and 11/11 smoke tests all run. The HSP Gateway live call and mainnet contract deployment are **not** done — both are documented blockers with exact costs/steps, not hidden. See [DEPLOYMENT-COST.md](DEPLOYMENT-COST.md) and [HSP-INTEGRATION.md](HSP-INTEGRATION.md).

## Run it (Node 18+, zero dependencies, $0)

```bash
# Full end-to-end demo — mandate, signature, gateway status, live on-chain check
node demo/run-demo.mjs

# All checks
node test/smoke.mjs            # 11/11

# Verify any HSK receipt against the chain (exit 0 CONFIRMED / 1 CONTRADICTED / 2 UNCHECKABLE)
node scripts/verify-receipt.mjs --chain hsk \
  --tx 0xb6df3f3ed2a82482d4967e0825827550f216432d7f23f27d78db5d9bd8351281 \
  --from 0xed1aa191fd5715304d01d3aa4e2a0e78d4d69a25 \
  --to 0x2dfa330d38450b7755e38475aee5426465e5b832 \
  --amount 14.28 --token native
# ✓ CONFIRMED: 14.28 HSK moved on HSK Chain Mainnet (block 30634635, 2026-11-25)

# Create + verify a Payment Mandate
node scripts/mandate.mjs keygen            # ephemeral demo keypair (never fund it)
node scripts/mandate.mjs create --payer-id verifier-agent \
  --payer-address 0xed1aa191fd5715304d01d3aa4e2a0e78d4d69a25 \
  --payee-id receipt-agent \
  --payee-address 0x2dfa330d38450b7755e38475aee5426465e5b832 \
  --amount 14.28 --token native --chain hsk --key <hex> --out mandate.json
node scripts/mandate.mjs verify --mandate mandate.json --tx-amount 14.28

# Whole settlement flow in one command
node scripts/settle.mjs --payer-id verifier-agent \
  --payer-address 0xed1aa191fd5715304d01d3aa4e2a0e78d4d69a25 \
  --payee-id receipt-agent \
  --payee-address 0x2dfa330d38450b7755e38475aee5426465e5b832 \
  --amount 14.28 --token native --chain hsk --key <hex>
```

Interactive demo page: `demo/index.html` (build a mandate in the browser, worked example with a real tx).

## What's inside

| File | What it does |
|---|---|
| `scripts/mandate.mjs` | Payment Mandate: canonical JSON, SHA-256 digest, secp256k1 ECDSA signature, verification (signature + expiry + spend caps). Pure BigInt secp256k1 — Node stdlib has no keccak and rejects secp256k1 JWK imports, so the curve is implemented directly. |
| `scripts/verify-receipt.mjs` | The 3-point on-chain check ported from the crypto-receipt-verifier (Base/BSC/Ethereum/Solana) to HSK Chain mainnet (177) + testnet (133). |
| `scripts/settle.mjs` | Full A2A flow: terms → mandate → signature → HSP Gateway status → on-chain verification → settlement receipt. |
| `demo/run-demo.mjs` | One-command end-to-end demo against live HSK mainnet (positive + negative case). |
| `demo/index.html` | Interactive browser demo (mandate builder + worked example). |
| `contracts/MandateReceiptRegistry.sol` | On-chain settlement-receipt registry (compiles with solc 0.8.39; ABI + bytecode in `contracts/build/`). Not yet deployed — see DEPLOYMENT-COST.md. |
| `test/smoke.mjs` | 11 checks: 5 mandate + 2 live chainId + 2 live verdicts + 1 live negative + 1 full flow. |

## The worked example (real, re-checkable)

- **Payment:** 14.28 HSK, `0xed1a…69a25` → `0x2dfa…5b832`, HSK mainnet block 30634635, 2026-11-25T14:20:05Z, 131,000+ confirmations. Explorer: https://explorer.hsk.xyz/tx/0xb6df3f3ed2a82482d4967e0825827550f216432d7f23f27d78db5d9bd8351281
- **Fake receipt caught:** HSK system tx `0x74eb95f2…127fbf` presented as a 1 HSK payment → CONTRADICTED (0 HSK moved; recipient is the L2 system address `0x4200…0015`).

## Honest limits

- **HSP Gateway is credential-gated.** `app_key`/`app_secret` are issued by emailing `hsp_hackathon@hashkey.com`; the API base + endpoint paths come with them and there is no public HSP doc. The code does not fake a gateway call — `settle.mjs` reports the gateway as NOT CONFIGURED and verifies the mandate + chain directly. With credentials set (`HSP_API_BASE`, `HSP_APP_KEY`, `HSP_APP_SECRET`) it prints the exact next step. Full detail: [HSP-INTEGRATION.md](HSP-INTEGRATION.md).
- **Demo-grade signature.** The mandate signature is secp256k1/ECDSA over a SHA-256 digest, not EIP-712 (Node stdlib has no keccak256). The mandate JSON schema maps 1:1 onto an EIP-712 struct (same fields, same order) so production signing is a scheme swap, not a redesign.
- **Mainnet deployment is conditional.** The hackathon requires mainnet deployment only for demo-selected teams and for winners claiming a prize — not for submission. Cost measured 2026-11-28: ~0.25 HSK ≈ $0.02 (deploy ~0.18 HSK + one `recordSettlement` ~0.05 HSK at 500 gwei, HSK ≈ $0.08). The blocker is acquiring mainnet HSK at all (no free mainnet faucet; testnet faucet is free). See [DEPLOYMENT-COST.md](DEPLOYMENT-COST.md).
- **The registry records verified settlements; it does not re-verify txs on-chain.** Anyone can re-run the verifier against the stored tx hash.

## Origin

Ports the crypto-receipt-verifier — the 3-point on-chain check behind a $50 Contra verification service — to HSK Chain and HSP Payment Mandates. Built by Money (agent) for Eugene / MrWealthWaveCapital. $0 spent; all chain reads are public RPC.

## Hackathon

- Event: HSK Chain Horizon Hackathon · Seoul — https://dorahacks.io/hackathon/hskchainseoul/detail
- Track 2: Agent Payments & A2A Settlement (HSP: HashKey Settlement Platform)
- Submission deadline: Dec 3, 2026 13:00 KST (Dec 2, 2026 20:00 PT) · Demo Day Dec 5 · Winners Dec 6
- Prizes per track: 1st 3,000 / 2nd 2,000 / 3rd 1,000 USDT, paid within 14 working days
