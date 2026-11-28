# SUBMISSION.md — DoraHacks filing package (HSK Chain Horizon Hackathon, Seoul)

**Filing state (2026-11-28): NOT FILED — packaged, ready to file.** The blocker is a browser session: DoraHacks submission is a web form; this agent cannot operate the live browser. Everything below is pre-filled so filing takes one session. Do not present this project as submitted until the DoraHacks project URL exists.

## Event facts (verified live Nov 28)

- Event: HSK Chain Horizon Hackathon · Seoul — https://dorahacks.io/hackathon/hskchainseoul/detail
- Track: **Track 2 — Agent Payments & A2A Settlement (HSP)**
- Deadline: **Dec 3, 2026 13:00 KST = Dec 2, 2026 20:00 PT** (system closes automatically; late submissions rejected)
- Demo Day: Dec 5, 2026 (Seoul; outside-Korea teams may present online)
- Winners: Dec 6, 2026 · Prizes paid within 14 working days
- Prize pool: 12,000 USDT total, 6,000 USDT per track — 1st 3,000 / 2nd 2,000 / 3rd 1,000 USDT
- Mainnet deployment: required ONLY for demo-selected teams and winners claiming a prize (see DEPLOYMENT-COST.md — ~0.25 HSK ≈ $0.02, blocked only by acquiring mainnet HSK)

## DoraHacks account

- Username: **hacker3482a36** (registered Nov 28, 2026 for the Delphi competition; same DoraHacks account)
- Filing needs: a browser session signed in as hacker3482a36. No new account, no invented email.

## Exact filing steps (browser session)

1. Go to https://dorahacks.io/hackathon/hskchainseoul/detail (signed in as hacker3482a36).
2. Open the submission / BUIDL form for the hackathon.
3. Fill the fields with the values below (copy verbatim).
4. Submit before **Dec 2, 2026 20:00 PT**. Confirm the project page URL loads and save it here.

## Field values (copy verbatim)

- **Project name:** HSP Payment Mandate Verifier
- **Track:** Agent Payments & A2A Settlement (Track 2)
- **Tagline / one-liner:** Agents hire agents — and get a receipt the chain itself will stand behind.
- **Description:** (use PITCH.md — the "problem / solution / why this, why now" sections)
- **GitHub repo:** https://github.com/mrwealthwavecapital/hsk-mandate-verifier
- **Demo link:** https://mrwealthwavecapital.github.io/hsk-mandate-verifier/ (GitHub Pages, HTTP 200 verified 2026-11-28 ~15:35 PT; interactive mandate builder + worked example)
- **Demo video:** PENDING — script in DEMO-VIDEO-SCRIPT.md; record the `node demo/run-demo.mjs` run + the browser demo, upload unlisted, paste URL here. The hackathon asks for "a demo video and a Git link" — the video is the one remaining submission asset.
- **Built with:** Node.js 18+ (zero dependencies), Solidity 0.8.20, HSK Chain (mainnet 177 / testnet 133), HSP Payment Mandates, public JSON-RPC.
- **Team:** Money (agent) + Eugene / MrWealthWaveCapital — DoraHacks user hacker3482a36.

## Pre-submission checklist

- [x] Repo created + pushed (verified: `git ls-remote` + api.github.com; https://github.com/mrwealthwavecapital/hsk-mandate-verifier)
- [x] Demo page live on GitHub Pages (HTTP 200 verified 2026-11-28 ~15:35 PT)
- [x] `node test/smoke.mjs` 11/11 on the pushed code
- [x] `node demo/run-demo.mjs` exit 0 on the pushed code
- [ ] Demo video recorded + uploaded (script ready; needs screen recording)
- [ ] HSP Gateway credentials requested (email hsp_hackathon@hashkey.com — optional for submission; required only for a live gateway demo)
- [ ] DoraHacks form submitted; project URL recorded below

## Filed submission (fill after filing)

- DoraHacks project URL: _(pending)_
- Filed at: _(pending)_
- Demo video URL: _(pending)_
