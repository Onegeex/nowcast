//! Nowcast: CPI ladders as the mark price for cost-of-living perps.
//!
//! Devnet only. The vault and the ladder are custodied by the config PDA.
//! Settlement is an optimistic oracle: the authorized oracle posts a print
//! with a bond, anyone can dispute with a bond inside the challenge window,
//! and a disputed market stays frozen until a separate guardian key resolves
//! it. If nobody disputes, anyone can finalize after the window.

use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{self, Mint, MintTo, Token, TokenAccount, Transfer},
};

mod errors;
mod math;
mod state;

use errors::*;
use math::*;
use state::*;

declare_id!("EN1Nc4fZXmW9mRjfgN4gFychMc8WkBNDRETn9C35T6DE");

#[program]
pub mod nowcast {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, oracle: Pubkey, guardian: Pubkey) -> Result<()> {
        require!(oracle != guardian, NowcastError::GuardianIsOracle);
        let cfg = &mut ctx.accounts.config;
        cfg.authority = ctx.accounts.payer.key();
        cfg.oracle = oracle;
        cfg.guardian = guardian;
        cfg.usdc_mint = ctx.accounts.usdc_mint.key();
        cfg.bump = ctx.bumps.config;
        cfg.collateral_locked = 0;
        cfg.bond_locked = 0;
        msg!("nowcast initialized");
        Ok(())
    }

    pub fn faucet(ctx: Context<Faucet>, amount: u64) -> Result<()> {
        require!(amount > 0 && amount <= FAUCET_CAP, NowcastError::FaucetCap);
        let bump = [ctx.accounts.config.bump];
        let seeds: &[&[u8]] = &[b"config", &bump];
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.usdc_mint.to_account_info(),
                    to: ctx.accounts.user_ata.to_account_info(),
                    authority: ctx.accounts.config.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
        Ok(())
    }

    pub fn create_index(
        ctx: Context<CreateIndex>,
        symbol: [u8; 16],
        iso3: [u8; 3],
        latest_print: i64,
        release_ts: i64,
        first_strike: i64,
        step: i64,
        strike_count: u8,
        max_leverage: u16,
        base_mm_bps: u16,
        max_mm_bps: u16,
        ramp_seconds: i64,
        challenge_window: i64,
    ) -> Result<()> {
        require!(
            (1..=MAX_STRIKES as u8).contains(&strike_count),
            NowcastError::BadParams
        );
        require!(step > 0, NowcastError::BadParams);
        require!((1..=10).contains(&max_leverage), NowcastError::BadParams);
        let im = 10_000u16 / max_leverage;
        require!(
            base_mm_bps >= 100 && base_mm_bps < im,
            NowcastError::BadParams
        );
        require!(
            max_mm_bps > im && max_mm_bps <= 20_000,
            NowcastError::BadParams
        );
        require!(
            (60..=2_592_000).contains(&ramp_seconds),
            NowcastError::BadParams
        );
        require!(
            (60..=604_800).contains(&challenge_window),
            NowcastError::BadParams
        );
        require!(symbol.iter().any(|b| *b != 0), NowcastError::BadParams);
        require!(print_in_range(latest_print), NowcastError::BadPrint);
        let span = (strike_count as i64 - 1)
            .checked_mul(step)
            .ok_or(math_err())?;
        let _last = first_strike.checked_add(span).ok_or(math_err())?;

        let now = Clock::get()?.unix_timestamp;
        let index = &mut ctx.accounts.index;
        index.authority = ctx.accounts.authority.key();
        index.symbol = symbol;
        index.iso3 = iso3;
        index.bump = ctx.bumps.index;
        index.strike_count = strike_count;
        index.seeded_strikes = 0;
        index.status = STATUS_TRADING;
        index.latest_print = latest_print;
        index.release_ts = release_ts;
        index.first_strike = first_strike;
        index.step = step;
        index.mark_price = latest_print;
        index.perp_price = latest_print;
        index.cum_funding = 0;
        index.last_funding_ts = now;
        index.oi_long = 0;
        index.oi_short = 0;
        index.max_leverage = max_leverage;
        index.base_mm_bps = base_mm_bps;
        index.max_mm_bps = max_mm_bps;
        index.ramp_seconds = ramp_seconds;
        index.challenge_window = challenge_window;
        index.proposer = Pubkey::default();
        index.proposed_print = 0;
        index.propose_ts = 0;
        index.proposer_bond = 0;
        index.disputer = Pubkey::default();
        index.disputed_print = 0;
        index.dispute_bond = 0;
        index.settled_print = 0;
        Ok(())
    }

    pub fn init_strike(ctx: Context<InitStrike>, id: u8) -> Result<()> {
        let index = &ctx.accounts.index;
        require!(id < index.strike_count, NowcastError::BadParams);
        let price = index
            .first_strike
            .checked_add(
                index
                    .step
                    .checked_mul(id as i64)
                    .ok_or(math_err())?,
            )
            .ok_or(math_err())?;
        let strike = &mut ctx.accounts.strike;
        strike.index = index.key();
        strike.id = id;
        strike.bump = ctx.bumps.strike;
        strike.strike_price = price;
        strike.yes_reserve = 0;
        strike.no_reserve = 0;
        strike.collateral = 0;
        Ok(())
    }

    pub fn seed_strike(ctx: Context<SeedStrike>, amount: u64) -> Result<()> {
        require!(amount > 0, NowcastError::ZeroAmount);
        let strike = &mut ctx.accounts.strike;
        require!(
            strike.yes_reserve == 0 && strike.no_reserve == 0,
            NowcastError::AlreadySeeded
        );
        pay_in(
            &ctx.accounts.token_program,
            &ctx.accounts.authority_ata,
            &ctx.accounts.strike_vault,
            &ctx.accounts.authority,
            amount,
        )?;
        strike.yes_reserve = amount;
        strike.no_reserve = amount;
        strike.collateral = amount;
        let index = &mut ctx.accounts.index;
        index.seeded_strikes = index
            .seeded_strikes
            .checked_add(1)
            .ok_or(math_err())?;
        require!(
            index.seeded_strikes <= index.strike_count,
            NowcastError::BadParams
        );
        Ok(())
    }

    pub fn buy<'info>(
        ctx: Context<'_, '_, 'info, 'info, Buy<'info>>,
        is_yes: bool,
        usdc_in: u64,
    ) -> Result<()> {
        require!(usdc_in > 0, NowcastError::ZeroAmount);
        let index_key = ctx.accounts.index.key();
        require!(
            ctx.accounts.index.status == STATUS_TRADING,
            NowcastError::MarketFrozen
        );
        {
            let strike = &ctx.accounts.strike;
            require!(
                strike.yes_reserve > 0 && strike.no_reserve > 0,
                NowcastError::NotSeeded
            );
            let (ny, nn, shares) = if is_yes {
                quote_buy_yes(strike.yes_reserve, strike.no_reserve, usdc_in).ok_or(math_err())?
            } else {
                quote_buy_no(strike.yes_reserve, strike.no_reserve, usdc_in).ok_or(math_err())?
            };
            pay_in(
                &ctx.accounts.token_program,
                &ctx.accounts.user_ata,
                &ctx.accounts.strike_vault,
                &ctx.accounts.user,
                usdc_in,
            )?;
            let strike = &mut ctx.accounts.strike;
            strike.yes_reserve = ny;
            strike.no_reserve = nn;
            strike.collateral = strike.collateral.checked_add(usdc_in).ok_or(math_err())?;
            let share = &mut ctx.accounts.share;
            if share.owner == Pubkey::default() {
                share.owner = ctx.accounts.user.key();
                share.strike = strike.key();
                share.bump = ctx.bumps.share;
            }
            if is_yes {
                share.yes_shares = share.yes_shares.checked_add(shares).ok_or(math_err())?;
            } else {
                share.no_shares = share.no_shares.checked_add(shares).ok_or(math_err())?;
            }
        }
        let touched_id = ctx.accounts.strike.id;
        let touched_key = ctx.accounts.strike.key();
        let yes_r = ctx.accounts.strike.yes_reserve;
        let no_r = ctx.accounts.strike.no_reserve;
        refresh_mark(
            &mut ctx.accounts.index,
            &index_key,
            ctx.remaining_accounts,
            Some((touched_id, touched_key, yes_r, no_r)),
        )?;
        Ok(())
    }

    pub fn sell<'info>(
        ctx: Context<'_, '_, 'info, 'info, Buy<'info>>,
        is_yes: bool,
        shares: u64,
    ) -> Result<()> {
        require!(shares > 0, NowcastError::ZeroAmount);
        let index_key = ctx.accounts.index.key();
        require!(
            ctx.accounts.index.status == STATUS_TRADING,
            NowcastError::MarketFrozen
        );
        let usdc_out = {
            let strike = &ctx.accounts.strike;
            let share = &ctx.accounts.share;
            if is_yes {
                require!(share.yes_shares >= shares, NowcastError::InsufficientShares);
            } else {
                require!(share.no_shares >= shares, NowcastError::InsufficientShares);
            }
            let (ny, nn, out) = if is_yes {
                quote_sell_yes(strike.yes_reserve, strike.no_reserve, shares).ok_or(math_err())?
            } else {
                quote_sell_no(strike.yes_reserve, strike.no_reserve, shares).ok_or(math_err())?
            };
            require!(strike.collateral >= out, NowcastError::InsufficientVault);
            pay_out(
                &ctx.accounts.token_program,
                &ctx.accounts.strike_vault,
                &ctx.accounts.user_ata,
                &ctx.accounts.config,
                out,
            )?;
            let strike = &mut ctx.accounts.strike;
            strike.yes_reserve = ny;
            strike.no_reserve = nn;
            strike.collateral = strike.collateral.checked_sub(out).ok_or(math_err())?;
            let share = &mut ctx.accounts.share;
            if is_yes {
                share.yes_shares = share.yes_shares.checked_sub(shares).ok_or(math_err())?;
            } else {
                share.no_shares = share.no_shares.checked_sub(shares).ok_or(math_err())?;
            }
            out
        };
        let _ = usdc_out;
        let touched_id = ctx.accounts.strike.id;
        let touched_key = ctx.accounts.strike.key();
        let yes_r = ctx.accounts.strike.yes_reserve;
        let no_r = ctx.accounts.strike.no_reserve;
        refresh_mark(
            &mut ctx.accounts.index,
            &index_key,
            ctx.remaining_accounts,
            Some((touched_id, touched_key, yes_r, no_r)),
        )?;
        Ok(())
    }

    pub fn crank_mark<'info>(ctx: Context<'_, '_, 'info, 'info, CrankMark<'info>>) -> Result<()> {
        let status = ctx.accounts.index.status;
        require!(
            status == STATUS_TRADING || status == STATUS_PROPOSED,
            NowcastError::MarketFrozen
        );
        let key = ctx.accounts.index.key();
        touch_funding(&mut ctx.accounts.index)?;
        refresh_mark(&mut ctx.accounts.index, &key, ctx.remaining_accounts, None)?;
        Ok(())
    }

    pub fn crank_funding(ctx: Context<CrankFunding>) -> Result<()> {
        touch_funding(&mut ctx.accounts.index)?;
        Ok(())
    }

    pub fn deposit_insurance(ctx: Context<DepositInsurance>, amount: u64) -> Result<()> {
        require!(amount > 0, NowcastError::ZeroAmount);
        pay_in(
            &ctx.accounts.token_program,
            &ctx.accounts.user_ata,
            &ctx.accounts.vault,
            &ctx.accounts.user,
            amount,
        )?;
        Ok(())
    }

    pub fn open_position<'info>(
        ctx: Context<'_, '_, 'info, 'info, OpenPosition<'info>>,
        is_long: bool,
        size: u64,
        collateral: u64,
    ) -> Result<()> {
        require!(collateral > 0, NowcastError::ZeroAmount);
        require!(
            size >= CONTRACT_SIZE && size <= MAX_POSITION,
            NowcastError::BadSize
        );
        let index_key = ctx.accounts.index.key();
        require!(
            ctx.accounts.index.status == STATUS_TRADING,
            NowcastError::MarketFrozen
        );
        require!(
            ctx.accounts.index.seeded_strikes == ctx.accounts.index.strike_count,
            NowcastError::NotSeeded
        );
        touch_funding(&mut ctx.accounts.index)?;
        refresh_mark(
            &mut ctx.accounts.index,
            &index_key,
            ctx.remaining_accounts,
            None,
        )?;
        let now = Clock::get()?.unix_timestamp;
        require!(now < ctx.accounts.index.release_ts, NowcastError::ReleasePassed);

        let mark = ctx.accounts.index.mark_price;
        let cum = ctx.accounts.index.cum_funding;
        let pos = &mut ctx.accounts.position;
        if pos.open == 0 || pos.size == 0 {
            pos.owner = ctx.accounts.user.key();
            pos.index = index_key;
            pos.bump = ctx.bumps.position;
            pos.open = 1;
            pos.size = 0;
            pos.collateral = 0;
            pos.entry_price = mark;
            pos.realized_funding = 0;
            pos.last_cum_funding = cum;
        } else {
            require!(pos.owner == ctx.accounts.user.key(), NowcastError::NoPosition);
            let existing_long = pos.size > 0;
            require!(existing_long == is_long, NowcastError::CloseFirst);
            realize_funding(pos, cum)?;
        }

        let old_abs = pos.size.unsigned_abs();
        let new_abs = old_abs.checked_add(size).ok_or(math_err())?;
        require!(new_abs <= MAX_POSITION, NowcastError::BadSize);
        let entry = weighted_entry(pos.entry_price, old_abs, mark, size)?;
        let signed: i64 = if is_long {
            i64::try_from(new_abs).map_err(|_| math_err())?
        } else {
            -i64::try_from(new_abs).map_err(|_| math_err())?
        };

        let im_bps = 10_000u64 / (ctx.accounts.index.max_leverage as u64);
        let new_collateral = pos.collateral.checked_add(collateral).ok_or(math_err())?;
        require!(
            (new_collateral as u128) * 10_000u128 >= (new_abs as u128) * (im_bps as u128),
            NowcastError::LeverageTooHigh
        );

        let mm = maintenance_bps(
            now,
            ctx.accounts.index.release_ts,
            ctx.accounts.index.ramp_seconds,
            ctx.accounts.index.base_mm_bps,
            ctx.accounts.index.max_mm_bps,
        );
        let required = margin_requirement(new_abs, mm).ok_or(math_err())?;
        // Funding checkpoint was just set, so unsettled funding is zero.
        let eq = equity(new_collateral, signed, entry, mark, pos.realized_funding).ok_or(math_err())?;
        require!(eq >= required as i128, NowcastError::InsufficientMargin);

        let vault_amount = ctx.accounts.vault.amount;
        let locked = ctx
            .accounts
            .config
            .collateral_locked
            .checked_add(ctx.accounts.config.bond_locked)
            .ok_or(math_err())?;
        require!(vault_amount >= locked, NowcastError::InsufficientVault);
        let surplus = vault_amount - locked;
        let need = (size as u128) * 15_000u128 / 10_000u128;
        require!(surplus as u128 >= need, NowcastError::InsufficientVault);

        pay_in(
            &ctx.accounts.token_program,
            &ctx.accounts.user_ata,
            &ctx.accounts.vault,
            &ctx.accounts.user,
            collateral,
        )?;

        pos.collateral = new_collateral;
        pos.size = signed;
        pos.entry_price = entry;
        pos.open = 1;

        let index = &mut ctx.accounts.index;
        if is_long {
            index.oi_long = index.oi_long.checked_add(size).ok_or(math_err())?;
        } else {
            index.oi_short = index.oi_short.checked_add(size).ok_or(math_err())?;
        }
        index.perp_price = nudge_perp(index.perp_price, index.mark_price, size, is_long);
        ctx.accounts.config.collateral_locked = ctx
            .accounts
            .config
            .collateral_locked
            .checked_add(collateral)
            .ok_or(math_err())?;
        emit!(PositionOpened {
            index: index_key,
            owner: ctx.accounts.user.key(),
            size: signed,
            collateral: new_collateral,
            entry_price: entry,
            mark_price: mark,
        });
        Ok(())
    }

    pub fn close_position<'info>(
        ctx: Context<'_, '_, 'info, 'info, ClosePosition<'info>>,
    ) -> Result<()> {
        settle_position(ctx, false)?;
        Ok(())
    }

    pub fn liquidate<'info>(ctx: Context<'_, '_, 'info, 'info, Liquidate<'info>>) -> Result<()> {
        let index_key = ctx.accounts.index.key();
        let status = ctx.accounts.index.status;
        require!(
            status == STATUS_TRADING || status == STATUS_PROPOSED,
            NowcastError::MarketFrozen
        );
        require!(
            ctx.accounts.position.open == 1 && ctx.accounts.position.size != 0,
            NowcastError::NoPosition
        );
        touch_funding(&mut ctx.accounts.index)?;
        refresh_mark(&mut ctx.accounts.index, &index_key, ctx.remaining_accounts, None)?;
        let now = Clock::get()?.unix_timestamp;
        let mark = ctx.accounts.index.mark_price;
        let cum = ctx.accounts.index.cum_funding;
        realize_funding(&mut ctx.accounts.position, cum)?;
        let pos = &ctx.accounts.position;
        let abs = pos.size.unsigned_abs();
        let mm = maintenance_bps(
            now,
            ctx.accounts.index.release_ts,
            ctx.accounts.index.ramp_seconds,
            ctx.accounts.index.base_mm_bps,
            ctx.accounts.index.max_mm_bps,
        );
        let required = margin_requirement(abs, mm).ok_or(math_err())?;
        let eq = equity(
            pos.collateral,
            pos.size,
            pos.entry_price,
            mark,
            pos.realized_funding,
        )
        .ok_or(math_err())?;
        require!(eq < required as i128, NowcastError::NotLiquidatable);

        let mut bounty = liquidation_bounty(eq, pos.collateral);
        if bounty > ctx.accounts.vault.amount {
            bounty = ctx.accounts.vault.amount;
        }
        if bounty > 0 {
            pay_out(
                &ctx.accounts.token_program,
                &ctx.accounts.vault,
                &ctx.accounts.liquidator_ata,
                &ctx.accounts.config,
                bounty,
            )?;
        }
        let collateral = pos.collateral;
        let was_long = pos.size > 0;
        let owner = pos.owner;
        ctx.accounts.config.collateral_locked = ctx
            .accounts
            .config
            .collateral_locked
            .checked_sub(collateral)
            .ok_or(math_err())?;
        {
            let index = &mut ctx.accounts.index;
            if was_long {
                index.oi_long = index.oi_long.checked_sub(abs).ok_or(math_err())?;
            } else {
                index.oi_short = index.oi_short.checked_sub(abs).ok_or(math_err())?;
            }
            if index.oi_long == 0 && index.oi_short == 0 {
                index.perp_price = index.mark_price;
            }
        }
        let pos = &mut ctx.accounts.position;
        pos.open = 0;
        pos.size = 0;
        pos.collateral = 0;
        pos.realized_funding = 0;
        pos.last_cum_funding = cum;
        emit!(Liquidated {
            index: index_key,
            owner,
            liquidator: ctx.accounts.liquidator.key(),
            bounty,
            mark_price: mark,
        });
        Ok(())
    }

    pub fn propose_settlement(ctx: Context<ProposeSettlement>, print: i64) -> Result<()> {
        require!(print_in_range(print), NowcastError::BadPrint);
        let index = &mut ctx.accounts.index;
        require!(index.status == STATUS_TRADING, NowcastError::MarketFrozen);
        let now = Clock::get()?.unix_timestamp;
        require!(now >= index.release_ts, NowcastError::TooEarly);
        touch_funding(index)?;
        pay_in(
            &ctx.accounts.token_program,
            &ctx.accounts.oracle_ata,
            &ctx.accounts.vault,
            &ctx.accounts.oracle,
            PROPOSER_BOND,
        )?;
        index.status = STATUS_PROPOSED;
        index.proposer = ctx.accounts.oracle.key();
        index.proposed_print = print;
        index.propose_ts = now;
        index.proposer_bond = PROPOSER_BOND;
        ctx.accounts.config.bond_locked = ctx
            .accounts
            .config
            .bond_locked
            .checked_add(PROPOSER_BOND)
            .ok_or(math_err())?;
        emit!(SettlementProposed {
            index: index.key(),
            print,
            proposer: index.proposer,
        });
        Ok(())
    }

    pub fn dispute_settlement(ctx: Context<DisputeSettlement>, alt_print: i64) -> Result<()> {
        require!(print_in_range(alt_print), NowcastError::BadPrint);
        let index = &mut ctx.accounts.index;
        require!(index.status == STATUS_PROPOSED, NowcastError::MarketFrozen);
        require!(alt_print != index.proposed_print, NowcastError::SamePrint);
        let now = Clock::get()?.unix_timestamp;
        let deadline = index
            .propose_ts
            .checked_add(index.challenge_window)
            .ok_or(math_err())?;
        require!(now < deadline, NowcastError::WindowElapsed);
        pay_in(
            &ctx.accounts.token_program,
            &ctx.accounts.user_ata,
            &ctx.accounts.vault,
            &ctx.accounts.user,
            DISPUTE_BOND,
        )?;
        index.status = STATUS_DISPUTED;
        index.disputer = ctx.accounts.user.key();
        index.disputed_print = alt_print;
        index.dispute_bond = DISPUTE_BOND;
        ctx.accounts.config.bond_locked = ctx
            .accounts
            .config
            .bond_locked
            .checked_add(DISPUTE_BOND)
            .ok_or(math_err())?;
        emit!(SettlementDisputed {
            index: index.key(),
            alt_print,
            disputer: index.disputer,
        });
        Ok(())
    }

    pub fn finalize_settlement(ctx: Context<FinalizeSettlement>) -> Result<()> {
        let index = &mut ctx.accounts.index;
        require!(index.status == STATUS_PROPOSED, NowcastError::MarketFrozen);
        let now = Clock::get()?.unix_timestamp;
        let deadline = index
            .propose_ts
            .checked_add(index.challenge_window)
            .ok_or(math_err())?;
        require!(now >= deadline, NowcastError::TooEarly);
        touch_funding(index)?;
        let bond = index.proposer_bond;
        require!(ctx.accounts.vault.amount >= bond, NowcastError::InsufficientVault);
        pay_out(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.proposer_ata,
            &ctx.accounts.config,
            bond,
        )?;
        ctx.accounts.config.bond_locked = ctx
            .accounts
            .config
            .bond_locked
            .checked_sub(bond)
            .ok_or(math_err())?;
        let print = index.proposed_print;
        snap_settled(index, print);
        emit!(SettlementFinal {
            index: index.key(),
            print,
        });
        Ok(())
    }

    pub fn resolve_dispute(ctx: Context<ResolveDispute>, final_print: i64) -> Result<()> {
        require!(print_in_range(final_print), NowcastError::BadPrint);
        let index = &mut ctx.accounts.index;
        require!(index.status == STATUS_DISPUTED, NowcastError::MarketFrozen);
        touch_funding(index)?;
        let pb = index.proposer_bond;
        let db = index.dispute_bond;
        let proposed = index.proposed_print;
        let disputed = index.disputed_print;
        ctx.accounts.config.bond_locked = ctx
            .accounts
            .config
            .bond_locked
            .checked_sub(pb)
            .ok_or(math_err())?
            .checked_sub(db)
            .ok_or(math_err())?;
        if final_print == proposed {
            require!(ctx.accounts.vault.amount >= pb, NowcastError::InsufficientVault);
            pay_out(
                &ctx.accounts.token_program,
                &ctx.accounts.vault,
                &ctx.accounts.proposer_ata,
                &ctx.accounts.config,
                pb,
            )?;
        } else if final_print == disputed {
            require!(ctx.accounts.vault.amount >= db, NowcastError::InsufficientVault);
            pay_out(
                &ctx.accounts.token_program,
                &ctx.accounts.vault,
                &ctx.accounts.disputer_ata,
                &ctx.accounts.config,
                db,
            )?;
        }
        snap_settled(index, final_print);
        emit!(SettlementFinal {
            index: index.key(),
            print: final_print,
        });
        Ok(())
    }

    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        require!(
            ctx.accounts.index.status == STATUS_SETTLED,
            NowcastError::MarketFrozen
        );
        let win_yes = ctx.accounts.index.settled_print > ctx.accounts.strike.strike_price;
        let payout = if win_yes {
            ctx.accounts.share.yes_shares
        } else {
            ctx.accounts.share.no_shares
        };
        require!(payout > 0, NowcastError::NothingToClaim);
        require!(
            ctx.accounts.strike.collateral >= payout,
            NowcastError::InsufficientVault
        );
        pay_out(
            &ctx.accounts.token_program,
            &ctx.accounts.strike_vault,
            &ctx.accounts.user_ata,
            &ctx.accounts.config,
            payout,
        )?;
        if win_yes {
            ctx.accounts.share.yes_shares = 0;
        } else {
            ctx.accounts.share.no_shares = 0;
        }
        ctx.accounts.strike.collateral = ctx
            .accounts
            .strike
            .collateral
            .checked_sub(payout)
            .ok_or(math_err())?;
        Ok(())
    }
}

fn settle_position<'info>(
    ctx: Context<'_, '_, 'info, 'info, ClosePosition<'info>>,
    _flag: bool,
) -> Result<()> {
    let index_key = ctx.accounts.index.key();
    let status = ctx.accounts.index.status;
    require!(status != STATUS_DISPUTED, NowcastError::Disputed);
    require!(
        status == STATUS_TRADING || status == STATUS_PROPOSED || status == STATUS_SETTLED,
        NowcastError::MarketFrozen
    );
    require!(
        ctx.accounts.position.open == 1 && ctx.accounts.position.size != 0,
        NowcastError::NoPosition
    );
    require!(
        ctx.accounts.position.owner == ctx.accounts.user.key(),
        NowcastError::NoPosition
    );
    touch_funding(&mut ctx.accounts.index)?;
    if status != STATUS_SETTLED {
        refresh_mark(&mut ctx.accounts.index, &index_key, ctx.remaining_accounts, None)?;
    }
    let price = if status == STATUS_SETTLED {
        ctx.accounts.index.settled_print
    } else {
        ctx.accounts.index.mark_price
    };
    let cum = ctx.accounts.index.cum_funding;
    realize_funding(&mut ctx.accounts.position, cum)?;
    let eq = equity(
        ctx.accounts.position.collateral,
        ctx.accounts.position.size,
        ctx.accounts.position.entry_price,
        price,
        ctx.accounts.position.realized_funding,
    )
    .ok_or(math_err())?;
    let payout = if eq <= 0 {
        0
    } else {
        u64::try_from(eq).map_err(|_| math_err())?
    };
    require!(
        ctx.accounts.vault.amount >= payout,
        NowcastError::InsufficientVault
    );
    if payout > 0 {
        pay_out(
            &ctx.accounts.token_program,
            &ctx.accounts.vault,
            &ctx.accounts.user_ata,
            &ctx.accounts.config,
            payout,
        )?;
    }
    let collateral = ctx.accounts.position.collateral;
    let abs = ctx.accounts.position.size.unsigned_abs();
    let was_long = ctx.accounts.position.size > 0;
    ctx.accounts.config.collateral_locked = ctx
        .accounts
        .config
        .collateral_locked
        .checked_sub(collateral)
        .ok_or(math_err())?;
    {
        let index = &mut ctx.accounts.index;
        if was_long {
            index.oi_long = index.oi_long.checked_sub(abs).ok_or(math_err())?;
        } else {
            index.oi_short = index.oi_short.checked_sub(abs).ok_or(math_err())?;
        }
        if index.oi_long == 0 && index.oi_short == 0 || status == STATUS_SETTLED {
            index.perp_price = price;
        } else {
            index.perp_price = nudge_perp(index.perp_price, index.mark_price, abs, !was_long);
        }
    }
    let pos = &mut ctx.accounts.position;
    pos.open = 0;
    pos.size = 0;
    pos.collateral = 0;
    pos.realized_funding = 0;
    pos.last_cum_funding = cum;
    emit!(PositionClosed {
        index: index_key,
        owner: ctx.accounts.user.key(),
        payout,
        price,
    });
    Ok(())
}

fn snap_settled(index: &mut Index, print: i64) {
    index.settled_print = print;
    index.mark_price = print;
    index.perp_price = print;
    index.status = STATUS_SETTLED;
}

fn math_err() -> Error {
    error!(NowcastError::Math)
}

fn touch_funding(index: &mut Index) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let dt = now.saturating_sub(index.last_funding_ts);
    index.cum_funding = accrue_funding(index.cum_funding, index.perp_price, index.mark_price, dt)
        .ok_or(math_err())?;
    index.last_funding_ts = now;
    Ok(())
}

fn realize_funding(pos: &mut Position, cum_now: i128) -> Result<()> {
    let pay = funding_payment(pos.size, cum_now, pos.last_cum_funding).ok_or(math_err())?;
    pos.realized_funding = pos.realized_funding.checked_add(pay).ok_or(math_err())?;
    pos.last_cum_funding = cum_now;
    Ok(())
}

fn weighted_entry(old_entry: i64, old_abs: u64, fill: i64, add: u64) -> Result<i64> {
    if old_abs == 0 {
        return Ok(fill);
    }
    let total = (old_abs as i128).checked_add(add as i128).ok_or(math_err())?;
    let v = (old_entry as i128)
        .checked_mul(old_abs as i128)
        .ok_or(math_err())?
        .checked_add(
            (fill as i128)
                .checked_mul(add as i128)
                .ok_or(math_err())?,
        )
        .ok_or(math_err())?;
    i64::try_from(v / total).map_err(|_| math_err())
}

fn refresh_mark<'info>(
    index: &mut Index,
    index_key: &Pubkey,
    remaining: &[AccountInfo<'info>],
    touched: Option<(u8, Pubkey, u64, u64)>,
) -> Result<()> {
    let n = index.strike_count as usize;
    require!(remaining.len() == n, NowcastError::BadStrike);
    let mut probs = [0u64; MAX_STRIKES];
    for i in 0..n {
        let info = &remaining[i];
        let id = i as u8;
        if let Some((tid, key, yes_r, no_r)) = touched {
            if tid == id {
                require!(info.key == &key, NowcastError::BadStrike);
                probs[i] = yes_probability(yes_r, no_r);
                continue;
            }
        }
        let strike = load_strike(info, index_key, id, index.first_strike, index.step)?;
        probs[i] = yes_probability(strike.yes_reserve, strike.no_reserve);
    }
    let slice = &mut probs[..n];
    clamp_survival(slice);
    let mark = expected_price(index.first_strike, index.step, slice).ok_or(math_err())?;
    index.mark_price = mark;
    if index.oi_long == 0 && index.oi_short == 0 {
        index.perp_price = mark;
    }
    emit!(MarkUpdated {
        index: *index_key,
        mark_price: mark,
        perp_price: index.perp_price,
    });
    Ok(())
}

fn load_strike(
    info: &AccountInfo,
    index_key: &Pubkey,
    id: u8,
    first: i64,
    step: i64,
) -> Result<Strike> {
    require!(*info.owner == crate::ID, NowcastError::BadStrike);
    let data = info.try_borrow_data()?;
    let mut slice: &[u8] = &data;
    let strike = Strike::try_deserialize(&mut slice)?;
    require!(strike.index == *index_key, NowcastError::BadStrike);
    require!(strike.id == id, NowcastError::BadStrike);
    let expected = first
        .checked_add(step.checked_mul(id as i64).ok_or(math_err())?)
        .ok_or(math_err())?;
    require!(strike.strike_price == expected, NowcastError::BadStrike);
    let id_seed = [id];
    let bump_seed = [strike.bump];
    let derived = Pubkey::create_program_address(
        &[b"strike", index_key.as_ref(), &id_seed, &bump_seed],
        &crate::ID,
    )
    .map_err(|_| error!(NowcastError::BadStrike))?;
    require!(derived == *info.key, NowcastError::BadStrike);
    Ok(strike)
}

fn pay_in<'a>(
    token_program: &Program<'a, Token>,
    from: &Account<'a, TokenAccount>,
    to: &Account<'a, TokenAccount>,
    authority: &Signer<'a>,
    amount: u64,
) -> Result<()> {
    token::transfer(
        CpiContext::new(
            token_program.to_account_info(),
            Transfer {
                from: from.to_account_info(),
                to: to.to_account_info(),
                authority: authority.to_account_info(),
            },
        ),
        amount,
    )
}

fn pay_out<'a>(
    token_program: &Program<'a, Token>,
    from: &Account<'a, TokenAccount>,
    to: &Account<'a, TokenAccount>,
    config: &Account<'a, Config>,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(());
    }
    let bump = [config.bump];
    let seeds: &[&[u8]] = &[b"config", &bump];
    token::transfer(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            Transfer {
                from: from.to_account_info(),
                to: to.to_account_info(),
                authority: config.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )
}

#[event]
pub struct MarkUpdated {
    pub index: Pubkey,
    pub mark_price: i64,
    pub perp_price: i64,
}

#[event]
pub struct PositionOpened {
    pub index: Pubkey,
    pub owner: Pubkey,
    pub size: i64,
    pub collateral: u64,
    pub entry_price: i64,
    pub mark_price: i64,
}

#[event]
pub struct PositionClosed {
    pub index: Pubkey,
    pub owner: Pubkey,
    pub payout: u64,
    pub price: i64,
}

#[event]
pub struct Liquidated {
    pub index: Pubkey,
    pub owner: Pubkey,
    pub liquidator: Pubkey,
    pub bounty: u64,
    pub mark_price: i64,
}

#[event]
pub struct SettlementProposed {
    pub index: Pubkey,
    pub print: i64,
    pub proposer: Pubkey,
}

#[event]
pub struct SettlementDisputed {
    pub index: Pubkey,
    pub alt_print: i64,
    pub disputer: Pubkey,
}

#[event]
pub struct SettlementFinal {
    pub index: Pubkey,
    pub print: i64,
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        init,
        payer = payer,
        space = 8 + Config::SPACE,
        seeds = [b"config"],
        bump
    )]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = payer,
        seeds = [b"usdc"],
        bump,
        mint::decimals = 6,
        mint::authority = config,
    )]
    pub usdc_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = payer,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Faucet<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"usdc"], bump)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = usdc_mint,
        associated_token::authority = user,
    )]
    pub user_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(symbol: [u8; 16])]
pub struct CreateIndex<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = authority,
        space = 8 + Index::SPACE,
        seeds = [b"index", symbol.as_ref()],
        bump
    )]
    pub index: Account<'info, Index>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(id: u8)]
pub struct InitStrike<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(
        seeds = [b"index", index.symbol.as_ref()],
        bump = index.bump,
    )]
    pub index: Account<'info, Index>,
    #[account(
        init,
        payer = authority,
        space = 8 + Strike::SPACE,
        seeds = [b"strike", index.key().as_ref(), &[id]],
        bump
    )]
    pub strike: Account<'info, Strike>,
    #[account(
        init,
        payer = authority,
        seeds = [b"svault", strike.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub strike_vault: Account<'info, TokenAccount>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SeedStrike<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump, has_one = authority)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(
        mut,
        seeds = [b"strike", index.key().as_ref(), &[strike.id]],
        bump = strike.bump,
        constraint = strike.index == index.key() @ NowcastError::BadStrike,
    )]
    pub strike: Account<'info, Strike>,
    #[account(
        mut,
        seeds = [b"svault", strike.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub strike_vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        token::mint = usdc_mint,
        token::authority = authority,
    )]
    pub authority_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Buy<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(
        mut,
        seeds = [b"strike", index.key().as_ref(), &[strike.id]],
        bump = strike.bump,
        constraint = strike.index == index.key() @ NowcastError::BadStrike,
    )]
    pub strike: Account<'info, Strike>,
    #[account(
        mut,
        seeds = [b"svault", strike.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub strike_vault: Account<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + ShareAccount::SPACE,
        seeds = [b"share", strike.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub share: Account<'info, ShareAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = usdc_mint,
        associated_token::authority = user,
    )]
    pub user_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CrankMark<'info> {
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
}

#[derive(Accounts)]
pub struct CrankFunding<'info> {
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
}

#[derive(Accounts)]
pub struct DepositInsurance<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(
        mut,
        token::mint = usdc_mint,
        token::authority = user,
    )]
    pub user_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct OpenPosition<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(
        init_if_needed,
        payer = user,
        space = 8 + Position::SPACE,
        seeds = [b"position", index.key().as_ref(), user.key().as_ref()],
        bump
    )]
    pub position: Account<'info, Position>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = usdc_mint,
        associated_token::authority = user,
    )]
    pub user_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(
        mut,
        seeds = [b"position", index.key().as_ref(), user.key().as_ref()],
        bump = position.bump,
    )]
    pub position: Account<'info, Position>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = usdc_mint,
        associated_token::authority = user,
    )]
    pub user_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Liquidate<'info> {
    #[account(mut)]
    pub liquidator: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(
        mut,
        seeds = [b"position", index.key().as_ref(), position.owner.as_ref()],
        bump = position.bump,
    )]
    pub position: Account<'info, Position>,
    #[account(
        init_if_needed,
        payer = liquidator,
        associated_token::mint = usdc_mint,
        associated_token::authority = liquidator,
    )]
    pub liquidator_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ProposeSettlement<'info> {
    #[account(mut)]
    pub oracle: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = oracle)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(mut, token::mint = usdc_mint, token::authority = oracle)]
    pub oracle_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct DisputeSettlement<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(mut, token::mint = usdc_mint, token::authority = user)]
    pub user_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct FinalizeSettlement<'info> {
    pub cranker: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(mut, token::mint = usdc_mint, token::authority = index.proposer)]
    pub proposer_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct ResolveDispute<'info> {
    pub guardian: Signer<'info>,
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = guardian)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(mut, seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(mut, token::mint = usdc_mint, token::authority = index.proposer)]
    pub proposer_ata: Account<'info, TokenAccount>,
    #[account(mut, token::mint = usdc_mint, token::authority = index.disputer)]
    pub disputer_ata: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"vault"],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

#[derive(Accounts)]
pub struct Claim<'info> {
    #[account(mut)]
    pub user: Signer<'info>,
    #[account(seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(address = config.usdc_mint)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(seeds = [b"index", index.symbol.as_ref()], bump = index.bump)]
    pub index: Account<'info, Index>,
    #[account(
        mut,
        seeds = [b"strike", index.key().as_ref(), &[strike.id]],
        bump = strike.bump,
        constraint = strike.index == index.key() @ NowcastError::BadStrike,
    )]
    pub strike: Account<'info, Strike>,
    #[account(
        mut,
        seeds = [b"svault", strike.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = config,
    )]
    pub strike_vault: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"share", strike.key().as_ref(), user.key().as_ref()],
        bump = share.bump,
        constraint = share.owner == user.key() @ NowcastError::NoPosition,
    )]
    pub share: Account<'info, ShareAccount>,
    #[account(
        init_if_needed,
        payer = user,
        associated_token::mint = usdc_mint,
        associated_token::authority = user,
    )]
    pub user_ata: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}
