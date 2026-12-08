# Nowcast

**Live:** https://nowcast-one.vercel.app · **Code:** https://github.com/Onegeex/nowcast · **Program (devnet):** `EN1Nc4fZXmW9mRjfgN4gFychMc8WkBNDRETn9C35T6DE`

## The problem

Everyone pays for inflation, and almost nobody can hedge it. A shop owner in Lagos, a saver in Buenos Aires and a renter in London all lose money when prices rise faster than they planned for. Professional desks hedge with CPI swaps and inflation-linked bonds. Ordinary people and small businesses have nothing.

Nobody has built a CPI perp because the index updates once a month, and a perp needs a price every slot.

## What Nowcast does

For each upcoming CPI release, Nowcast runs a **ladder of yes/no markets**: "US November CPI YoY above 3.4%? above 3.5%? …". The YES prices form a survival curve, which is an implied probability distribution for the print. **The expected value of that distribution is the perp's live mark.**

- **Ladder:** constant-product complete-set pools, paid in test USDC and fully collateralised by construction.
- **Mark:** computed on chain from every strike in the same instruction as each trade. Prices are forced non-increasing first, so a crossed book still defines a valid distribution.
- **Perp:** $1 per percentage point per contract, vault-backed, 5× max, funding that charges whichever side trades rich to the ladder.
- **Release-day risk:** maintenance margin ramps from 10% to 50% over the last three days, so thin positions are liquidated before the print rather than jumping through it. Liquidation is permissionless.
- **Settlement:** an optimistic oracle posts the print with a 25 USDC bond. Anyone can dispute with a bond, which freezes the market until a separate guardian key resolves it. With no dispute, anyone finalizes, the ladder pays out, and perps mark to the print.

Four live desks: **United States, China, Argentina, Nigeria**, seeded from official CPI data and release calendars. 218 economies are browsable.

## What the hedge actually does

A perp prices in what the market already expects, so a long position pays out on **inflation above expectations**. In effect it lets you lock in today's expected inflation rate, the same economics as a CPI swap or an inflation-linked bond's breakeven. Surprises are where people get hurt most: currency shocks, food-price spikes, policy changes.

## Why Solana

The mark recomputes across up to 16 strike accounts in every trade, and funding accrues continuously. That only works with cheap, fast transactions. Sub-cent fees make $1-per-point contracts and 10-USDC ladder tickets viable for retail users anywhere.

## Prior art and what is new

Parcl proved perps on non-traded indexes work on Solana, but it relies on a daily data feed. Monthly macro prints have no such feed. Nowcast's contribution is **prediction markets as the price oracle for a perp**, which works for any scheduled official number: CPI, rent indexes, fuel prices, FX fixings.

## Honest limits (devnet build)

- Test USDC only. The oracle and guardian are single keys; production would use staked or committee resolution.
- Thin ladders can be pushed. The production design adds a time-weighted mark, liquidity-weighted rungs and a per-update move cap.
- The in-app **release-day replay** is a client-side simulation. The on-chain propose → dispute → finalize path is covered by the program's tests and runs live on each market's release date.

Built with Anchor and Next.js. RPC by Helius.
