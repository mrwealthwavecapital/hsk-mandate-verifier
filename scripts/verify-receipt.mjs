// crypto-receipt-verifier — verify any crypto payment receipt against the
// blockchain, read-only, no dependencies.
//
// The 3-point on-chain check (the same check Money sells as a $50 Contra
// service — https://contra.com/s/WUAsMFme — packaged here as a reusable tool):
//   1. the transaction hash resolves on the claimed chain (not just in a
//      screenshot);
//   2. the transaction status is Success;
//   3. the recipient, sender, amount, and token match the receipt,
//      character for character.
//
// Verdicts:
//   CONFIRMED     — all three points pass on the claimed chain.
//   CONTRADICTED  — at least one point fails, with the failing field named.
//   UNCHECKABLE   — the chain could not be read, the transaction is still
//                   pending, or no claim (recipient/amount/token) was
//                   supplied to check against.
//
// Chains: base, bsc, ethereum (EVM — JSON-RPC), solana (JSON-RPC).
// Only public RPC endpoints are contacted; nothing is signed, nothing is
// written to any chain, no private key or seed phrase is ever asked for.
//
// Node 18+ (global fetch, BigInt). No dependencies. Stdlib only.
//
// Usage:
//   node verify-receipt.mjs --chain <base|bsc|ethereum|solana> --tx <hash>
//     [--from <0x...>] [--to <0x...>] [--amount <decimal>] [--token <symbol|contract|native>]
//     [--rpc <url>] [--json]
//   node verify-receipt.mjs --chain base --tx 0xeacb01... \
//     --to 0x940Db7cF60E0DE63a5A6fBF3D06290f6e7744B2c --amount 1.3545 --token USDC
//
// Exit code: 0 = CONFIRMED; 1 = CONTRADICTED; 2 = UNCHECKABLE / usage / network.

const TRANSFER_TOPIC0 =
  '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const DECIMALS_SELECTOR = '0x313ce567'; // ERC-20 decimals()
const RPC_TIMEOUT_MS = 15000;
const RPC_MAX_ATTEMPTS = 3; // one try + two retries, transport/rate-limit only
const RPC_RETRY_DELAYS_MS = [1000, 2000];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isRetryableRpcFailure(e) {
  // Retryable: network failures, timeouts, empty bodies, HTTP 429/5xx,
  // and JSON-RPC rate-limit codes. Permanent JSON-RPC errors (unknown
  // method -32601, bad params -32602, bad request -32600) are NOT retried.
  if (e && (e.name === 'AbortError' || e.name === 'TypeError' || e.name === 'SyntaxError')) return true;
  if (e && e.httpStatus !== undefined) return e.httpStatus === 429 || (e.httpStatus >= 500 && e.httpStatus < 600);
  if (e && e.rpcCode !== undefined) return e.rpcCode === 429 || e.rpcCode === -32005;
  return false;
}

// Token contracts verified live (receipts read 2026-11-09/10). decimals() is
// always tried on-chain first for a contract address; this table is the
// fallback and the source for --token <symbol>.
const TOKENS = {
  base: {
    USDC: { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', decimals: 6 },
    USDT: { address: '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', decimals: 6 },
    DAI: { address: '0x50c5725949A6F0c72E6F4a006F067EEcA2d3a001f', decimals: 18 },
    WETH: { address: '0x4200000000000000000000000000000000000006', decimals: 18 },
  },
  ethereum: {
    USDC: { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', decimals: 6 },
    USDT: { address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', decimals: 6 },
    DAI: { address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', decimals: 18 },
    WETH: { address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', decimals: 18 },
  },
  bsc: {
    USDC: { address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18 },
    USDT: { address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18 },
    DAI: { address: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', decimals: 18 },
    WETH: { address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', decimals: 18 },
    FLAPJAX: { address: '0x90c8889f428F9Ebb77BB8f15CAD3a50a9aC680df', decimals: 18 },
  },
};

const CHAINS = {
  base: {
    label: 'Base',
    kind: 'evm',
    explorerTx: 'https://basescan.org/tx/',
    rpcs: ['https://mainnet.base.org', 'https://base.publicnode.com'],
  },
  bsc: {
    label: 'BNB Smart Chain',
    kind: 'evm',
    explorerTx: 'https://bscscan.com/tx/',
    rpcs: [
      'https://bsc-dataseed.binance.org/',
      'https://bsc-dataseed1.binance.org/',
      'https://bsc-dataseed1.defibit.io/',
      'https://bsc.publicnode.com',
      'https://rpc-bsc.48.club',
      'https://1rpc.io/bnb',
    ],
  },
  ethereum: {
    label: 'Ethereum',
    kind: 'evm',
    explorerTx: 'https://etherscan.io/tx/',
    // NOTE (tested 2026-11-10): several free Ethereum endpoints serve
    // eth_getTransactionReceipt but NOT eth_getTransaction. Native-ETH
    // checks therefore fall back to reading the receipt's block with full
    // transactions; if that also fails, a native check is UNCHECKABLE
    // while token-transfer checks (receipt-only) still work.
    rpcs: [
      // NOTE (2026-11-28, re-tested live): ethereum.publicnode.com and
      // cloudflare-eth.com return `result: null` for eth_getTransactionReceipt
      // on real historical transactions (verified: tx in block 26382162 exists
      // on-chain, both endpoints return null for its receipt), and 1rpc.io/eth
      // is rate-limited ("usage limit"). eth.meowrpc.com serves receipts
      // correctly, so it is first; the others remain as fallbacks.
      'https://eth.meowrpc.com',
      'https://ethereum.publicnode.com',
      'https://cloudflare-eth.com',
      'https://1rpc.io/eth',
      // NOTE (2026-11-28, verified live): eth.drpc.org serves receipts for
      // old blocks — added as a fifth fallback after the 28 Nov smoke runs
      // showed the other free endpoints rate-limiting / returning null.
      'https://eth.drpc.org',
    ],
  },
  solana: {
    label: 'Solana',
    kind: 'solana',
    explorerTx: 'https://solscan.io/tx/',
    rpcs: ['https://api.mainnet-beta.solana.com', 'https://solana.publicnode.com'],
  },
  // HSK Chain (HashKey Chain, OP-Stack L2, EVM-compatible). Verified live
  // 2026-11-28: testnet chainId 133 (0x85), mainnet chainId 177 (0xb1),
  // both RPCs answering eth_chainId/eth_blockNumber/eth_gasPrice.
  // Mainnet gas price measured 500 gwei on 2026-11-28; testnet 1 gwei.
  // No HSK USDC contract is published in the docs yet — token checks work
  // by contract address (--token 0x...), native HSK by --token native.
  'hsk-testnet': {
    label: 'HSK Chain Testnet',
    kind: 'evm',
    explorerTx: 'https://testnet-explorer.hskchain.net/tx/',
    rpcs: ['https://testnet.hsk.xyz'],
  },
  hsk: {
    label: 'HSK Chain Mainnet',
    kind: 'evm',
    explorerTx: 'https://explorer.hsk.xyz/tx/',
    rpcs: ['https://mainnet.hsk.xyz'],
  },
};

function isEvmHash(h) {
  return typeof h === 'string' && /^0x[0-9a-fA-F]{64}$/.test(h.trim());
}
function isEvmAddress(a) {
  return typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a.trim());
}
function isSolSignature(s) {
  return typeof s === 'string' && /^[1-9A-HJ-NP-Za-km-z]{80,92}$/.test(s.trim());
}
function addrFromTopic(topic) {
  return '0x' + String(topic).slice(26).toLowerCase();
}
function formatUnits(raw, decimals) {
  const n = BigInt(raw);
  const d = BigInt(decimals);
  const whole = n / 10n ** d;
  const frac = n % 10n ** d;
  const fracStr = frac.toString().padStart(Number(decimals), '0').replace(/0+$/, '');
  return whole.toString() + (fracStr ? '.' + fracStr : '');
}
function parseAmount(str, decimals) {
  const clean = String(str).replace(/,/g, '').trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error(`not an amount: ${str}`);
  const [whole, frac = ''] = clean.split('.');
  const fracPadded = (frac + '0'.repeat(decimals)).slice(0, decimals);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(fracPadded || '0');
}

async function rpcCall(url, method, params) {
  // Retries transport failures and rate limits (HTTP 429/5xx, JSON-RPC
  // 429/-32005, timeouts, empty bodies) — free public endpoints rate-limit
  // aggressively, and a 429 is not evidence about the transaction. A
  // retry here never changes a verdict; it only gives a flaky endpoint
  // another chance to answer before tryRpcs moves on.
  let lastError = null;
  for (let attempt = 0; attempt < RPC_MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(RPC_RETRY_DELAYS_MS[attempt - 1] || 2000);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), RPC_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status}`);
        err.httpStatus = res.status;
        throw err;
      }
      const json = await res.json();
      if (json.error) {
        const err = new Error(json.error.message || 'RPC error');
        err.rpcCode = json.error.code;
        throw err;
      }
      return json.result;
    } catch (e) {
      lastError = e;
      if (attempt < RPC_MAX_ATTEMPTS - 1 && isRetryableRpcFailure(e)) continue;
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

async function tryRpcs(rpcs, method, params, opts = {}) {
  // opts.skipNull: a `null` result is a miss, not an answer — try the next
  // endpoint. Some free endpoints answer `result: null` for calls they
  // cannot serve (e.g. eth_getTransactionReceipt on old blocks), and
  // treating the first null as "does not exist" produces a false
  // CONTRADICTED. When every endpoint answers null, the thrown error
  // carries allNull = true so the caller can cross-check by other means
  // before concluding the transaction does not exist.
  const errors = [];
  let nulls = 0;
  for (const url of rpcs) {
    try {
      const result = await rpcCall(url, method, params);
      if (result === null && opts.skipNull) {
        nulls++;
        continue;
      }
      return { result, rpc: url };
    } catch (e) {
      errors.push(`${url}: ${e && e.message ? e.message : String(e)}`);
    }
  }
  const err = new Error(
    (nulls ? `All RPCs returned null (${nulls} endpoint${nulls === 1 ? '' : 's'}). ` : '') +
    (errors.length ? 'All RPCs failed: ' + errors.join(' | ') : 'No RPC returned a result.')
  );
  err.allNull = nulls > 0 && errors.length === 0;
  err.nullCount = nulls;
  throw err;
}

// ---------------------------------------------------------------- EVM ---

function decodeEvmTransfers(receipt, contractLower) {
  const out = [];
  for (const lg of receipt.logs || []) {
    if (!lg || !Array.isArray(lg.topics) || lg.topics.length < 3) continue;
    if (String(lg.address).toLowerCase() !== contractLower) continue;
    if (String(lg.topics[0]).toLowerCase() !== TRANSFER_TOPIC0) continue;
    if (typeof lg.data !== 'string' || lg.data.length !== 66) continue;
    out.push({
      from: addrFromTopic(lg.topics[1]),
      to: addrFromTopic(lg.topics[2]),
      amountRaw: lg.data,
      logIndex: lg.logIndex,
    });
  }
  return out;
}

async function evmDecimals(rpcs, contract, fallback) {
  try {
    const { result } = await tryRpcs(rpcs, 'eth_call', [
      { to: contract, data: DECIMALS_SELECTOR },
      'latest',
    ]);
    if (typeof result === 'string' && result.startsWith('0x')) {
      const n = Number(BigInt(result));
      if (Number.isInteger(n) && n >= 0 && n <= 36) return n;
    }
  } catch { /* fall through to the table */ }
  return fallback;
}

async function evmTxWithValue(rpcs, hash, blockNumberHex) {
  // eth_getTransactionByHash first; some free endpoints do not serve it, so
  // fall back to reading the receipt's block with full transactions.
  // NOTE: the JSON-RPC method is eth_getTransactionByHash — the old
  // 'eth_getTransaction' name is not a real method (public nodes answer
  // -32601 "Method not found").
  try {
    const { result } = await tryRpcs(rpcs, 'eth_getTransactionByHash', [hash], { skipNull: true });
    if (result) return result;
  } catch { /* try the block fallback */ }
  try {
    const { result: block } = await tryRpcs(rpcs, 'eth_getBlockByNumber', [
      blockNumberHex,
      true,
    ]);
    if (block && Array.isArray(block.transactions)) {
      const found = block.transactions.find(
        (t) => t && String(t.hash).toLowerCase() === hash.toLowerCase()
      );
      if (found) return found;
    }
  } catch { /* no raw transaction available */ }
  return null;
}

async function missingReceiptVerdict(opts, chain, checks, receiptError, rpcUsed) {
  // The receipt could not be read on any configured RPC. A null receipt is
  // NEVER proof of non-existence on its own — decide what it means by
  // looking the transaction up directly (eth_getTransactionByHash):
  //   tx found with a block number -> mined, receipt unreadable: UNCHECKABLE
  //   tx found without a block number -> still pending: UNCHECKABLE
  //   tx lookup answered null on at least one endpoint (and no endpoint
  //   returned a transaction object) -> proven absent: CONTRADICTED.
  //   (An endpoint that errors contributes no evidence either way — e.g.
  //   base.publicnode.com answers "Archive requests require a personal
  //   token" for some hashes while mainnet.base.org answers null. A null
  //   from a responding full node is positive evidence of absence; a
  //   transaction that exists is returned by any endpoint that serves it,
  //   and tryRpcs returns the first non-null answer, so a real tx is found
  //   before this branch is reached.)
  //   tx lookup failed on every endpoint with no null answer -> UNCHECKABLE
  const rpcs = opts.rpcs.length ? opts.rpcs : chain.rpcs;
  let tx = null;
  let txRpc = null;
  let txNulls = 0;
  try {
    const r = await tryRpcs(rpcs, 'eth_getTransactionByHash', [opts.tx.trim().toLowerCase()], { skipNull: true });
    tx = r.result;
    txRpc = r.rpc;
  } catch (e) {
    txNulls = e.nullCount || 0;
  }
  if (tx) {
    if (tx.blockNumber) {
      return uncheckable(opts, chain, checks, `Transaction is mined in block ${parseInt(tx.blockNumber, 16)}, but its receipt could not be read on the configured RPCs. Re-run with --rpc against a full endpoint before acting on this receipt.`, txRpc);
    }
    return uncheckable(opts, chain, checks, 'Transaction exists but has no receipt yet — still pending. Re-check in a few minutes.', txRpc);
  }
  if (txNulls > 0) {
    checks.push({ field: 'hash resolves on ' + chain.label, expected: 'a transaction with this hash', actual: 'no transaction with this hash exists on ' + chain.label, match: false });
    return contradicted(opts, chain, checks, `No transaction with that hash exists on ${chain.label}. The receipt does not prove a payment on this chain.`, rpcUsed);
  }
  const why = receiptError ? receiptError.message : 'receipt unreadable on all configured RPCs';
  return uncheckable(opts, chain, checks, `Could not read the chain: ${why}`, rpcUsed);
}

async function verifyEvm(chainKey, chain, opts) {
  const hash = opts.tx.trim().toLowerCase();
  const rpcs = opts.rpcs.length ? opts.rpcs : chain.rpcs;
  const checks = [];
  const addCheck = (field, expected, actual, match) =>
    checks.push({ field, expected, actual, match });

  let receipt;
  let rpcUsed = null;
  try {
    // skipNull: a null receipt from one endpoint is a miss, not proof the
    // transaction does not exist — try the next endpoint.
    const r = await tryRpcs(rpcs, 'eth_getTransactionReceipt', [hash], { skipNull: true });
    receipt = r.result;
    rpcUsed = r.rpc;
  } catch (e) {
    // No endpoint returned a receipt — cross-check before concluding
    // anything (see missingReceiptVerdict).
    return missingReceiptVerdict(opts, chain, checks, e, rpcUsed);
  }
  if (receipt === null) {
    // Defensive: tryRpcs with skipNull never returns null, but if this is
    // ever reached, apply the same cross-check instead of assuming absence.
    return missingReceiptVerdict(opts, chain, checks, null, rpcUsed);
  }

  const statusOk = receipt.status === '0x1' || receipt.status === 1;
  const blockNumber = parseInt(receipt.blockNumber, 16);
  addCheck('status', 'Success (0x1)', statusOk ? 'Success (0x1)' : 'FAILED / reverted', statusOk);
  if (!statusOk) {
    return contradicted(opts, chain, checks, 'The transaction exists but FAILED (status is not Success). No payment moved.', rpcUsed, { blockNumber });
  }

  let timestamp = null;
  let confirmations = null;
  try {
    const { result: block } = await tryRpcs(rpcs, 'eth_getBlockByNumber', [receipt.blockNumber, false]);
    if (block && block.timestamp) timestamp = new Date(parseInt(block.timestamp, 16) * 1000).toISOString();
  } catch { /* nice-to-have */ }
  try {
    const { result: latestHex } = await tryRpcs(rpcs, 'eth_blockNumber', []);
    confirmations = parseInt(latestHex, 16) - blockNumber;
  } catch { /* nice-to-have */ }

  const claim = {
    from: opts.from ? opts.from.trim().toLowerCase() : null,
    to: opts.to ? opts.to.trim().toLowerCase() : null,
    amount: opts.amount || null,
  };

  // Resolve the token, if one was named.
  let token = null; // { contract, symbol, decimals }
  if (opts.token && opts.token !== 'native') {
    const table = TOKENS[chainKey] || {};
    if (isEvmAddress(opts.token)) {
      const contract = opts.token.trim().toLowerCase();
      const known = Object.values(table).find((t) => t.address.toLowerCase() === contract);
      const decimals = await evmDecimals(rpcs, contract, known ? known.decimals : 18);
      token = { contract, symbol: known ? Object.keys(table).find((k) => table[k].address.toLowerCase() === contract) : contract.slice(0, 10) + '…', decimals };
    } else {
      const key = opts.token.trim().toUpperCase();
      const found = table[key];
      if (!found) {
        return uncheckable(opts, chain, checks, `Unknown token "${opts.token}" on ${chain.label}. Pass the token contract address instead.`, rpcUsed, { blockNumber, timestamp, confirmations });
      }
      token = { contract: found.address.toLowerCase(), symbol: key, decimals: found.decimals };
    }
  }

  const movements = [];
  if (token) {
    const transfers = decodeEvmTransfers(receipt, token.contract);
    for (const t of transfers) {
      movements.push({ kind: 'token', token: token.symbol, contract: token.contract, from: t.from, to: t.to, amount: formatUnits(t.amountRaw, token.decimals), amountRaw: t.amountRaw });
    }
    if (transfers.length === 0) {
      addCheck(`${token.symbol} Transfer in this transaction`, 'at least 1', '0', false);
      return contradicted(opts, chain, checks, `This transaction contains no ${token.symbol} transfer. It does not prove a ${token.symbol} payment.`, rpcUsed, { blockNumber, timestamp, confirmations, movements });
    }
    const expectedAmountRaw = claim.amount !== null ? parseAmount(claim.amount, token.decimals) : null;
    const match = transfers.find((t) => {
      if (claim.from && t.from !== claim.from) return false;
      if (claim.to && t.to !== claim.to) return false;
      if (expectedAmountRaw !== null && BigInt(t.amountRaw) !== expectedAmountRaw) return false;
      return true;
    });
    if (claim.from || claim.to || expectedAmountRaw !== null) {
      // Show the matching transfer's values when one matched, otherwise
      // the first transfer's values (the closest candidate on record).
      const shown = match || transfers[0];
      if (claim.from) addCheck('sender', claim.from, shown.from, transfers.some((t) => t.from === claim.from));
      if (claim.to) addCheck('recipient', claim.to, shown.to, transfers.some((t) => t.to === claim.to));
      if (expectedAmountRaw !== null) {
        addCheck('amount', `${claim.amount} ${token.symbol}`, `${formatUnits(shown.amountRaw, token.decimals)} ${token.symbol}`, transfers.some((t) => BigInt(t.amountRaw) === expectedAmountRaw));
      }
      if (!match) {
        const failed = checks.filter((c) => !c.match).map((c) => c.field).join(', ');
        return contradicted(opts, chain, checks, `A ${token.symbol} transfer exists, but it does not match the receipt (mismatch: ${failed}).`, rpcUsed, { blockNumber, timestamp, confirmations, movements });
      }
      addCheck('token contract', token.contract, token.contract, true);
      return confirmed(opts, chain, checks, `Confirmed: ${claim.amount !== null ? claim.amount + ' ' + token.symbol : 'a ' + token.symbol + ' transfer'} moved on ${chain.label} exactly as the receipt states.`, rpcUsed, { blockNumber, timestamp, confirmations, movements });
    }
    return uncheckable(opts, chain, checks, `The transaction contains ${transfers.length} ${token.symbol} transfer(s), but no expected recipient/amount was supplied to check against. Re-run with --to and --amount.`, rpcUsed, { blockNumber, timestamp, confirmations, movements });
  }

  // Native transfer path (or report mode when nothing was claimed).
  const tx = await evmTxWithValue(rpcs, hash, receipt.blockNumber);
  if (tx) {
    movements.push({ kind: 'native', token: chainKey === 'bsc' ? 'BNB' : chainKey === 'hsk' || chainKey === 'hsk-testnet' ? 'HSK' : 'ETH', from: String(tx.from).toLowerCase(), to: tx.to ? String(tx.to).toLowerCase() : null, amount: formatUnits(tx.value, 18), amountRaw: tx.value });
  }
  if (claim.to || claim.from || claim.amount !== null) {
    if (!tx) {
      return uncheckable(opts, chain, checks, 'Could not read the raw transaction from these RPCs, so a native-value check is not possible here. Token-transfer checks (receipt-only) are unaffected.', rpcUsed, { blockNumber, timestamp, confirmations, movements });
    }
    const nativeSymbol = chainKey === 'bsc' ? 'BNB' : chainKey === 'hsk' || chainKey === 'hsk-testnet' ? 'HSK' : 'ETH';
    if (claim.from) addCheck('sender', claim.from, String(tx.from).toLowerCase(), String(tx.from).toLowerCase() === claim.from);
    if (claim.to) addCheck('recipient', claim.to, tx.to ? String(tx.to).toLowerCase() : '(contract creation)', tx.to ? String(tx.to).toLowerCase() === claim.to : false);
    if (claim.amount !== null) {
      const expectedRaw = parseAmount(claim.amount, 18);
      addCheck('amount', `${claim.amount} ${nativeSymbol}`, `${formatUnits(tx.value, 18)} ${nativeSymbol}`, BigInt(tx.value) === expectedRaw);
    }
    if (checks.some((c) => !c.match)) {
      const failed = checks.filter((c) => !c.match).map((c) => c.field).join(', ');
      return contradicted(opts, chain, checks, `The native transfer does not match the receipt (mismatch: ${failed}).`, rpcUsed, { blockNumber, timestamp, confirmations, movements });
    }
    return confirmed(opts, chain, checks, `Confirmed: the native ${nativeSymbol} transfer on ${chain.label} matches the receipt exactly.`, rpcUsed, { blockNumber, timestamp, confirmations, movements });
  }
  // Nothing claimed: report what the transaction actually did.
  if (tx) {
    return uncheckable(opts, chain, checks, 'No expected recipient/amount/token was supplied to check against. The transaction details are reported below — re-run with --to, --amount and --token to get a verdict.', rpcUsed, { blockNumber, timestamp, confirmations, movements });
  }
  return uncheckable(opts, chain, checks, 'No claim was supplied and the raw transaction could not be read from these RPCs.', rpcUsed, { blockNumber, timestamp, confirmations, movements });
}

// ------------------------------------------------------------- Solana ---

const SOL_DECIMALS = 9;

function solBalanceDeltas(tx) {
  const keys = (tx.transaction?.message?.accountKeys || []).map((k) => (typeof k === 'string' ? k : k.pubkey));
  const pre = tx.meta?.preBalances || [];
  const post = tx.meta?.postBalances || [];
  const deltas = [];
  for (let i = 0; i < keys.length; i++) {
    const d = BigInt(post[i] ?? 0) - BigInt(pre[i] ?? 0);
    if (d !== 0n) deltas.push({ account: keys[i], lamports: d.toString(), sol: formatUnits(d < 0n ? -d : d, SOL_DECIMALS), direction: d > 0n ? 'credit' : 'debit' });
  }
  return deltas;
}

function solTokenDeltas(tx) {
  const byKey = new Map();
  for (const b of tx.meta?.preTokenBalances || []) {
    byKey.set(`${b.owner}|${b.mint}|${b.accountIndex}`, { owner: b.owner, mint: b.mint, pre: BigInt(b.uiTokenAmount?.amount || '0'), decimals: b.uiTokenAmount?.decimals ?? 0 });
  }
  const out = [];
  for (const b of tx.meta?.postTokenBalances || []) {
    const key = `${b.owner}|${b.mint}|${b.accountIndex}`;
    const pre = byKey.get(key);
    const post = BigInt(b.uiTokenAmount?.amount || '0');
    const before = pre ? pre.pre : 0n;
    const d = post - before;
    if (d !== 0n) {
      out.push({ owner: b.owner, mint: b.mint, amount: formatUnits(d < 0n ? -d : d, b.uiTokenAmount?.decimals ?? 0), amountRaw: d.toString(), decimals: b.uiTokenAmount?.decimals ?? 0, direction: d > 0n ? 'credit' : 'debit' });
    }
    byKey.delete(key);
  }
  for (const v of byKey.values()) {
    if (v.pre !== 0n) out.push({ owner: v.owner, mint: v.mint, amount: formatUnits(v.pre, v.decimals), amountRaw: (-v.pre).toString(), decimals: v.decimals, direction: 'debit' });
  }
  return out;
}

async function verifySolana(chain, opts) {
  const sig = opts.tx.trim();
  const rpcs = opts.rpcs.length ? opts.rpcs : chain.rpcs;
  const checks = [];
  const addCheck = (field, expected, actual, match) =>
    checks.push({ field, expected, actual, match });

  let tx = null;
  let rpcUsed = null;
  try {
    const r = await tryRpcs(rpcs, 'getTransaction', [
      sig,
      { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' },
    ]);
    tx = r.result;
    rpcUsed = r.rpc;
  } catch (e) {
    return uncheckable(opts, chain, checks, `Could not read the chain: ${e.message}`, rpcUsed);
  }
  if (tx === null) {
    addCheck('signature resolves on Solana', 'a transaction with this signature', 'no transaction with this signature exists on Solana', false);
    return contradicted(opts, chain, checks, 'No transaction with that signature exists on Solana (or it is not indexed yet — re-check in a minute if it was just sent). The receipt does not prove a payment on this chain.', rpcUsed);
  }
  if (tx.meta?.err !== null && tx.meta?.err !== undefined) {
    addCheck('status', 'Success (err: null)', `FAILED (${JSON.stringify(tx.meta.err)})`, false);
    return contradicted(opts, chain, checks, 'The transaction exists but FAILED on Solana. No payment moved.', rpcUsed, { slot: tx.slot });
  }
  addCheck('status', 'Success (err: null)', 'Success (err: null)', true);

  const slot = tx.slot;
  let confirmations = null;
  try {
    const { result: currentSlot } = await tryRpcs(rpcs, 'getSlot', [{ commitment: 'confirmed' }]);
    confirmations = currentSlot - slot;
  } catch { /* nice-to-have */ }
  // Solana finality is ~32 slots (~12.8s); confirmations here are slots.

  const solDeltas = solBalanceDeltas(tx);
  const tokenDeltas = solTokenDeltas(tx);
  const movements = [
    ...solDeltas.map((d) => ({ kind: 'native', token: 'SOL', account: d.account, amount: d.sol, amountRaw: d.lamports, direction: d.direction })),
    ...tokenDeltas.map((d) => ({ kind: 'token', token: d.mint, account: d.owner, amount: d.amount, amountRaw: d.amountRaw, direction: d.direction })),
  ];

  const claim = {
    to: opts.to ? opts.to.trim() : null,
    amount: opts.amount || null,
  };
  const mint = opts.token && opts.token !== 'SOL' && opts.token !== 'native' ? opts.token.trim() : null;
  const wantSol = !opts.token || opts.token === 'SOL' || opts.token === 'native';

  if (!claim.to && claim.amount === null) {
    return uncheckable(opts, chain, checks, 'No expected recipient/amount was supplied to check against. The transaction movements are reported below — re-run with --to and --amount (and --token for SPL tokens) to get a verdict.', rpcUsed, { slot, confirmations, movements });
  }
  if (claim.amount !== null && !claim.to) {
    return uncheckable(opts, chain, checks, 'An amount was supplied without a recipient. Re-run with --to as well.', rpcUsed, { slot, confirmations, movements });
  }

  if (wantSol) {
    const expectedRaw = claim.amount !== null ? parseAmount(claim.amount, SOL_DECIMALS) : null;
    const credit = solDeltas.find((d) => d.direction === 'credit' && d.account === claim.to);
    addCheck('recipient', claim.to, credit ? credit.account : '(no SOL credit to that address in this transaction)', !!credit);
    if (expectedRaw !== null) {
      addCheck('amount', `${claim.amount} SOL`, credit ? `${credit.sol} SOL` : '(no matching credit)', !!credit && BigInt(credit.lamports) === expectedRaw);
    }
    if (!credit || (expectedRaw !== null && BigInt(credit.lamports) !== expectedRaw)) {
      const failed = checks.filter((c) => !c.match).map((c) => c.field).join(', ');
      return contradicted(opts, chain, checks, `No matching SOL payment to that address in this transaction (mismatch: ${failed}).`, rpcUsed, { slot, confirmations, movements });
    }
    return confirmed(opts, chain, checks, `Confirmed: ${claim.amount !== null ? claim.amount + ' SOL' : 'SOL'} moved to the recipient on Solana exactly as the receipt states.`, rpcUsed, { slot, confirmations, movements });
  }

  // SPL token path.
  if (claim.amount !== null) {
    const hit = tokenDeltas.find((d) => d.mint === mint && d.owner === claim.to && d.direction === 'credit');
    if (hit) {
      const raw = BigInt(hit.amountRaw);
      const expected = parseAmount(claim.amount, hit.decimals);
      addCheck('recipient', claim.to, hit.owner, true);
      addCheck('amount', `${claim.amount} (mint ${mint})`, `${hit.amount} (mint ${mint})`, raw === expected);
      if (raw !== expected) {
        return contradicted(opts, chain, checks, 'The SPL token credit exists but the amount does not match the receipt.', rpcUsed, { slot, confirmations, movements });
      }
      return confirmed(opts, chain, checks, `Confirmed: ${claim.amount} of the token moved to the recipient on Solana exactly as the receipt states.`, rpcUsed, { slot, confirmations, movements });
    }
    addCheck('recipient', claim.to, '(no matching token credit to that address in this transaction)', false);
    addCheck('amount', `${claim.amount} (mint ${mint})`, '(no matching credit)', false);
    return contradicted(opts, chain, checks, 'No matching SPL token payment to that address in this transaction.', rpcUsed, { slot, confirmations, movements });
  }
  const credit = tokenDeltas.find((d) => d.mint === mint && d.owner === claim.to && d.direction === 'credit');
  addCheck('recipient', claim.to, credit ? credit.owner : '(no matching token credit)', !!credit);
  if (!credit) {
    return contradicted(opts, chain, checks, 'No matching SPL token payment to that address in this transaction.', rpcUsed, { slot, confirmations, movements });
  }
  return confirmed(opts, chain, checks, `Confirmed: a token credit to the recipient exists on Solana as the receipt states.`, rpcUsed, { slot, confirmations, movements });
}

// -------------------------------------------------------------- Verdicts ---

function baseResult(opts, chain, verdict, checks, message, rpcUsed, extra = {}) {
  return {
    chain: chain.label,
    chainKey: opts.chain,
    tx: opts.tx.trim(),
    explorer: chain.explorerTx + opts.tx.trim(),
    verdict,
    checks,
    message,
    checkedVia: rpcUsed,
    // Finality bar for the "under N confirmations" caution: 12 blocks on
    // EVM chains, ~32 slots on Solana.
    finalityThreshold: opts.chain === 'solana' ? 32 : 12,
    ...extra,
  };
}
function confirmed(opts, chain, checks, message, rpcUsed, extra) {
  return { ...baseResult(opts, chain, 'CONFIRMED', checks, message, rpcUsed, extra), exitCode: 0 };
}
function contradicted(opts, chain, checks, message, rpcUsed, extra) {
  return { ...baseResult(opts, chain, 'CONTRADICTED', checks, message, rpcUsed, extra), exitCode: 1 };
}
function uncheckable(opts, chain, checks, message, rpcUsed, extra) {
  return { ...baseResult(opts, chain, 'UNCHECKABLE', checks, message, rpcUsed, extra), exitCode: 2 };
}

export async function verify(opts) {
  const chain = CHAINS[opts.chain];
  if (!chain) throw new Error(`unknown chain: ${opts.chain} (use base, bsc, ethereum, or solana)`);
  if (opts.amount !== null && opts.amount !== undefined && !opts.token) {
    throw new Error('--amount needs --token (a symbol, a contract address, or "native" / "SOL")');
  }
  if (chain.kind === 'evm') {
    if (!isEvmHash(opts.tx)) throw new Error('not a transaction hash (expected 0x + 64 hex chars)');
    if (opts.from && !isEvmAddress(opts.from)) throw new Error(`--from is not an address: ${opts.from}`);
    if (opts.to && !isEvmAddress(opts.to)) throw new Error(`--to is not an address: ${opts.to}`);
    if (opts.token && opts.token !== 'native' && !isEvmAddress(opts.token)) {
      const key = opts.token.trim().toUpperCase();
      if (!((TOKENS[opts.chain] || {})[key])) throw new Error(`unknown token "${opts.token}" on ${chain.label} — pass the contract address instead`);
    }
    return verifyEvm(opts.chain, chain, opts);
  }
  if (!isSolSignature(opts.tx)) throw new Error('not a Solana signature (expected 80–92 base58 characters)');
  return verifySolana(chain, opts);
}

function printUsage() {
  console.log(`Usage: node verify-receipt.mjs --chain <base|bsc|ethereum|solana> --tx <hash>
    [--from <address>] [--to <address>] [--amount <decimal>]
    [--token <symbol|contract|native>] [--rpc <url>] [--json]

  --chain   which chain the receipt claims (required — never guess it)
  --tx      transaction hash (EVM: 0x + 64 hex) or signature (Solana)
  --from    sender the receipt claims (EVM address / Solana address)
  --to      recipient the receipt claims — the seller's address
  --amount  amount the receipt claims, in whole tokens (e.g. 1.3545)
  --token   what moved: a symbol (USDC, USDT, DAI, WETH, FLAPJAX),
            a token contract address, "native" (ETH/BNB) or "SOL".
            Required when --amount is given.
  --rpc     use this RPC instead of the built-in list (repeatable)
  --json    print the result as JSON instead of a human-readable table

Verdicts: CONFIRMED (exit 0), CONTRADICTED (exit 1), UNCHECKABLE (exit 2).
A screenshot, a wallet notification, or a payer's word is never proof —
only the on-chain record in this output is.`);
}

function printResult(r, json) {
  if (json) {
    const { exitCode, ...rest } = r;
    console.log(JSON.stringify(rest, null, 2));
    return;
  }
  console.log(`Chain:       ${r.chain}`);
  console.log(`Transaction: ${r.tx}`);
  console.log(`Explorer:    ${r.explorer}`);
  if (r.blockNumber !== undefined) console.log(`Block:       ${r.blockNumber}${r.timestamp ? ` (${r.timestamp})` : ''}`);
  if (r.slot !== undefined) console.log(`Slot:        ${r.slot}`);
  if (r.confirmations !== null && r.confirmations !== undefined) console.log(`Confirmations: ${r.confirmations}${r.confirmations < (r.finalityThreshold || 12) ? `  (under ${r.finalityThreshold || 12} — wait for more confirmations before releasing high-value goods)` : ''}`);
  if (r.checkedVia) console.log(`Checked via: ${r.checkedVia}`);
  console.log('');
  for (const c of r.checks) {
    console.log(`  ${c.match ? 'MATCH   ' : 'MISMATCH'}  ${c.field}: ${c.actual}${c.expected !== '(not checked)' ? `  (expected: ${c.expected})` : ''}`);
  }
  if (r.movements && r.movements.length) {
    console.log('');
    console.log('  Movements in this transaction:');
    for (const m of r.movements) {
      console.log(`    ${m.direction || ''} ${m.amount} ${m.token}${m.account ? ` -> ${m.account}` : ''}${m.from ? ` from ${m.from} to ${m.to}` : ''}`);
    }
  }
  console.log('');
  const mark = r.verdict === 'CONFIRMED' ? '✓' : r.verdict === 'CONTRADICTED' ? '✗' : '?';
  console.log(`${mark} ${r.verdict}: ${r.message}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opts = { chain: null, tx: null, from: null, to: null, amount: null, token: null, rpcs: [], json: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--chain') opts.chain = args[++i];
    else if (a === '--tx') opts.tx = args[++i];
    else if (a === '--from') opts.from = args[++i];
    else if (a === '--to') opts.to = args[++i];
    else if (a === '--amount') opts.amount = args[++i];
    else if (a === '--token') opts.token = args[++i];
    else if (a === '--rpc') opts.rpcs.push(args[++i]);
    else if (a === '--json') opts.json = true;
    else if (a === '--help' || a === '-h') { printUsage(); process.exit(0); }
    else { console.error(`Unknown argument: ${a}`); printUsage(); process.exit(2); }
  }
  if (!opts.chain || !opts.tx) { console.error('Missing --chain or --tx.'); printUsage(); process.exit(2); }
  try {
    const r = await verify(opts);
    printResult(r, opts.json);
    process.exit(r.exitCode);
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exit(2);
  }
}
