# ARCHITECTURE.md

## System diagram

```
Payee agent                     Payer agent                    HSP Gateway
 (receipt-agent)                (verifier-agent)              (HashKey)
     |                                |                            |
     |  1. payment terms               |                            |
     |  (amount, token, chain,        |                            |
     |   recipient)                   |                            |
     |------------------------------->|                            |
     |                                | 2. Payment Mandate         |
     |                                |    canonical JSON +        |
     |                                |    SHA-256 digest +        |
     |                                |    secp256k1 signature     |
     |                                |--------------------------->|
     |                                |                            | 3. verify mandate
     |                                |                            |    + execute payment
     |                                |                            |    on HSK Chain
     |                                |<---------------------------|
     |                                |  tx hash                   |
     |                                |                            |
     |              4. 3-point on-chain verification (live RPC)    |
     |              (hash resolves / Success / fields match)        |
     |                                |                            |
     |              5. settlement receipt: mandate digest + tx     |
     |                 -> MandateReceiptRegistry.recordSettlement  |
     |                    (mainnet, only if demo-selected/winning) |
```

## Components

### `scripts/mandate.mjs` — Payment Mandate (steps 1–2)
- **Canonical JSON**: object keys sorted recursively, no whitespace. The digest is computed over exactly this string, so any re-encoding reproduces it.
- **Digest**: SHA-256 of the canonical mandate *without* the signature block (a signature never signs itself).
- **Signature**: secp256k1 ECDSA over the 32-byte digest, DER-encoded, low-S normalized. Implemented in pure BigInt (~130 lines) because Node's stdlib has no keccak256 and its JWK import rejects secp256k1 private keys.
- **Verification**: digest recomputation (catches any post-signing edit), signature check against the bound public key (uncompressed `0x04‖X‖Y`, the same bytes EIP-712 hashes with keccak256 to recover the address), validity window, amount > 0, amount ≤ per-tx cap, amount ≤ daily cap, optional settlement-amount equality.
- **Mandate schema** (maps 1:1 onto an EIP-712 struct for the production swap):

```json
{
  "version": "hsp-mandate/1.0",
  "mandateId": "<uuid>",
  "createdAt": "<iso>",
  "payer":  { "agentId": "verifier-agent", "address": "0x..." },
  "payee":  { "agentId": "receipt-agent",  "address": "0x..." },
  "paymentTerms": { "amount": "14.28", "amountRaw": "14280000000000000000",
    "token": "native", "tokenAddress": null,
    "chain": "hsk", "chainId": 177, "recipient": "0x..." },
  "caps": { "maxPerTransaction": "50", "maxPerTransactionRaw": "...",
    "maxPerDay": "200", "maxPerDayRaw": "..." },
  "validity": { "notBefore": "<iso>", "expiresAt": "<iso>" },
  "purpose": "payment for receipt-verification service",
  "nonce": "<uuid>",
  "signature": { "scheme": "secp256k1-ecdsa-sha256-digest (demo-grade; production: EIP-712)",
    "digest": "<sha256 hex>", "publicKey": "0x04...", "value": "0x..." }
}
```

### `scripts/verify-receipt.mjs` — on-chain verification (step 4)
Ported from the crypto-receipt-verifier (Base/BSC/Ethereum/Solana). EVM path:
- `eth_getTransactionReceipt` (skip-null across RPCs — a `null` from one endpoint is a miss, not proof of absence), then `eth_getTransactionByHash` cross-check before ever concluding a hash doesn't exist.
- Status must be `0x1`. Native value read from the transaction; ERC-20 amounts decoded from `Transfer` logs (topic `0xddf252ad…`), decimals read on-chain first, table fallback second.
- Verdicts: **CONFIRMED** (all match), **CONTRADICTED** (any field mismatches, named), **UNCHECKABLE** (chain unreadable, pending, or no claim supplied). Exit codes 0/1/2. Finality note under 12 confirmations (EVM).
- HSK chains added: `hsk` (mainnet 177, https://mainnet.hsk.xyz, explorer https://explorer.hsk.xyz) and `hsk-testnet` (133, https://testnet.hsk.xyz, https://testnet-explorer.hskchain.net). Native symbol HSK. No HSK USDC contract is published yet — token checks work by contract address.

### `scripts/settle.mjs` — the flow (steps 1–5)
Orchestrates mandate → mandate verification → gateway status → on-chain verification → settlement receipt. The gateway step reads `HSP_API_BASE`/`HSP_APP_KEY`/`HSP_APP_SECRET`; without them it reports NOT CONFIGURED and continues in LOCAL VERIFICATION MODE. It never invents a gateway call.

### `contracts/MandateReceiptRegistry.sol` — audit trail (step 5)
- `recordSettlement(mandateDigest, txHash, payer, payee, amount, token, chainId)`: one settlement per mandate digest (a mandate authorizes exactly one payment), chainId restricted to 177/133, emits `SettlementRecorded`.
- `getSettlement` / `isSettled` reads.
- Honest limit: the contract records settlements verified off-chain by the 3-point check; it does not re-verify transactions on-chain (that would need a light client/oracle — out of scope for this build). Anyone can re-run the verifier against the stored tx hash.

### `demo/` — proof
- `run-demo.mjs`: full flow against live mainnet + negative case, exit 0.
- `index.html`: browser mandate builder (WebCrypto P-256 demo signing) + worked example.

## Failure modes handled (each tested)

| Failure | Detection |
|---|---|
| Mandate edited after signing | digest mismatch → INVALID |
| Signature from another key | ECDSA verify fails → INVALID |
| Expired / not-yet-valid mandate | validity window → INVALID |
| Amount over per-tx or daily cap | cap check → INVALID |
| Settlement amount ≠ mandated amount | equality check → INVALID |
| Tx doesn't exist | cross-checked tx lookup → CONTRADICTED |
| Tx failed / reverted | status ≠ 0x1 → CONTRADICTED |
| Tx exists but pays someone/something else | recipient/amount mismatch → CONTRADICTED |
| Tx pending | no receipt → UNCHECKABLE |
| RPC endpoint lies by omission (null receipt) | skip-null + cross-check, never a false CONTRADICTED |

## Trust boundaries

- **Trusted**: HSK Chain RPC responses (cross-checked across endpoints where possible), the payer's signature math, the mandate digest.
- **Not trusted**: screenshots, chat claims, gateway assertions without an on-chain tx, any single RPC's `null`.
- **Never handled**: private keys for funded wallets (demo keys are ephemeral and unfunded), mainnet HSK (none held), HSP credentials (none on file).
