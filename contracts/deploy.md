# contracts/deploy.md

## Compile (done, verified)

```bash
cd contracts
npx -y solc --bin --abi --optimize -o build MandateReceiptRegistry.sol
# solc 0.8.39 — bytecode 1,827 bytes, ABI in build/
```

## Deploy — testnet (free, faucet HSK)

Needs a wallet funded from the free testnet faucet (https://faucet.hsk.xyz)
and `forge` (Foundry) or Remix. With forge:

```bash
forge create --rpc-url https://testnet.hsk.xyz --chain-id 133 \
  --private-key <TESTNET-ONLY-KEY> \
  contracts/MandateReceiptRegistry.sol:MandateReceiptRegistry
```

Then record the worked-example shape on testnet (chainId 133):

```bash
cast send <DEPLOYED_ADDRESS> \
  "recordSettlement(bytes32,bytes32,address,address,uint256,address,uint256)" \
  <mandateDigest> <txHash> <payer> <payee> <amountWei> 0x0000000000000000000000000000000000000000 133 \
  --rpc-url https://testnet.hsk.xyz --chain-id 133 --private-key <TESTNET-ONLY-KEY>
```

## Deploy — mainnet (only if demo-selected or winning)

Same commands with `--rpc-url https://mainnet.hsk.xyz --chain-id 177`.
Cost measured 2026-11-28: ~0.183 HSK deploy + ~0.05 HSK per
`recordSettlement` at 500 gwei (HSK ≈ $0.08) — total ≈ 0.25 HSK ≈ $0.02.
See DEPLOYMENT-COST.md. The blocker is acquiring mainnet HSK (no free
faucet; buy on an exchange or ask the organizers for a gas grant), not the
amount.

## After deploy

1. Verify the contract on the explorer (https://explorer.hsk.xyz for
   mainnet, https://testnet-explorer.hskchain.net for testnet).
2. Record the deployment address in SUBMISSION.md and the DoraHacks form.
3. Record one real settlement with `recordSettlement` and link the tx.
