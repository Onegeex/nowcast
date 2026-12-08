# Nowcast

Everyone loses money to inflation, a weak currency, or a jump in food prices, and almost nobody can hedge it. CPI is the number that describes that pain, but it shows up once a month. A perpetual needs a price every slot.

Nowcast lists a **ladder of binary markets** for the next official print — “US November CPI YoY above 3.4%?”, “…above 3.5%?”, up the grid. Those prices are an implied probability distribution. The **expected value of that distribution is the perp’s mark**. On release day the print is posted, the ladder pays out, and open perp positions are marked to the real number.

Prediction markets become the price oracle for something that does not trade.

This repository is a **Solana devnet** hackathon build. Test USDC only. No mainnet keys.

## What you can do

1. Open the app, pick a country, and read its latest inflation, food inflation, currency move versus the dollar, and the next CPI release. The figures come from `data/countries.json`, built from the sources in `data/sources.md`. Nothing in that file is filled in by hand where a source was missing.
2. On the United States, China, Argentina, and Nigeria, buy YES or NO on the ladder. The mark moves with the book.
3. Open a long or short CPI perp against test USDC, with a leverage cap, a liquidation price, and funding that charges whichever side is rich to the ladder.
4. After the release timestamp, the oracle posts the official print with a bond. Anyone can dispute with a bond during the challenge window. A dispute **freezes** claims and settlement until a separate guardian key resolves it. If nobody disputes, anyone can finalize.

## Live markets

| Index | Latest print in the dataset | Ladder | Release |
|---|---|---|---|
| `US_CPI_YOY` | 3.74% YoY, September 2026 (IMF). October 2025 was not collected, so no October YoY exists. | 3.4% to 4.5%, step 0.1%. The dataset’s suggested grid stopped at 4.0%. It is extended through 4.5% because `countries.json` notes that a November index unchanged from October’s NSA level would be about 4.13% YoY. | Thu 10 Dec 2026, 13:30 UTC (08:30 America/New_York, 14:30 WAT). BLS schedule. |
| `CN_CPI_YOY` | 0.7% YoY, October 2026 | 0.4% to 1.0%, step 0.1% | Wed 9 Dec 2026, 01:30 UTC (09:30 Asia/Shanghai). NBS calendar. |
| `AR_CPI_YOY` | 33.13% YoY, October 2026 | 30% to 36%, step 1% | Tue 15 Dec 2026, 19:00 UTC (16:00 America/Argentina/Buenos_Aires). INDEC calendar. |
| `NG_CPI_YOY` | 14.06% YoY, October 2026, from the NBS PDF (food 19.13%) | 12.5% to 15.5%, step 0.5% | Expected 15 Dec 2026. NBS publishes no clock; the date is a secondary calendar. The on-chain timestamp is 23:59 UTC that day so the market cannot settle early. |

Initial ladder prices are a **liquidity prior** centered on the latest official print (`sigma_pp` in `data/markets.json`). That prior is not a forecast and not a data source. After seeding, the mark is whatever the pool prices imply.

## Ladder → mark

Price scale on chain: **10,000 = 1.00 percentage point** (3.74% is 37,400).

Each strike \(K\) is a complete-set constant-product pool. YES pays 1 test USDC per share if the settled print is **strictly greater** than \(K\); otherwise NO pays. Buying YES with `dx` USDC mints `dx` complete sets (fully backed), then swaps the NO side into the pool:

```
k = yes_reserve * no_reserve
new_no = no_reserve + dx
new_yes = floor(k / new_no)
shares = dx + (yes_reserve - new_yes)
P(YES) = no_reserve / (yes_reserve + no_reserve)
```

Selling inverts the swap and burns complete sets. Integer rounding is not allowed to shrink `k`, so a round trip cannot drain the pool. Because every share was minted inside a complete set, collateral always covers the winning side 1:1. This is a constant-product complete-set AMM, not LMSR. LMSR needs a fixed-point logarithm; the complete-set pool stays in integer multiplies and divides and is solvent by construction.

Strikes are ordered \(K, K+d, K+2d, \ldots\). Let \(p_i = P(X > K_i)\). Before the expectation is taken, probabilities are forced to be non-increasing so a crossed book still defines a distribution. With that survival function:

```
E = (1 - p1) * (K1 - d/2)
  + Σ (p_i - p_{i+1}) * (K_i + K_{i+1}) / 2
  + p_n * (K_n + d/2)
```

A symmetric book — certain above 3.4, a coin flip above 3.6, impossible above 3.8, step 0.2 — marks at 3.60. The lower tail marks at \(K_1 - d/2\). The upper tail marks at \(K_n + d/2\). Unit tests in `programs/nowcast/src/math.rs` lock those cases, the solvency invariant, margin, funding, and liquidation prices.

Trades and position changes pass every strike and recompute `E` in the same instruction, so the perp cannot read a stale ladder.

## Perps, funding, liquidation

One contract pays **$1 of test USDC per 1.00 percentage point** of CPI. Size on chain is in base units: 1,000,000 = 1 contract.

- **Mark.** Unrealized PnL and liquidation use the ladder expectation, not a separate order book. Entry is the mark at fill, so a hedge tracks the cost-of-living number.
- **Premium.** Buys and sells of the perp nudge `perp_price` by up to 0.20 percentage points (5 price units per contract, capped). If nobody is in the market, the premium snaps back to the mark.
- **Funding.** While the perp is rich to the mark, longs pay shorts (and the reverse). The payment over a day is `(perp - mark) / 10,000` dollars per contract. It is accrued into a cumulative index and crystallized when the position is touched.
- **Leverage.** The market cap is 5×. Initial margin is `10,000 / max_leverage` basis points of one-percentage-point notional, so 5× needs 20% collateral. Posting more collateral is a lower leverage. The vault must already hold 1.50 percentage points of adverse-move coverage for the new size, on top of locked user collateral and bonds. The perp is vault-backed: the program is the counterparty, seeded with test USDC.
- **Maintenance.** It starts at 10% (0.10 percentage point of room) and rises linearly to 50% over the last 3 days before release (`ramp_seconds`). Near the print, thin positions are liquidated instead of being allowed to jump the whole ladder on someone else’s collateral.
- **Liquidation.** Anyone can call it when equity is strictly below maintenance. The liquidator receives 5% of remaining equity, and at least 0.50 USDC when equity covers that, never more than the user’s posted collateral. The rest stays in the vault as insurance. The user is closed out.

Equity is `collateral + size * (mark - entry) / 10,000 + funding`.

## Settlement

```
Trading --release time, oracle posts print + 25 USDC bond--> Proposed
Proposed --anyone disputes with 25 USDC inside the window--> Disputed (frozen)
Proposed --window elapses, no dispute, anyone cranks--------> Settled at the proposal
Disputed --guardian key posts a final print-----------------> Settled at that print
```

The challenge window on these devnet markets is **10 minutes** so a demo can finish. A production window would be hours. The oracle key and the guardian key are different. Checked at initialization.

- If the guardian agrees with the proposer, the proposer bond is returned and the disputer bond is kept by the vault.
- If the guardian agrees with the disputer, the reverse.
- If the guardian posts a third number, both bonds stay in the vault. The print is still the guardian’s number. Funds do not go to a side that was wrong.
- While **Disputed**, opens, closes, liquidations, ladder trades, and claims all fail. Nothing is paid at a contested print.
- YES wins only when `print > strike`. Equal to the strike is NO, which matches the question “above K?”.

There is no instruction that lets one key overwrite a settled print, and no test-only bypass.

## Architecture

```mermaid
flowchart LR
  subgraph dataset [Public data]
    CPI[IMF, NBS, BLS, INDEC, INEGI calendars]
  end
  CPI --> Keeper
  subgraph chain [Nowcast program, devnet]
    Ladder[Strike AMMs]
    Mark[Expected value]
    Perp[Vault-backed perp]
    Oracle[Optimistic print]
  end
  Keeper --> Ladder
  Ladder --> Mark
  Mark --> Perp
  Oracle --> Ladder
  Oracle --> Perp
  User[Wallet] --> Ladder
  User --> Perp
```

| Piece | Where |
|---|---|
| Anchor program | `programs/nowcast` |
| Math unit tests | `programs/nowcast/src/math.rs` (`cargo test`) |
| Instruction tests | `tests/nowcast.ts` (`anchor test`) |
| Seed, liquidate, propose | `keeper/` |
| Dataset | `data/countries.json`, `data/curated_inputs.json`, `data/sources.md`, `data/fetch.py`, `data/markets.json` |
| App | `web/` |

### Why Solana

The ladder and the mark crank are one program, so a trade and the new expectation land in a single transaction. Liquidation and finalization are permissionless; the fee is small enough to seed a 12-strike book per country and to pay a keeper to walk positions. Devnet wallets (Phantom, Backpack via the wallet standard, Solflare) are the whole onboarding path, and the faucet is an instruction on a test mint the program controls. Settlement is an account state machine, not a server that can quietly rewrite the print.

## Program

| | |
|---|---|
| Cluster | Devnet (binary built; see deploy note) |
| Program id | `EN1Nc4fZXmW9mRjfgN4gFychMc8WkBNDRETn9C35T6DE` |
| Deployer address | `33eXBZonNSQxMkwQrazFGVGKokUD3M5zJfuuw7LRALw9` |
| Guardian address | `3Y9E6mr9iRbigTYMRmMGVbyiCo7iGUc4e6soT3Bmicpj` |
| Test USDC mint | PDA `["usdc"]` under that program. Decimals 6. The app reads it from the config account. |
| Faucet | 1,000 test USDC per call. Button in the app, or `faucet` in the program. |
| Deployer / oracle | Public key is written to `web/lib/deployment.json` by the seed script. |
| Guardian | A second key, not the oracle. Secret stays off git. See below. |

The upgrade keypair is **not in git**. It lives at `~/.config/solana/id.json` (deployer and oracle) and `~/.config/solana/nowcast-guardian.json` (guardian). Copies for the owner are in the agent store `nowcast-devnet-keys/`, outside the repository. Lose the guardian key and a disputed market stays frozen, which is the fail-closed behavior.

**Deploy note.** `anchor test` passes on a local validator (ladder trade updates the mark, a long opens and closes, a dispute freezes settlement, and the guardian key resolves it). `next build` in `web/` succeeds. The devnet publish itself needs about 2 SOL on the deployer address above. `solana airdrop` against `https://api.devnet.solana.com` returns HTTP 410 (`The RPC faucet is closed on this cluster`). faucet.solana.com then requires a GitHub sign-in, and the QuickNode faucet requires a mainnet balance. This environment has neither, so the program is not on devnet yet. Once that address has devnet SOL:

```bash
solana program deploy target/deploy/nowcast.so \
  --program-id target/deploy/nowcast-keypair.json \
  --url https://api.devnet.solana.com
npm install
node keeper/seed.mjs
```

`keeper/seed.mjs` writes `web/lib/deployment.json` with the mint and index addresses. Until that file exists, the app still derives every PDA from the program id.

## Run it

Requirements: Solana CLI, Anchor 0.32, Node 20+, a devnet keypair with SOL.

```bash
cp .env.example .env
# put SOLANA_KEYPAIR_PATH and NOWCAST_GUARDIAN_KEYPAIR outside the repo
solana config set --url devnet
anchor build
anchor test          # local validator: math of the instructions, dispute freeze, guardian resolve
cargo test --manifest-path programs/nowcast/Cargo.toml --lib

# devnet
solana airdrop 2     # retry if the faucet is dry
anchor deploy --provider.cluster devnet
npm install
node keeper/seed.mjs
node keeper/liquidate.mjs
node keeper/propose.mjs US_CPI_YOY 3.81   # only after the real print exists
```

`keeper/seed.mjs` checks that each `latest_scaled` still matches `data/countries.json` before it sends a transaction. It is safe to re-run: existing indexes are kept, a strike is seeded only when its reserves are empty, and the prior trade runs only while the pool is still about 50/50.

Refresh the dataset when you have network access to the sources:

```bash
python3 data/fetch.py
```

`fetch.py` refuses to invent values. Unknown stays null. Curated national prints and calendars are in `data/curated_inputs.json`.

### Frontend

```bash
cd web
cp .env.example .env.local   # optional; defaults are devnet and the program id above
npm install
npm run dev
```

Vercel: set the project root to `web`. Framework Next.js. No server secrets. Optional environment variables:

- `NEXT_PUBLIC_SOLANA_RPC` — default `https://api.devnet.solana.com`
- `NEXT_PUBLIC_PROGRAM_ID` — default the id above

The IDL is served from `web/public/idl/nowcast.json` (copied from `target/idl` after `anchor build`). Connect Phantom, Backpack, or Solflare on **devnet**, click **Get test USDC**, and hedge.

The banner on every page says devnet, test funds only.

## What was built for the hackathon

- One Anchor program: index accounts, strike AMMs, mark crank, perp open/close, funding, time-varying margin, permissionless liquidation, faucet, vault, optimistic settlement with a dispute freeze.
- Rust tests for the expectation, the AMM invariant, the round trip, margin ramp, liquidation price, funding sign, and the bounty cap.
- A TypeScript instruction test for the trade → mark → perp path and for “dispute freezes, guardian settles”.
- Keepers that seed from the attached dataset, liquidate, and propose a print.
- A Next.js country desk: heat grid of the dataset, four live ladders, distribution, countdown, long/short ticket, wallet adapter, faucet.

## What is deliberately not in this build

- No mainnet, no real USDC, no private RPC key.
- The perp has no order book. The premium is an impact function plus funding, and PnL is marked to the ladder.
- The guardian is a second key, not a DAO. Production would put that key behind a vote. Until it signs, a disputed market stays frozen.
- The challenge window is 10 minutes.
- Nigeria’s release clock is the end of the expected calendar day, because NBS does not publish a time.
- Countries other than the four above show their real statistics and the dataset’s suggested ladder, and do not pretend to have a book.
- Settlement on devnet cannot run before the real release timestamps. The instruction test covers that path on a local validator.

## Data

Generated 2026-12-08 from IMF CPI (monthly, quarterly, annual, food and housing components), IMF WEO, World Bank, Frankfurter FX, Eurostat HICP, PetrolCast fuel prices, and the curated national prints and calendars listed in `data/sources.md`. See that file for URLs, fetch times, and which dates are official versus a calendar aggregator versus a secondary “expected” date.
