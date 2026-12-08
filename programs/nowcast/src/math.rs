//! Ladder mark, constant-product AMM, margin, and funding.
//!
//! Price scale: 10_000 = 1.00 percentage point (3.74% YoY is 37_400).
//! Probability scale: 1_000_000_000 = 100%.
//!
//! AMM (complete-set constant product). Each strike is a YES/NO pool.
//! Buying YES with `dx` USDC mints `dx` complete sets (backed 1:1), then
//! swaps the NO side into the pool for more YES:
//!
//!   k = yes_reserve * no_reserve
//!   new_no = no_reserve + dx
//!   new_yes = floor(k / new_no)
//!   shares_out = dx + (yes_reserve - new_yes)
//!   p_yes = no_reserve / (yes_reserve + no_reserve)
//!
//! Selling inverts that swap and burns complete sets. Integer rounding never
//! increases the pool's constant product, so the pool cannot be drained by a
//! round trip. Because every share was minted as part of a complete set,
//! collateral always equals the YES tokens in existence and the NO tokens in
//! existence. Resolution pays the winning side 1:1 from that collateral.
//!
//! Mark. Strikes K, K+d, ... are "CPI YoY > K" binaries. After forcing the
//! survival probabilities to be non-increasing, the implied expectation is
//!
//!   E = (1-p1)*(K1 - d/2)
//!     + sum_i (p_i - p_{i+1}) * (K_i + K_{i+1})/2
//!     + p_n * (K_n + d/2)
//!
//! Perp. Positions are marked to E (the ladder), not to a separate order book.
//! Order flow nudges `perp_price`. Funding pays
//! `(perp_price - mark) * dt / 1 day` dollars per 1.00 percentage point of
//! exposure, longs pay when the perp is rich. Maintenance margin rises linearly
//! from `base_mm_bps` to `max_mm_bps` over the last `ramp_seconds` before release.

pub const PRICE_SCALE: i128 = 10_000;
pub const PROB_SCALE: u128 = 1_000_000_000;
pub const FUNDING_PERIOD: i128 = 86_400;
pub const CONTRACT_SIZE: u64 = 1_000_000;
pub const IMPACT_PER_CONTRACT: i64 = 5;
pub const MAX_IMPACT: i64 = 2_000;
pub const PERP_BAND: i64 = 50_000;
pub const MAX_POSITION: u64 = 10_000 * CONTRACT_SIZE;

pub fn yes_probability(yes_reserve: u64, no_reserve: u64) -> u64 {
    let y = yes_reserve as u128;
    let n = no_reserve as u128;
    let d = y + n;
    if d == 0 {
        return (PROB_SCALE / 2) as u64;
    }
    ((n * PROB_SCALE) / d) as u64
}

/// Non-increasing envelope so a crossed ladder still has a valid survival function.
pub fn clamp_survival(probs: &mut [u64]) {
    for i in 1..probs.len() {
        if probs[i] > probs[i - 1] {
            probs[i] = probs[i - 1];
        }
    }
}

pub fn expected_price(first_strike: i64, step: i64, probs: &[u64]) -> Option<i64> {
    let n = probs.len();
    if n == 0 || step <= 0 {
        return None;
    }
    let scale = PROB_SCALE as i128;
    let d = step as i128;
    let k1 = first_strike as i128;
    let mut ev: i128 = 0;
    let p0 = probs[0] as i128;
    ev = ev.checked_add((scale - p0).checked_mul(k1 - d / 2)?)?;
    for i in 0..(n - 1) {
        let pi = probs[i] as i128;
        let pj = probs[i + 1] as i128;
        let w = pi - pj;
        let ki = k1 + d * (i as i128);
        let rep = ki + d / 2;
        ev = ev.checked_add(w.checked_mul(rep)?)?;
    }
    let pn = probs[n - 1] as i128;
    let kn = k1 + d * ((n as i128) - 1);
    ev = ev.checked_add(pn.checked_mul(kn + d / 2)?)?;
    Some((ev / scale) as i64)
}

pub fn quote_buy_yes(yes_r: u64, no_r: u64, usdc_in: u64) -> Option<(u64, u64, u64)> {
    if usdc_in == 0 || yes_r == 0 || no_r == 0 {
        return None;
    }
    let k = (yes_r as u128).checked_mul(no_r as u128)?;
    let new_no = (no_r as u128).checked_add(usdc_in as u128)?;
    if new_no > u64::MAX as u128 {
        return None;
    }
    let new_yes = k / new_no;
    if new_yes == 0 || new_yes >= yes_r as u128 || new_yes > u64::MAX as u128 {
        return None;
    }
    let from_pool = (yes_r as u128) - new_yes;
    let shares = (usdc_in as u128).checked_add(from_pool)?;
    if shares > u64::MAX as u128 {
        return None;
    }
    Some((new_yes as u64, new_no as u64, shares as u64))
}

pub fn quote_buy_no(yes_r: u64, no_r: u64, usdc_in: u64) -> Option<(u64, u64, u64)> {
    let (new_no, new_yes, shares) = quote_buy_yes(no_r, yes_r, usdc_in)?;
    Some((new_yes, new_no, shares))
}

pub fn isqrt(n: u128) -> u128 {
    if n == 0 {
        return 0;
    }
    let mut x = n;
    let mut y = x.div_ceil(2);
    while y < x {
        x = y;
        y = (x + n / x) / 2;
    }
    x
}

/// Sell YES shares back into a complete-set pool.
/// Returns (new_yes_reserve, new_no_reserve, usdc_out).
pub fn quote_sell_yes(yes_r: u64, no_r: u64, shares: u64) -> Option<(u64, u64, u64)> {
    if shares == 0 || yes_r == 0 || no_r == 0 {
        return None;
    }
    let ry = yes_r as u128;
    let rn = no_r as u128;
    let s = shares as u128;
    let sum = ry.checked_add(rn)?.checked_add(s)?;
    let four_s_rn = s.checked_mul(4)?.checked_mul(rn)?;
    let disc = sum.checked_mul(sum)?.checked_sub(four_s_rn)?;
    let root = isqrt(disc);
    if sum < root {
        return None;
    }
    let mut dx = (sum - root) / 2;
    if dx > s {
        dx = s;
    }
    if dx >= rn {
        dx = rn - 1;
    }
    let old_k = ry.checked_mul(rn)?;
    for _ in 0..8 {
        if dx == 0 {
            return None;
        }
        let new_no = rn - dx;
        let new_yes = ry + (s - dx);
        if new_yes <= u64::MAX as u128
            && new_no <= u64::MAX as u128
            && new_yes.checked_mul(new_no)? >= old_k
        {
            return Some((new_yes as u64, new_no as u64, dx as u64));
        }
        dx -= 1;
    }
    None
}

pub fn quote_sell_no(yes_r: u64, no_r: u64, shares: u64) -> Option<(u64, u64, u64)> {
    let (new_no, new_yes, usdc) = quote_sell_yes(no_r, yes_r, shares)?;
    Some((new_yes, new_no, usdc))
}

pub fn maintenance_bps(now: i64, release_ts: i64, ramp: i64, base: u16, maxb: u16) -> u64 {
    if ramp <= 0 || now >= release_ts {
        return maxb as u64;
    }
    let left = release_ts - now;
    if left >= ramp {
        return base as u64;
    }
    let elapsed = (ramp - left) as u128;
    let base = base as u128;
    let maxb = maxb as u128;
    let ramp = ramp as u128;
    (base + (maxb - base) * elapsed / ramp) as u64
}

pub fn pnl(size: i64, entry: i64, price: i64) -> Option<i128> {
    let dp = (price as i128).checked_sub(entry as i128)?;
    (size as i128).checked_mul(dp)?.checked_div(PRICE_SCALE)
}

pub fn equity(collateral: u64, size: i64, entry: i64, price: i64, funding: i128) -> Option<i128> {
    (collateral as i128)
        .checked_add(pnl(size, entry, price)?)?
        .checked_add(funding)
}

pub fn accrue_funding(cum: i128, perp: i64, mark: i64, dt: i64) -> Option<i128> {
    if dt <= 0 {
        return Some(cum);
    }
    let prem = (perp as i128).checked_sub(mark as i128)?;
    cum.checked_add(prem.checked_mul(dt as i128)?)
}

/// Positive means the position receives USDC. Longs pay when cum increased
/// (perp traded rich to the mark).
pub fn funding_payment(size: i64, cum_now: i128, cum_then: i128) -> Option<i128> {
    let delta = cum_now.checked_sub(cum_then)?;
    let numer = (-(size as i128)).checked_mul(delta)?;
    Some(numer / (FUNDING_PERIOD * PRICE_SCALE))
}

pub fn margin_requirement(size_abs: u64, mm_bps: u64) -> Option<u64> {
    let v = (size_abs as u128).checked_mul(mm_bps as u128)? / 10_000u128;
    u64::try_from(v).ok()
}

pub fn liquidation_price(
    size: i64,
    entry: i64,
    collateral: u64,
    funding_pnl: i128,
    mm_bps: u64,
) -> Option<i64> {
    if size == 0 {
        return None;
    }
    let mm = margin_requirement(size.unsigned_abs(), mm_bps)? as i128;
    let rhs = mm.checked_sub(collateral as i128)?.checked_sub(funding_pnl)?;
    let numer = rhs.checked_mul(PRICE_SCALE)?;
    let delta = numer / (size as i128);
    let delta_i = i64::try_from(delta).ok()?;
    entry.checked_add(delta_i)
}

/// 5% of remaining equity, at least 0.50 USDC when equity covers it,
/// never more than equity or posted collateral.
pub fn liquidation_bounty(equity: i128, collateral: u64) -> u64 {
    if equity <= 0 {
        return 0;
    }
    let equity_pos = equity as u64;
    let mut bounty = equity_pos / 20;
    if equity_pos >= 500_000 {
        bounty = bounty.max(500_000);
    }
    bounty.min(equity_pos).min(collateral)
}

pub fn impact_units(size_abs: u64) -> i64 {
    let contracts = (size_abs / CONTRACT_SIZE) as i64;
    contracts.saturating_mul(IMPACT_PER_CONTRACT).min(MAX_IMPACT)
}

pub fn nudge_perp(perp: i64, mark: i64, size_abs: u64, long_pressure: bool) -> i64 {
    let impact = impact_units(size_abs);
    let next = if long_pressure {
        perp.saturating_add(impact)
    } else {
        perp.saturating_sub(impact)
    };
    let lo = mark.saturating_sub(PERP_BAND);
    let hi = mark.saturating_add(PERP_BAND);
    next.clamp(lo, hi)
}

pub fn print_in_range(print: i64) -> bool {
    (-500_000..=50_000_000).contains(&print)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn p(x: f64) -> u64 {
        (x * PROB_SCALE as f64).round() as u64
    }

    #[test]
    fn ev_centers_on_middle_strike() {
        // P(>3.4)=1, P(>3.6)=0.5, P(>3.8)=0 on a 0.20 step ladder => 3.60%.
        let probs = [p(1.0), p(0.5), p(0.0)];
        let ev = expected_price(34_000, 2_000, &probs).unwrap();
        assert_eq!(ev, 36_000);
    }

    #[test]
    fn ev_tails() {
        let zeros = [0u64, 0, 0];
        assert_eq!(expected_price(34_000, 2_000, &zeros).unwrap(), 33_000);
        let ones = [p(1.0), p(1.0), p(1.0)];
        assert_eq!(expected_price(34_000, 2_000, &ones).unwrap(), 39_000);
    }

    #[test]
    fn clamp_removes_inversion() {
        let mut probs = [p(0.40), p(0.55), p(0.20)];
        clamp_survival(&mut probs);
        assert!(probs[1] <= probs[0]);
        assert!(probs[2] <= probs[1]);
        assert_eq!(probs[0], p(0.40));
        assert_eq!(probs[2], p(0.20));
    }

    #[test]
    fn fifty_fifty_price_and_buy_yes_lifts_it() {
        assert_eq!(yes_probability(1_000_000, 1_000_000), p(0.5));
        let (y, n, shares) = quote_buy_yes(1_000_000, 1_000_000, 100_000).unwrap();
        assert!(shares > 100_000);
        assert!(yes_probability(y, n) > p(0.5));
        let (y2, n2, _) = quote_buy_no(1_000_000, 1_000_000, 100_000).unwrap();
        assert!(yes_probability(y2, n2) < p(0.5));
    }

    #[test]
    fn buys_preserve_complete_set_backing() {
        let mut y = 5_000_000u64;
        let mut n = 5_000_000u64;
        let mut col = 5_000_000u64;
        let mut user_yes = 0u64;
        let mut user_no = 0u64;
        let mut seed = 1u64;
        for _ in 0..40 {
            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
            let amt = (seed % 250_000) + 1_000;
            if seed % 2 == 0 {
                let Some((ny, nn, sh)) = quote_buy_yes(y, n, amt) else { continue };
                y = ny;
                n = nn;
                col += amt;
                user_yes += sh;
            } else {
                let Some((ny, nn, sh)) = quote_buy_no(y, n, amt) else { continue };
                y = ny;
                n = nn;
                col += amt;
                user_no += sh;
            }
            assert_eq!(y as u128 + user_yes as u128, col as u128, "yes backing");
            assert_eq!(n as u128 + user_no as u128, col as u128, "no backing");
        }
    }

    #[test]
    fn round_trip_does_not_profit_and_stays_backed() {
        let mut y = 1_000_000u64;
        let mut n = 1_000_000u64;
        let mut col = 1_000_000u64;
        let mut user_yes = 0u64;
        let dx = 50_000u64;
        let (ny, nn, sh) = quote_buy_yes(y, n, dx).unwrap();
        y = ny;
        n = nn;
        col += dx;
        user_yes += sh;
        let (ny, nn, out) = quote_sell_yes(y, n, user_yes).unwrap();
        assert!(out <= dx, "round trip extracted value: paid {dx} got {out}");
        y = ny;
        n = nn;
        col -= out;
        user_yes = 0;
        assert_eq!(y as u128 + user_yes as u128, col as u128);
        assert_eq!(n as u128, col as u128);
        assert!(y > 0 && n > 0);
    }

    #[test]
    fn margin_ramps_into_the_release() {
        assert_eq!(maintenance_bps(0, 10_000, 1_000, 1_000, 5_000), 1_000);
        assert_eq!(maintenance_bps(9_500, 10_000, 1_000, 1_000, 5_000), 3_000);
        assert_eq!(maintenance_bps(10_000, 10_000, 1_000, 1_000, 5_000), 5_000);
        assert_eq!(maintenance_bps(12_000, 10_000, 1_000, 1_000, 5_000), 5_000);
    }

    #[test]
    fn liquidation_prices_bracket_entry() {
        let size = 100_000_000i64;
        let entry = 37_400i64;
        let collateral = 20_000_000u64;
        let long_px = liquidation_price(size, entry, collateral, 0, 1_000).unwrap();
        let short_px = liquidation_price(-size, entry, collateral, 0, 1_000).unwrap();
        assert_eq!(long_px, 36_400);
        assert_eq!(short_px, 38_400);
        let long_eq = equity(collateral, size, entry, long_px, 0).unwrap();
        let short_eq = equity(collateral, -size, entry, short_px, 0).unwrap();
        let mm = margin_requirement(size as u64, 1_000).unwrap() as i128;
        assert_eq!(long_eq, mm);
        assert_eq!(short_eq, mm);
    }

    #[test]
    fn funding_charges_the_rich_side() {
        let size = 100_000_000i64;
        let cum = accrue_funding(0, 38_400, 37_400, 86_400).unwrap();
        let long_pay = funding_payment(size, cum, 0).unwrap();
        let short_pay = funding_payment(-size, cum, 0).unwrap();
        assert_eq!(long_pay, -10_000_000);
        assert_eq!(short_pay, 10_000_000);
        assert_eq!(funding_payment(size, 0, 0).unwrap(), 0);
    }

    #[test]
    fn bounty_is_bounded_by_equity() {
        assert_eq!(liquidation_bounty(-1, 1_000_000), 0);
        assert_eq!(liquidation_bounty(10_000_000, 20_000_000), 500_000);
        assert!(liquidation_bounty(100_000, 100_000) <= 100_000);
    }
}
