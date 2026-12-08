use anchor_lang::prelude::*;

#[error_code]
pub enum NowcastError {
    #[msg("Amount is zero")]
    ZeroAmount,
    #[msg("Faucet amount exceeds the per-call cap")]
    FaucetCap,
    #[msg("Oracle and guardian must be different keys")]
    GuardianIsOracle,
    #[msg("Invalid market parameters")]
    BadParams,
    #[msg("Strike account does not belong to this ladder")]
    BadStrike,
    #[msg("Market is not in trading status")]
    MarketFrozen,
    #[msg("Market is disputed; funds stay frozen until the guardian resolves")]
    Disputed,
    #[msg("Ladder is not fully seeded")]
    NotSeeded,
    #[msg("Math overflow or invalid AMM quote")]
    Math,
    #[msg("Leverage exceeds the market cap")]
    LeverageTooHigh,
    #[msg("Margin below the requirement")]
    InsufficientMargin,
    #[msg("Vault cannot cover this payoff")]
    InsufficientVault,
    #[msg("Close the existing position before opening the other side")]
    CloseFirst,
    #[msg("No open position")]
    NoPosition,
    #[msg("Position is above the maintenance requirement")]
    NotLiquidatable,
    #[msg("Too early for this settlement step")]
    TooEarly,
    #[msg("Challenge window has elapsed")]
    WindowElapsed,
    #[msg("Print is outside the accepted range")]
    BadPrint,
    #[msg("Dispute must name a different print")]
    SamePrint,
    #[msg("Nothing to claim")]
    NothingToClaim,
    #[msg("Open interest is still outstanding")]
    OpenInterest,
    #[msg("Insufficient outcome shares")]
    InsufficientShares,
    #[msg("Strike is already seeded")]
    AlreadySeeded,
    #[msg("Position size is below 1 contract or above the cap")]
    BadSize,
    #[msg("Release time has passed")]
    ReleasePassed,
}
