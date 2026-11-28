// smoke.mjs — 11 checks, mirroring the base verifier's 11/11 suite.
//
// Mandate checks are offline (no chain needed). Chain checks hit live
// HSK testnet + mainnet public RPCs (read-only, $0).
//
//   node test/smoke.mjs
// Exit 0 = all pass; 1 = any failure. Each check prints PASS/FAIL.

import { createMandate, verifyMandate, generateDemoKeypair } from '../scripts/mandate.mjs';
import { verify } from '../scripts/verify-receipt.mjs';
import { settleFlow, WORKED_EXAMPLE } from '../scripts/settle.mjs';

const PAYER = '0xed1aa191fd5715304d01d3aa4e2a0e78d4d69a25';
const PAYEE = '0x2dfa330d38450b7755e38475aee5426465e5b832';
const SYSTEM_TX = '0x74eb95f2e3a8fa3f482f99c9f984c28ffe460e7fc55c2ac50e6d841cdc127fbf';
const NO_SUCH_TX = '0x00000000000000000000000000000000000000000000000000000000deadbeef';

let passed = 0;
let failed = 0;
function check(name, ok, detail = '') {
  if (ok) { passed++; console.log(`PASS  ${name}`); }
  else { failed++; console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`); }
}

async function rpc(url, method, params = []) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}

const kp = generateDemoKeypair();
const base = {
  payerId: 'verifier-agent', payerAddress: PAYER,
  payeeId: 'receipt-agent', payeeAddress: PAYEE,
  amount: '14.28', token: 'native', chain: 'hsk',
  purpose: 'smoke test', maxPerTx: '50', maxPerDay: '200', validHours: 24,
};

// 1. Mandate create + verify round-trip.
const m = createMandate(base, kp.privateKeyHex);
check('1. mandate create + verify VALID', verifyMandate(m).valid);

// 2. Tampered mandate is INVALID.
const tampered = JSON.parse(JSON.stringify(m));
tampered.paymentTerms.amount = '999';
check('2. tampered mandate INVALID', !verifyMandate(tampered).valid);

// 3. Expired mandate is INVALID.
check('3. expired mandate INVALID', !verifyMandate(m, { at: '2027-01-01T00:00:00Z' }).valid);

// 4. Settlement amount != mandated amount is INVALID.
check('4. wrong settlement amount INVALID', !verifyMandate(m, { txAmount: '14.29' }).valid);

// 5. Signature from a different key is INVALID.
const other = generateDemoKeypair();
const forged = JSON.parse(JSON.stringify(m));
forged.signature.publicKey = other.publicKeyHex;
check('5. foreign-key signature INVALID', !verifyMandate(forged).valid);

// 6. Live: HSK testnet chainId is 133.
try {
  const id = await rpc('https://testnet.hsk.xyz', 'eth_chainId');
  check('6. HSK testnet chainId = 133', parseInt(id, 16) === 133, `got ${id}`);
} catch (e) { check('6. HSK testnet chainId = 133', false, e.message); }

// 7. Live: HSK mainnet chainId is 177.
try {
  const id = await rpc('https://mainnet.hsk.xyz', 'eth_chainId');
  check('7. HSK mainnet chainId = 177', parseInt(id, 16) === 177, `got ${id}`);
} catch (e) { check('7. HSK mainnet chainId = 177', false, e.message); }

// 8. Live: real 14.28 HSK mainnet payment CONFIRMED.
try {
  const r = await verify({
    chain: 'hsk', tx: WORKED_EXAMPLE.tx, from: PAYER, to: PAYEE,
    amount: '14.28', token: 'native', rpcs: [],
  });
  check('8. real 14.28 HSK payment CONFIRMED', r.verdict === 'CONFIRMED', r.verdict);
} catch (e) { check('8. real 14.28 HSK payment CONFIRMED', false, e.message); }

// 9. Live: system tx presented as a payment is CONTRADICTED.
try {
  const r = await verify({ chain: 'hsk', tx: SYSTEM_TX, to: PAYEE, amount: '1', token: 'native', rpcs: [] });
  check('9. system tx as fake receipt CONTRADICTED', r.verdict === 'CONTRADICTED', r.verdict);
} catch (e) { check('9. system tx as fake receipt CONTRADICTED', false, e.message); }

// 10. Live: nonexistent hash is CONTRADICTED (proven absent, not an error).
try {
  const r = await verify({ chain: 'hsk', tx: NO_SUCH_TX, to: PAYEE, amount: '1', token: 'native', rpcs: [] });
  check('10. nonexistent hash CONTRADICTED', r.verdict === 'CONTRADICTED', r.verdict);
} catch (e) { check('10. nonexistent hash CONTRADICTED', false, e.message); }

// 11. Full settle flow end-to-end: SETTLED.
try {
  const r = await settleFlow({ ...base, key: kp.privateKeyHex, tx: WORKED_EXAMPLE.tx, mandateOut: null });
  check('11. settle flow SETTLED (mandate VALID + tx CONFIRMED)', r.settled);
} catch (e) { check('11. settle flow SETTLED', false, e.message); }

console.log(`\n${passed}/11 passed, ${failed} failed.`);
process.exit(failed ? 1 : 0);
