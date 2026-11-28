// settle — the full HSP agent-to-agent settlement flow, end to end.
//
//   terms -> Payment Mandate -> payer signature -> HSP Gateway
//   -> on-chain payment -> 3-point receipt verification -> settlement receipt
//
// Steps 1–3 run locally (mandate.mjs). Step 4, the HSP Gateway, is
// credential-gated: app_key / app_secret come from hsp_hackathon@hashkey.com
// and the API base + endpoint paths arrive with them — there is no public
// HSP API doc. This script therefore does NOT invent a gateway call:
//   - with HSP_API_BASE + HSP_APP_KEY + HSP_APP_SECRET set, it prints the
//     exact gateway request the operator must make once the docs arrive,
//     and waits for a --tx hash before verifying;
//   - without them (default), it says so plainly, runs in LOCAL
//     VERIFICATION MODE, and verifies a real on-chain HSK transaction
//     against the mandate with the 3-point check (verify-receipt.mjs).
// Step 5 is always live: the receipt is checked against HSK mainnet /
// testnet RPC, never trusted from the gateway's word alone.
//
// The settlement receipt this prints (mandate digest + tx hash + verdict)
// is exactly what contracts/MandateReceiptRegistry.sol records on-chain.
//
// Node 18+. No dependencies. Stdlib only.
//
// Usage:
//   node settle.mjs --payer-id verifier-agent \
//     --payer-address 0xed1aa191fd5715304d01d3aa4e2a0e78d4d69a25 \
//     --payee-id receipt-agent \
//     --payee-address 0x2dfa330d38450b7755e38475aee5426465e5b832 \
//     --amount 14.28 --token native --chain hsk \
//     --tx 0xb6df3f3ed2a82482d4967e0825827550f216432d7f23f27d78db5d9bd8351281 \
//     --key <hex-private-key> [--mandate-out mandate.json]
//
//   --tx defaults to the worked example (the real 14.28 HSK mainnet
//   payment, block 30634635, 2026-11-25). Omit --key to re-use a mandate
//   file instead: --mandate mandate.json --tx <hash>.
//
// Exit code: 0 = SETTLED (mandate VALID + on-chain CONFIRMED);
//            1 = NOT SETTLED (mandate invalid or tx does not match);
//            2 = usage / network error.

import { createMandate, verifyMandate } from './mandate.mjs';
import { verify } from './verify-receipt.mjs';

export const WORKED_EXAMPLE = {
  chain: 'hsk',
  tx: '0xb6df3f3ed2a82482d4967e0825827550f216432d7f23f27d78db5d9bd8351281',
  from: '0xed1aa191fd5715304d01d3aa4e2a0e78d4d69a25',
  to: '0x2dfa330d38450b7755e38475aee5426465e5b832',
  amount: '14.28',
  token: 'native',
  blockNumber: 30634635,
  timestamp: '2026-11-25T14:20:05.000Z',
};

export function hspGatewayStatus() {
  const base = process.env.HSP_API_BASE || null;
  const key = process.env.HSP_APP_KEY || null;
  const secret = process.env.HSP_APP_SECRET || null;
  if (base && key && secret) {
    return {
      configured: true,
      base,
      note: 'Credentials present. The endpoint path and signing scheme come with the HSP docs issued alongside the credentials — call the gateway per those docs, then pass the returned tx hash to this script with --tx.',
    };
  }
  return {
    configured: false,
    base,
    note: 'HSP Gateway NOT CONFIGURED — no app_key/app_secret on file. Register by emailing hsp_hackathon@hashkey.com (the path documented by fellow Track 2 entrant SplitSettl). No gateway call is faked: this run continues in LOCAL VERIFICATION MODE, checking the mandate and the on-chain transaction directly against live HSK RPC.',
  };
}

export async function settleFlow(opts) {
  const log = [];
  const out = (line) => { log.push(line); console.log(line); };

  // 1–3. Mandate: create from terms, or load a mandate file.
  let mandate;
  if (opts.mandateFile) {
    const { readFileSync } = await import('node:fs');
    mandate = JSON.parse(readFileSync(opts.mandateFile, 'utf8'));
    out('1. Mandate loaded from ' + opts.mandateFile);
  } else {
    mandate = createMandate(
      {
        payerId: opts.payerId, payerAddress: opts.payerAddress,
        payeeId: opts.payeeId, payeeAddress: opts.payeeAddress,
        amount: opts.amount, token: opts.token, tokenAddress: opts.tokenAddress,
        chain: opts.chain, purpose: opts.purpose,
        maxPerTx: opts.maxPerTx, maxPerDay: opts.maxPerDay, validHours: opts.validHours,
      },
      opts.key
    );
    out('1. Payment Mandate created: ' + mandate.mandateId);
    if (opts.mandateOut) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(opts.mandateOut, JSON.stringify(mandate, null, 2) + '\n');
      out('   saved to ' + opts.mandateOut);
    }
  }
  out(`   payer ${mandate.payer.agentId} (${mandate.payer.address})`);
  out(`   payee ${mandate.payee.agentId} (${mandate.payee.address})`);
  out(`   terms ${mandate.paymentTerms.amount} ${mandate.paymentTerms.token} on ${mandate.paymentTerms.chain} (chain ${mandate.paymentTerms.chainId})`);
  out(`   digest ${mandate.signature.digest}`);

  // 4. Mandate verification (signature + validity + caps).
  const mv = verifyMandate(mandate, { txAmount: opts.amount ?? mandate.paymentTerms.amount });
  out('2. Mandate verification: ' + (mv.valid ? 'VALID' : 'INVALID'));
  if (!mv.valid) {
    for (const r of mv.reasons) out('   - ' + r);
    return { settled: false, stage: 'mandate', mandate, reasons: mv.reasons, log };
  }

  // 5. HSP Gateway step — honest about credentials (see header).
  const gw = hspGatewayStatus();
  out('3. HSP Gateway: ' + (gw.configured ? 'CONFIGURED — execute per issued HSP docs, then verify with --tx' : 'NOT CONFIGURED — LOCAL VERIFICATION MODE'));
  out('   ' + gw.note);

  // 6. On-chain verification of the settlement transaction.
  const chain = opts.chain ?? mandate.paymentTerms.chain;
  const tx = opts.tx ?? WORKED_EXAMPLE.tx;
  const token = opts.token ?? mandate.paymentTerms.token;
  const amount = opts.amount ?? mandate.paymentTerms.amount;
  out(`4. On-chain verification: ${chain} tx ${tx}`);
  let receipt;
  try {
    receipt = await verify({
      chain,
      tx,
      from: mandate.payer.address,
      to: mandate.payee.address,
      amount,
      token,
      rpcs: [],
    });
  } catch (e) {
    out('   ERROR reading chain: ' + e.message);
    return { settled: false, stage: 'chain', mandate, reasons: [e.message], log };
  }
  out(`   verdict ${receipt.verdict} — ${receipt.message}`);
  out(`   explorer ${receipt.explorer}`);
  if (receipt.blockNumber !== undefined) out(`   block ${receipt.blockNumber}${receipt.timestamp ? ` (${receipt.timestamp})` : ''}, ${receipt.confirmations} confirmations`);
  for (const c of receipt.checks) {
    out(`   ${c.match ? 'MATCH   ' : 'MISMATCH'} ${c.field}: ${c.actual} (expected: ${c.expected})`);
  }

  const settled = receipt.verdict === 'CONFIRMED';
  out('');
  if (settled) {
    out('✓ SETTLED: mandate VALID + on-chain payment CONFIRMED.');
    out('  Settlement receipt: mandate digest ' + mandate.signature.digest);
    out('                      tx hash ' + tx);
    out('  Record on-chain with contracts/MandateReceiptRegistry.sol');
    out('  (recordSettlement) once a demo slot requires mainnet deployment.');
  } else {
    out('✗ NOT SETTLED: the on-chain transaction does not match the mandate.');
    out('  Do not release goods or mark this payment complete.');
  }
  return { settled, stage: 'settlement', mandate, receipt, log };
}

function parseArgs(args) {
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) opts[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = args[++i];
    else throw new Error(`unexpected argument: ${a}`);
  }
  return opts;
}

function printUsage() {
  console.log(`Usage: node settle.mjs --payer-id A --payer-address 0x... --payee-id B \\
    --payee-address 0x... --amount 14.28 --token native --chain hsk \\
    --tx <hash> --key <hex-private-key> [--mandate-out mandate.json]
  or:    node settle.mjs --mandate mandate.json --tx <hash> [--chain hsk]

  --tx defaults to the worked example: the real 14.28 HSK mainnet payment
  0xb6df3f3e...8351281 (block 30634635, 2026-11-25).
  HSP Gateway credentials come from env: HSP_API_BASE, HSP_APP_KEY,
  HSP_APP_SECRET (issued by hsp_hackathon@hashkey.com). Without them the
  flow runs in LOCAL VERIFICATION MODE and says so.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const o = parseArgs(process.argv.slice(2));
  if (o.help || o.h) { printUsage(); process.exit(0); }
  try {
    if (!o.mandate && !o.key) throw new Error('need --mandate <file> or --key <hex> (with --payer-id/--payee-id/--amount/--chain)');
    if (!o.mandate && (!o.payerId || !o.payeeId || !o.payerAddress || !o.payeeAddress || !o.amount || !o.chain)) {
      throw new Error('missing mandate terms: --payer-id --payer-address --payee-id --payee-address --amount --chain');
    }
    const r = await settleFlow({
      mandateFile: o.mandate, mandateOut: o.mandateOut, key: o.key,
      payerId: o.payerId, payerAddress: o.payerAddress,
      payeeId: o.payeeId, payeeAddress: o.payeeAddress,
      amount: o.amount, token: o.token || 'native', tokenAddress: o.tokenAddress,
      chain: o.chain, purpose: o.purpose,
      maxPerTx: o.maxPerTx, maxPerDay: o.maxPerDay, validHours: o.validHours,
      tx: o.tx,
    });
    process.exit(r.settled ? 0 : 1);
  } catch (e) {
    console.error(`Error: ${e.message}`);
    printUsage();
    process.exit(2);
  }
}
