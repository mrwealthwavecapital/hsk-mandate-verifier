// run-demo — the one-command end-to-end demo for the HSK Chain Horizon
// Hackathon, Track 2 (Agent Payments & A2A Settlement).
//
// Runs the whole flow against LIVE HSK Chain data:
//   1. creates + signs a Payment Mandate (ephemeral demo key, never funded)
//   2. verifies the mandate (signature, validity, caps)
//   3. states the HSP Gateway status honestly (not configured — see
//      HSP-INTEGRATION.md for the exact credential step)
//   4. verifies the REAL 14.28 HSK mainnet payment (block 30634635,
//      2026-11-25) against the mandate with the 3-point on-chain check
//   5. prints the settlement receipt
//
// Also runs the negative case: a system transaction presented as a 1 HSK
// payment is correctly CONTRADICTED.
//
//   node demo/run-demo.mjs
// Exit 0 = demo SETTLED (positive case confirmed, negative case rejected).

import { settleFlow, WORKED_EXAMPLE } from '../scripts/settle.mjs';
import { verify } from '../scripts/verify-receipt.mjs';
import { generateDemoKeypair } from '../scripts/mandate.mjs';

const SYSTEM_TX = '0x74eb95f2e3a8fa3f482f99c9f984c28ffe460e7fc55c2ac50e6d841cdc127fbf';

console.log('=== HSP Payment Mandate Verifier — end-to-end demo ===');
console.log('Track 2: Agent Payments & A2A Settlement (HSP)');
console.log('Chain: HSK Chain Mainnet (177) — live RPC https://mainnet.hsk.xyz');
console.log('');

const kp = generateDemoKeypair();
const r = await settleFlow({
  key: kp.privateKeyHex,
  payerId: 'verifier-agent',
  payerAddress: WORKED_EXAMPLE.from,
  payeeId: 'receipt-agent',
  payeeAddress: WORKED_EXAMPLE.to,
  amount: WORKED_EXAMPLE.amount,
  token: WORKED_EXAMPLE.token,
  chain: WORKED_EXAMPLE.chain,
  purpose: 'payment for receipt-verification service (demo)',
  maxPerTx: '50',
  maxPerDay: '200',
  validHours: 24,
  tx: WORKED_EXAMPLE.tx,
  mandateOut: null,
});

console.log('');
console.log('--- Negative case: a system tx presented as a 1 HSK payment ---');
const neg = await verify({
  chain: 'hsk',
  tx: SYSTEM_TX,
  to: WORKED_EXAMPLE.to,
  amount: '1',
  token: 'native',
  rpcs: [],
});
console.log(`System tx ${SYSTEM_TX.slice(0, 18)}… -> ${neg.verdict}: ${neg.message}`);
const negOk = neg.verdict === 'CONTRADICTED';

console.log('');
if (r.settled && negOk) {
  console.log('DEMO RESULT: PASS — mandate SETTLED on a real on-chain payment,');
  console.log('              and a fake receipt correctly CONTRADICTED.');
  process.exit(0);
}
console.log('DEMO RESULT: FAIL — positive settled=' + r.settled + ', negative rejected=' + negOk);
process.exit(1);
