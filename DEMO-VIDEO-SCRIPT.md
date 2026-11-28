# DEMO-VIDEO-SCRIPT.md — 3-minute demo video (script; video NOT yet recorded)

The hackathon asks for "a demo video and a Git link". The video is the one remaining submission asset — this script is written so anyone with a screen recorder can shoot it in one take. Total ~3:00.

## Shot list

**0:00–0:20 — The problem (voiceover + title card)**
> "Agents are starting to hire each other. But when one agent pays another, the receipt is a screenshot — and a screenshot is never proof. The payer can't prove they paid. The payee can't prove they were paid. This is the HSP Payment Mandate Verifier: the mandate authorizes the payment, and the chain proves it."

Show: title card "HSP Payment Mandate Verifier — Track 2, HSK Chain Horizon Hackathon".

**0:20–1:00 — The flow (terminal, `node demo/run-demo.mjs`)**
Run the demo live. Narrate each step as it prints:
1. "The payer creates a Payment Mandate from the payee's terms — amount, caps, expiry — and signs it."
2. "The mandate verifies: signature, validity, caps."
3. "The HSP Gateway step — and here we're honest: the gateway is credential-gated, so the demo verifies the mandate and the chain directly and says so."
4. "The on-chain check: a real 14.28 HSK payment on HSK mainnet, block 30,634,635. Status, sender, recipient, amount — all match. CONFIRMED."
5. "And the negative case: a system transaction dressed up as a 1 HSK payment is correctly rejected — CONTRADICTED. Zero HSK moved."

**1:00–1:40 — The mandate itself (terminal)**
> "A mandate is canonical JSON with a SHA-256 digest and a secp256k1 signature. Tamper with one character and the digest check fails. Let it expire, exceed its cap, or sign it with another key, and verification fails — each reason named."

Show (quick cuts, pre-run): `node scripts/mandate.mjs verify` on the valid mandate (✓ VALID), then the tampered copy (✗ INVALID — digest mismatch), then `--at 2027-01-01` (✗ INVALID — expired).

**1:40–2:20 — The browser demo (demo/index.html)**
> "There's also an interactive demo: build a mandate in the browser — terms in, signed mandate out, signature verified on the spot. And the worked example links straight to the HSK explorer so anyone can re-check the payment themselves."

Show: fill terms, click "Create + sign mandate", scroll to the worked example, click the explorer link.

**2:20–3:00 — The registry + close (code + title card)**
> "The settlement receipt — mandate digest plus transaction hash — is recorded on-chain in the MandateReceiptRegistry contract, so any third party can re-verify without trusting either agent. The contract is compiled and ready; mainnet deployment is required only if we're selected for Demo Day, and it costs about two cents of HSK. Code, tests and docs are in the repo — link below."

Show: `contracts/MandateReceiptRegistry.sol` briefly, then end card with repo + demo links.

## Recording notes

- Terminal font large (16pt+), dark background, no personal data on screen.
- The demo run needs network access to https://mainnet.hsk.xyz (public RPC, no key).
- Do not show any private key material: `keygen` output is ephemeral demo keys — if shown, state on camera that they are unfunded throwaways. Safer: skip the keygen shot; `run-demo.mjs` generates its own key internally.
- Upload unlisted to YouTube (or Loom), paste the URL into SUBMISSION.md and the DoraHacks form.
