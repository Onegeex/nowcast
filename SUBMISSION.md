# Nowcast

Nowcast lets anyone go long or short a country's cost of living. CPI is published once a month, so a perpetual needs a live mark. For each upcoming print, Nowcast runs a ladder of binary markets ("US November CPI YoY above 3.4%? above 3.5%? …"). The prices are an implied distribution. Their expected value is the perp's mark. On release day an optimistic oracle posts the official print, the ladder resolves, and the perp snaps to that number.

This is a Solana devnet product: one Anchor program, a capped test-USDC faucet, four live ladders (United States, China, Argentina, Nigeria) seeded from official CPI and release calendars, and a Next.js app where you pick a country and hedge it.

**Program:** `EN1Nc4fZXmW9mRjfgN4gFychMc8WkBNDRETn9C35T6DE` (devnet)

**Track fit:** prediction markets are the oracle for perps on something that does not trade.
