use anchor_lang::prelude::*;

pub const STATUS_TRADING: u8 = 0;
pub const STATUS_PROPOSED: u8 = 1;
pub const STATUS_DISPUTED: u8 = 2;
pub const STATUS_SETTLED: u8 = 3;

pub const MAX_STRIKES: usize = 16;

/// 1_000 test USDC (6 decimals) per faucet call.
pub const FAUCET_CAP: u64 = 1_000_000_000;
pub const PROPOSER_BOND: u64 = 25_000_000;
pub const DISPUTE_BOND: u64 = 25_000_000;

#[account]
pub struct Config {
    pub authority: Pubkey,
    pub oracle: Pubkey,
    pub guardian: Pubkey,
    pub usdc_mint: Pubkey,
    pub bump: u8,
    /// Sum of collateral posted against open perp positions.
    pub collateral_locked: u64,
    /// Proposer and disputer bonds currently sitting in the vault.
    pub bond_locked: u64,
}

impl Config {
    pub const SPACE: usize = 256;
}

#[account]
pub struct Index {
    pub authority: Pubkey,
    pub symbol: [u8; 16],
    pub iso3: [u8; 3],
    pub bump: u8,
    pub strike_count: u8,
    pub seeded_strikes: u8,
    pub status: u8,
    /// Latest official print, price scale (1.00% = 10_000). Informational.
    pub latest_print: i64,
    pub release_ts: i64,
    pub first_strike: i64,
    pub step: i64,
    pub mark_price: i64,
    pub perp_price: i64,
    /// Sum over time of (perp_price - mark_price) * seconds.
    pub cum_funding: i128,
    pub last_funding_ts: i64,
    pub oi_long: u64,
    pub oi_short: u64,
    pub max_leverage: u16,
    pub base_mm_bps: u16,
    pub max_mm_bps: u16,
    pub ramp_seconds: i64,
    pub challenge_window: i64,
    pub proposer: Pubkey,
    pub proposed_print: i64,
    pub propose_ts: i64,
    pub proposer_bond: u64,
    pub disputer: Pubkey,
    pub disputed_print: i64,
    pub dispute_bond: u64,
    pub settled_print: i64,
}

impl Index {
    pub const SPACE: usize = 512;
}

#[account]
pub struct Strike {
    pub index: Pubkey,
    pub id: u8,
    pub bump: u8,
    /// Threshold K in price scale. YES pays if the print is strictly greater.
    pub strike_price: i64,
    pub yes_reserve: u64,
    pub no_reserve: u64,
    /// USDC backing complete sets. 1 share of the winning side redeems 1 base unit.
    pub collateral: u64,
}

impl Strike {
    pub const SPACE: usize = 128;
}

#[account]
pub struct ShareAccount {
    pub owner: Pubkey,
    pub strike: Pubkey,
    pub yes_shares: u64,
    pub no_shares: u64,
    pub bump: u8,
}

impl ShareAccount {
    pub const SPACE: usize = 128;
}

#[account]
pub struct Position {
    pub owner: Pubkey,
    pub index: Pubkey,
    /// Positive long, negative short. 1_000_000 = 1 contract = $1 per 1.00 percentage point.
    pub size: i64,
    pub collateral: u64,
    /// Mark at which PnL is zero.
    pub entry_price: i64,
    pub last_cum_funding: i128,
    /// Funding already crystallized when size changed, in USDC base units.
    pub realized_funding: i128,
    pub bump: u8,
    pub open: u8,
}

impl Position {
    pub const SPACE: usize = 256;
}
