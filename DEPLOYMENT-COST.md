# DEPLOYMENT-COST.md — what "HSK mainnet deployment mandatory" actually costs

Measured live on 2026-11-28. Read-only RPC calls; $0 spent.

## The rule, exactly as written

From the hackathon page (https://dorahacks.io/hackathon/hskchainseoul/detail):

- "Winning teams must deploy their projects on HSK Chain mainnet to claim a prize."
- "Teams selected for the demo must deploy their smart contracts to HSK Chain Mainnet."

**Submission itself does NOT require mainnet deployment.** Deployment becomes mandatory only if (a) the project is selected for Demo Day (announced Dec 4, 2026) or (b) it wins and claims a prize. Building, testing and submitting on testnet + read-only mainnet verification is the correct $0 path right now.

## Measured numbers (2026-11-28)

| Item | Value | Source |
|---|---|---|
| HSK mainnet chainId | 177 (0xb1) | `eth_chainId` on https://mainnet.hsk.xyz |
| HSK testnet chainId | 133 (0x85) | `eth_chainId` on https://testnet.hsk.xyz |
| Mainnet gas price | **500 gwei** (0x746a61ca40) | `eth_gasPrice`, mainnet |
| Testnet gas price | 1 gwei (0x3baa0c40) | `eth_gasPrice`, testnet |
| HSK price | **≈ $0.08** | Coinbase $0.081 / Bybit $0.0805 / MEXC $0.0799, Nov 28 |
| Registry bytecode | 1,827 bytes | solc 0.8.39, `--optimize` |
| Deploy gas (rough) | ~365,400 gas (200 gas/byte creation) | bytecode size × 200 |
| **Deploy cost** | **≈ 0.183 HSK ≈ $0.015** | 365,400 × 500 gwei |
| `recordSettlement` call | ~100,000 gas ≈ **0.05 HSK ≈ $0.004** | estimate |
| **Total to be demo-ready** | **≈ 0.25 HSK ≈ $0.02** | deploy + one settlement record |

Gas price fluctuates; re-check `eth_gasPrice` at deploy time. Even at 5× the measured price the total stays under $0.10.

## The actual blocker

The cost is trivial — **acquiring mainnet HSK is the blocker, not the amount**:

- There is **no free HSK mainnet faucet**. The free faucet (https://faucet.hsk.xyz) issues **testnet** HSK only.
- Mainnet HSK must be bought on an exchange (HTX, MEXC, KuCoin, Gate.io, Kraken list HSK/USDT or HSK/USD) and withdrawn to the deployer wallet — a purchase, barred by the $0-spend rule.
- Testnet deployment is free end-to-end: faucet HSK → deploy the same contract to chain 133 → `recordSettlement` with `chainId: 133`. The contract accepts both chains.

## What happens if the project is demo-selected (Dec 4) or wins (Dec 6)

1. Acquire ~1 HSK mainnet (≈ $0.08, covers deploy + several settlement records with wide margin). Options in order: (a) ask the organizers — the hackathon states "The organizer and its partners will never charge a fee" and offers "Technical development assistance from HSK Chain engineers" to winning teams; a gas grant for the mandatory deploy is a reasonable ask; (b) Eugene funds ~$0.10 of HSK (his call, not the agent's — $0 rule); (c) bridge Sepolia ETH → HSK testnet is free but does not help mainnet.
2. Deploy with forge (see `contracts/deploy.md`): `forge create --rpc-url https://mainnet.hsk.xyz --chain-id 177`.
3. Record the worked-example settlement: `recordSettlement(mandateDigest, txHash, payer, payee, 14.28 HSK in wei, 0x0, 177)`.
4. Link the deployed contract address in the DoraHacks submission.

## Testnet path (free, available now)

1. Get testnet HSK from https://faucet.hsk.xyz (wallet connect; free).
2. `forge create --rpc-url https://testnet.hsk.xyz --chain-id 133 contracts/MandateReceiptRegistry.sol:MandateReceiptRegistry`
3. Verify the contract reads back via `cast call` / the testnet explorer.

Note: the faucet step needs a wallet-connected browser session, so it is listed here as a manual step, not claimed as done.
