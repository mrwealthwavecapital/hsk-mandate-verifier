// hsp-mandate — HSP Payment Mandate: create and verify agent-to-agent
// payment authorizations for HSK Chain (HashKey Settlement Platform).
//
// The HSP flow (per the HSK Chain Horizon Hackathon Track 2 spec):
//   1. the receiving agent publishes its payment terms;
//   2. the paying agent creates a Payment Mandate from those terms;
//   3. the payer signs the mandate with its wallet key;
//   4. HSP's Gateway verifies the mandate and executes the on-chain
//      payment;
//   5. the settlement is verified on-chain (see verify-receipt.mjs) and
//      the mandate digest + tx hash become an auditable receipt
//      (see contracts/MandateReceiptRegistry.sol).
//
// This module implements steps 1–3 and the mandate half of step 4:
// canonical mandate JSON, a SHA-256 digest, a secp256k1 ECDSA signature
// over that digest, and verification (signature + expiry + spend caps).
//
// HONEST LIMITS — read before presenting this as production HSP:
//  - The live HSP Merchant Gateway is credential-gated: app_key /
//    app_secret are issued by emailing hsp_hackathon@hashkey.com, and the
//    API base URL + endpoint paths come with those credentials. There is
//    no public HSP API doc. This code therefore does NOT call the gateway:
//    settle.mjs runs the mandate + on-chain verification against live HSK
//    RPC and prints the exact gateway-registration step instead.
//  - Signing here is demo-grade: Node's stdlib has no keccak256, so the
//    mandate binds the payer's raw secp256k1 public key (hex) rather than
//    an Ethereum address recovered via EIP-712. Production HSP mandates
//    use EIP-712 typed-data signing; the mandate JSON schema below is
//    designed to map 1:1 onto an EIP-712 struct (same field names and
//    order) so the upgrade is a signature-scheme swap, not a redesign.
//  - A mandate authorizes a payment; it does not move funds. Only the
//    on-chain transaction (checked by verify-receipt.mjs) proves payment.
//
// Node 18+ (global crypto, BigInt). No dependencies. Stdlib only.
//
// Usage:
//   node mandate.mjs keygen
//     -> prints an ephemeral demo keypair (NEVER fund it, NEVER reuse it)
//   node mandate.mjs create --payer-id agent-a --payer-address 0x... \
//     --payee-id agent-b --payee-address 0x... --amount 14.28 \
//     --token native --chain hsk --purpose "receipt-verification fee" \
//     --max-per-tx 50 --max-per-day 200 --valid-hours 24 \
//     --key <hex-private-key | @keyfile.json> [--out mandate.json]
//   node mandate.mjs verify --mandate mandate.json [--at 2026-11-28T15:00:00Z]
//   node mandate.mjs verify --mandate mandate.json --tx-amount 14.28
//     (also checks the settled amount against the mandate's caps)
//
// Exit code: 0 = mandate VALID (or create OK); 1 = INVALID; 2 = usage error.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

export const MANDATE_VERSION = 'hsp-mandate/1.0';
export const CHAINS = {
  'hsk-testnet': { chainId: 133, label: 'HSK Chain Testnet', native: 'HSK' },
  hsk: { chainId: 177, label: 'HSK Chain Mainnet', native: 'HSK' },
};

function canonical(value) {
  // Deterministic JSON: object keys sorted recursively, no whitespace.
  // The digest is computed over exactly this string, so any re-encoding
  // of the same mandate reproduces the same digest.
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  return (
    '{' +
    Object.keys(value)
      .sort()
      .map((k) => JSON.stringify(k) + ':' + canonical(value[k]))
      .join(',') +
    '}'
  );
}

export function mandateDigest(mandate) {
  // Digest covers the mandate WITHOUT its signature block, so a signature
  // never signs itself.
  const { signature, ...unsigned } = mandate;
  return createHash('sha256').update(canonical(unsigned), 'utf8').digest('hex');
}

// ------------------------------------------------------------------
// secp256k1, pure BigInt (Node stdlib has no keccak and its JWK import
// rejects secp256k1 private keys, so signing is implemented directly).
// Standard ECDSA over the curve: sign/verify a 32-byte digest.
// ------------------------------------------------------------------
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const G = {
  x: 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n,
  y: 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n,
};

function mod(a, m = P) {
  const r = a % m;
  return r >= 0n ? r : r + m;
}
function modInv(a, m = P) {
  // Extended Euclidean algorithm.
  let [oldR, r] = [mod(a, m), m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  return mod(oldS, m);
}
function pointAdd(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.x === b.x && mod(a.y + b.y) === 0n) return null; // point at infinity
  let m;
  if (a.x === b.x && a.y === b.y) {
    m = mod((3n * a.x * a.x) * modInv(mod(2n * a.y)));
  } else {
    m = mod((b.y - a.y) * modInv(mod(b.x - a.x)));
  }
  const x = mod(m * m - a.x - b.x);
  const y = mod(m * (a.x - x) - a.y);
  return { x, y };
}
function pointMul(k, point = G) {
  let result = null;
  let addend = point;
  let n = k;
  while (n > 0n) {
    if (n & 1n) result = pointAdd(result, addend);
    addend = pointAdd(addend, addend);
    n >>= 1n;
  }
  return result;
}
function bytes32(n) {
  return n.toString(16).padStart(64, '0');
}
function derEncode(r, s) {
  const enc = (x) => {
    let h = bytes32(x);
    if (parseInt(h.slice(0, 2), 16) >= 0x80) h = '00' + h;
    while (h.startsWith('00') && parseInt(h.slice(2, 4), 16) < 0x80) h = h.slice(2);
    return '02' + (h.length / 2).toString(16).padStart(2, '0') + h;
  };
  const body = enc(r) + enc(s);
  return '30' + (body.length / 2).toString(16).padStart(2, '0') + body;
}
function derDecode(hex) {
  const b = Buffer.from(hex.replace(/^0x/, ''), 'hex');
  if (b[0] !== 0x30) throw new Error('not a DER signature');
  let off = 2;
  if (b[1] & 0x80) off += b[1] & 0x7f; // long-form length (never in practice here)
  if (b[off] !== 0x02) throw new Error('DER: expected INTEGER for r');
  const rLen = b[off + 1];
  const r = BigInt('0x' + b.subarray(off + 2, off + 2 + rLen).toString('hex'));
  off += 2 + rLen;
  if (b[off] !== 0x02) throw new Error('DER: expected INTEGER for s');
  const sLen = b[off + 1];
  const s = BigInt('0x' + b.subarray(off + 2, off + 2 + sLen).toString('hex'));
  return { r, s };
}
function publicKeyFromPrivateHex(hex) {
  const clean = String(hex).replace(/^0x/, '').trim();
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error('private key must be 32 bytes hex (64 hex chars, optional 0x prefix)');
  }
  const d = BigInt('0x' + clean);
  if (d <= 0n || d >= N) throw new Error('private key out of range');
  const q = pointMul(d);
  return {
    privateKeyHex: clean.toLowerCase(),
    publicKeyHex: '0x04' + bytes32(q.x) + bytes32(q.y),
    _d: d,
    _q: q,
  };
}
function signDigest(digestHex, privateKeyHex) {
  const { _d: d } = publicKeyFromPrivateHex(privateKeyHex);
  const z = BigInt('0x' + digestHex);
  // Random k (not RFC 6979 — a fresh ephemeral signature per mandate is
  // fine; the mandate carries a nonce and the key is demo-grade).
  let r = 0n;
  let s = 0n;
  while (r === 0n || s === 0n) {
    const k = mod(BigInt('0x' + randomBytes(32).toString('hex')), N - 1n) + 1n;
    const R = pointMul(k);
    r = mod(R.x, N);
    s = mod(modInv(k, N) * (z + r * d), N);
    // Low-S normalization (Bitcoin-style): malleability guard.
    if (s > N / 2n) s = N - s;
  }
  return derEncode(r, s);
}
function verifyDigest(digestHex, publicKeyHex, sigHex) {
  try {
    const clean = String(publicKeyHex).replace(/^0x/, '');
    if (!clean.startsWith('04') || clean.length !== 130) return false;
    const q = { x: BigInt('0x' + clean.slice(2, 66)), y: BigInt('0x' + clean.slice(66)) };
    // Point must be on the curve.
    if (mod(q.y * q.y) !== mod(q.x * q.x * q.x + 7n)) return false;
    const { r, s } = derDecode(sigHex);
    if (r <= 0n || r >= N || s <= 0n || s >= N) return false;
    const z = BigInt('0x' + digestHex);
    const w = modInv(s, N);
    const u1 = mod(z * w, N);
    const u2 = mod(r * w, N);
    const point = pointAdd(pointMul(u1), pointMul(u2, q));
    if (!point) return false;
    return mod(point.x, N) === r;
  } catch {
    return false;
  }
}


function isEvmAddress(a) {
  return typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a.trim());
}

function parseAmountToRaw(amountStr, decimals = 18) {
  const clean = String(amountStr).replace(/,/g, '').trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error(`not an amount: ${amountStr}`);
  const [whole, frac = ''] = clean.split('.');
  const fracPadded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fracPadded || '0');
}

export function generateDemoKeypair() {
  const privateKeyHex = randomBytes(32).toString('hex');
  const { publicKeyHex } = publicKeyFromPrivateHex(privateKeyHex);
  return { privateKeyHex, publicKeyHex };
}

export function createMandate(terms, keyHex) {
  const chain = CHAINS[terms.chain];
  if (!chain) throw new Error(`unknown chain: ${terms.chain} (use hsk-testnet or hsk)`);
  if (!isEvmAddress(terms.payerAddress)) throw new Error(`--payer-address is not an address: ${terms.payerAddress}`);
  if (!isEvmAddress(terms.payeeAddress)) throw new Error(`--payee-address is not an address: ${terms.payeeAddress}`);
  if (!terms.payerId || !terms.payeeId) throw new Error('payer and payee agent ids are required');
  const amountRaw = parseAmountToRaw(terms.amount);
  const maxPerTxRaw = parseAmountToRaw(terms.maxPerTx ?? terms.amount);
  const maxPerDayRaw = parseAmountToRaw(terms.maxPerDay ?? terms.amount);
  if (amountRaw <= 0n) throw new Error('amount must be > 0');
  if (amountRaw > maxPerTxRaw) throw new Error('amount exceeds max-per-transaction cap');
  if (amountRaw > maxPerDayRaw) throw new Error('amount exceeds max-per-day cap');

  const now = new Date();
  const validHours = Number(terms.validHours ?? 24);
  if (!Number.isFinite(validHours) || validHours <= 0) throw new Error('--valid-hours must be > 0');
  const expiresAt = new Date(now.getTime() + validHours * 3600_000);

  const { publicKeyHex } = publicKeyFromPrivateHex(keyHex);

  const mandate = {
    version: MANDATE_VERSION,
    mandateId: randomUUID(),
    createdAt: now.toISOString(),
    payer: { agentId: terms.payerId, address: terms.payerAddress.toLowerCase() },
    payee: { agentId: terms.payeeId, address: terms.payeeAddress.toLowerCase() },
    paymentTerms: {
      amount: String(terms.amount),
      amountRaw: amountRaw.toString(),
      token: terms.token || 'native',
      tokenAddress: terms.tokenAddress ? terms.tokenAddress.toLowerCase() : null,
      chain: terms.chain,
      chainId: chain.chainId,
      recipient: terms.payeeAddress.toLowerCase(),
    },
    caps: {
      maxPerTransaction: String(terms.maxPerTx ?? terms.amount),
      maxPerTransactionRaw: maxPerTxRaw.toString(),
      maxPerDay: String(terms.maxPerDay ?? terms.amount),
      maxPerDayRaw: maxPerDayRaw.toString(),
    },
    validity: { notBefore: now.toISOString(), expiresAt: expiresAt.toISOString() },
    purpose: terms.purpose || 'agent-to-agent payment',
    nonce: randomUUID(),
  };
  const digest = mandateDigest(mandate);
  const sigHex = signDigest(digest, keyHex);
  mandate.signature = {
    scheme: 'secp256k1-ecdsa-sha256-digest (demo-grade; production: EIP-712)',
    digest,
    publicKey: publicKeyHex,
    value: '0x' + sigHex,
  };
  return mandate;
}

export function verifyMandate(mandate, opts = {}) {
  const reasons = [];
  const add = (ok, reason) => {
    if (!ok) reasons.push(reason);
  };
  const now = opts.at ? new Date(opts.at) : new Date();

  if (!mandate || typeof mandate !== 'object') return { valid: false, reasons: ['mandate is not an object'] };
  add(mandate.version === MANDATE_VERSION, `version must be ${MANDATE_VERSION}`);
  const chain = CHAINS[mandate.paymentTerms?.chain];
  add(!!chain, `unknown chain: ${mandate.paymentTerms?.chain}`);
  if (chain) add(mandate.paymentTerms.chainId === chain.chainId, 'chainId does not match chain');
  add(isEvmAddress(mandate.payer?.address), 'payer address malformed');
  add(isEvmAddress(mandate.payee?.address), 'payee address malformed');
  add(
    mandate.paymentTerms?.recipient?.toLowerCase() === mandate.payee?.address?.toLowerCase(),
    'paymentTerms.recipient does not match payee address'
  );

  // Signature: digest must match the unsigned mandate, and the signature
  // must verify against the bound public key.
  const sig = mandate.signature;
  if (!sig || typeof sig.value !== 'string' || typeof sig.digest !== 'string' || typeof sig.publicKey !== 'string') {
    add(false, 'mandate has no signature block');
  } else {
    const recomputed = mandateDigest(mandate);
    add(sig.digest === recomputed, 'digest does not match mandate contents — mandate was altered after signing');
    add(
      verifyDigest(sig.digest, sig.publicKey, sig.value),
      'signature does not verify against the bound public key'
    );
  }

  // Validity window.
  const nb = mandate.validity?.notBefore ? new Date(mandate.validity.notBefore) : null;
  const exp = mandate.validity?.expiresAt ? new Date(mandate.validity.expiresAt) : null;
  if (nb) add(now >= nb, `mandate not yet valid (notBefore ${mandate.validity.notBefore})`);
  if (exp) add(now < exp, `mandate expired at ${mandate.validity.expiresAt}`);

  // Caps.
  try {
    const amountRaw = BigInt(mandate.paymentTerms?.amountRaw ?? '0');
    const maxTx = BigInt(mandate.caps?.maxPerTransactionRaw ?? '0');
    const maxDay = BigInt(mandate.caps?.maxPerDayRaw ?? '0');
    add(amountRaw > 0n, 'mandate amount must be > 0');
    add(amountRaw <= maxTx, 'mandate amount exceeds max-per-transaction cap');
    add(amountRaw <= maxDay, 'mandate amount exceeds max-per-day cap');
    if (opts.txAmount !== undefined && opts.txAmount !== null) {
      const txRaw = parseAmountToRaw(opts.txAmount);
      add(txRaw === amountRaw, `settlement amount ${opts.txAmount} does not equal mandated amount ${mandate.paymentTerms?.amount}`);
      add(txRaw <= maxTx, 'settlement amount exceeds max-per-transaction cap');
    }
  } catch (e) {
    add(false, `amount/cap fields unreadable: ${e.message}`);
  }

  return { valid: reasons.length === 0, reasons, digest: sig?.digest ?? mandateDigest(mandate) };
}

// ------------------------------------------------------------------ CLI ---

function printUsage() {
  console.log(`Usage:
  node mandate.mjs keygen
  node mandate.mjs create --payer-id A --payer-address 0x... --payee-id B \\
      --payee-address 0x... --amount 14.28 --token native --chain hsk \\
      --purpose "..." [--max-per-tx 50] [--max-per-day 200] \\
      [--valid-hours 24] [--token-address 0x...] \\
      --key <hex-private-key | @keyfile.json> [--out mandate.json]
  node mandate.mjs verify --mandate mandate.json [--at ISO-time] [--tx-amount 14.28]

  --key reads a raw hex private key, or @file.json with {"privateKey": "0x..."}.
  keygen prints an EPHEMERAL demo keypair: never fund it, never reuse it
  for real funds. Production signing uses the payer agent's wallet key
  (EIP-712); this demo-grade secp256k1/ECDSA signature proves the same
  properties (integrity + payer binding) without a keccak dependency.`);
}

function parseArgs(args) {
  const opts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) opts[a.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = args[++i];
    else if (!opts._) opts._ = a;
    else throw new Error(`unexpected argument: ${a}`);
  }
  return opts;
}

function loadKey(spec) {
  if (!spec) throw new Error('--key is required for create (or run keygen first)');
  if (spec.startsWith('@')) {
    const j = JSON.parse(readFileSync(spec.slice(1), 'utf8'));
    return j.privateKey || j.privateKeyHex;
  }
  return spec;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [cmd, ...rest] = process.argv.slice(2);
  try {
    if (cmd === 'keygen') {
      const kp = generateDemoKeypair();
      console.error('Ephemeral DEMO keypair — never fund, never reuse for real funds.');
      console.log(JSON.stringify(kp, null, 2));
      process.exit(0);
    }
    if (cmd === 'create') {
      const o = parseArgs(rest);
      const mandate = createMandate(
        {
          payerId: o.payerId, payerAddress: o.payerAddress,
          payeeId: o.payeeId, payeeAddress: o.payeeAddress,
          amount: o.amount, token: o.token, tokenAddress: o.tokenAddress,
          chain: o.chain, purpose: o.purpose,
          maxPerTx: o.maxPerTx, maxPerDay: o.maxPerDay, validHours: o.validHours,
        },
        loadKey(o.key)
      );
      const out = JSON.stringify(mandate, null, 2);
      if (o.out) { writeFileSync(o.out, out + '\n'); console.error(`Mandate written to ${o.out}`); }
      console.log(out);
      console.log(`\nMandate ID: ${mandate.mandateId}`);
      console.log(`Digest:     ${mandate.signature.digest}`);
      process.exit(0);
    }
    if (cmd === 'verify') {
      const o = parseArgs(rest);
      if (!o.mandate) throw new Error('--mandate <file> is required');
      const mandate = JSON.parse(readFileSync(o.mandate, 'utf8'));
      const r = verifyMandate(mandate, { at: o.at, txAmount: o.txAmount });
      console.log(`Mandate: ${mandate.mandateId || '(no id)'}`);
      console.log(`Digest:   ${r.digest}`);
      console.log(`Payer:    ${mandate.payer?.agentId} (${mandate.payer?.address})`);
      console.log(`Payee:    ${mandate.payee?.agentId} (${mandate.payee?.address})`);
      console.log(`Terms:    ${mandate.paymentTerms?.amount} ${mandate.paymentTerms?.token} on ${mandate.paymentTerms?.chain} (chain ${mandate.paymentTerms?.chainId})`);
      console.log(`Validity: ${mandate.validity?.notBefore} -> ${mandate.validity?.expiresAt}`);
      if (r.valid) { console.log('\n✓ VALID: signature verifies, mandate in force, amount within caps.'); process.exit(0); }
      console.log('\n✗ INVALID:');
      for (const reason of r.reasons) console.log(`  - ${reason}`);
      process.exit(1);
    }
    printUsage();
    process.exit(cmd ? 2 : 0);
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exit(2);
  }
}
