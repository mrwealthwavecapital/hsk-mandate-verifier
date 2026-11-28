# references/chains.md — HSK Chain network data (verified live 2026-11-28)

All values below were read from the chains' own public RPCs on 2026-11-28
(`eth_chainId`, `eth_blockNumber`, `eth_gasPrice`). Re-check gas price at
deploy time — it moves.

## HSK Chain Mainnet

| Field | Value |
|---|---|
| Chain ID | 177 (0xb1) |
| RPC | https://mainnet.hsk.xyz |
| Explorer | https://explorer.hsk.xyz (tx: https://explorer.hsk.xyz/tx/0x…) |
| Currency | HSK (native, gas token) |
| Block at check | 30,766,121 (2026-11-28 ~15:30 PT) |
| Gas price at check | 500 gwei (0x746a61ca40) |
| HSK price at check | ≈ $0.08 (Coinbase $0.081 / Bybit $0.0805 / MEXC $0.0799) |

Real value-transfer tx used as the worked example:
`0xb6df3f3ed2a82482d4967e0825827550f216432d7f23f27d78db5d9bd8351281`
— 14.28 HSK, `0xed1a…69a25` → `0x2dfa…5b832`, block 30634635, 2026-11-25T14:20:05Z.
Found by sampling mainnet blocks back ~131,500 blocks: the chain is very
quiet — most blocks contain only OP-Stack system transactions
(`0xdead…0001` → `0x4200…0015`, the L2 system addresses) with 0 value.
User value transfers are rare; this tx is one of the few real ones.

Fake-receipt example (system tx, 0 HSK moved):
`0x74eb95f2e3a8fa3f482f99c9f984c28ffe460e7fc55c2ac50e6d841cdc127fbf`
— block 30766129, 2026-11-28T15:23:13Z, status Success, value 0.

## HSK Chain Testnet

| Field | Value |
|---|---|
| Chain ID | 133 (0x85) |
| RPC | https://testnet.hsk.xyz |
| Explorer | https://testnet-explorer.hskchain.net |
| Currency | HSK (testnet, free from faucet) |
| Faucet | https://faucet.hsk.xyz (free test HSK; wallet connect) |
| Block at check | 36,346,341 (2026-11-28 ~15:30 PT) |
| Gas price at check | 1 gwei (0x3baa0c40) |
| Bridge | Sepolia ETH → testnet HSK via the HSK testnet bridge (docs.hskchain.net) |

Testnet activity is also very low: no value transfers in the last 120
blocks at check time (only system/contract-creation txs).

## How the verifier uses these

`scripts/verify-receipt.mjs` adds `hsk` and `hsk-testnet` to the chain
table (EVM JSON-RPC, same code path as Base/BSC/Ethereum). Native
transfers use the `HSK` symbol; token transfers decode ERC-20 `Transfer`
logs by contract address — no HSK USDC contract is published in the docs
yet, so there is no hardcoded USDC entry for HSK chains.
