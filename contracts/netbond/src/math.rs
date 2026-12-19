//! Credit and refund formulas.
//!
//! These functions do not touch the ledger. The tests can pin them down with
//! small numbers, and the contract uses the same functions for real payouts.
//!
//! The story in one line: the customer pays only for seconds that were up.
//!
//! - Unused time is refunded from the prepayment (the escrow).
//! - Downtime beyond the promised allowance is paid from the ISP's bond.
//! - Integer division rounds down. Leftover stroops stay with the ISP, and
//!   every close pays the escrow out in full so nothing gets stuck.

use crate::types::Error;

/// Seconds of downtime the ISP is allowed before a credit is owed.
/// `uptime_bps` of 9900 on a 30-day plan allows 25,920 seconds (1%).
pub fn allowed_downtime(period_secs: u64, uptime_bps: u32) -> Result<u64, Error> {
    if uptime_bps > 10_000 {
        return Err(Error::BadUptime);
    }
    let miss_bps = 10_000u64 - u64::from(uptime_bps);
    if miss_bps == 0 {
        return Ok(0);
    }
    let product = period_secs.checked_mul(miss_bps).ok_or(Error::Overflow)?;
    Ok(product / 10_000)
}

/// How many seconds of the plan have been used, clamped to the period.
pub fn elapsed_secs(now: u64, start: u64, period: u64) -> u64 {
    if period == 0 || now <= start {
        return 0;
    }
    let gone = now - start;
    if gone >= period {
        period
    } else {
        gone
    }
}

/// Credit owed for a new outage, in token base units.
///
/// Only the part of the downtime that is past the allowance is paid, and only
/// the newly crossed part: a later report does not pay again for seconds that
/// were already compensated.
pub fn credit_owed(
    price: i128,
    period_secs: u64,
    prior_down: u64,
    added_down: u64,
    allowed: u64,
) -> Result<i128, Error> {
    if price < 0 {
        return Err(Error::BadAmount);
    }
    let new_down = prior_down.checked_add(added_down).ok_or(Error::Overflow)?;
    let prior_excess = prior_down.saturating_sub(allowed);
    let new_excess = new_down.saturating_sub(allowed);
    let delta = new_excess.saturating_sub(prior_excess);
    mul_div(price, delta, period_secs)
}

/// Split the escrow between the subscriber (unused time) and the ISP (used time).
/// The ISP receives the rounding remainder so `refund + isp == escrow`.
pub fn cancel_split(escrow: i128, elapsed: u64, period: u64) -> Result<(i128, i128), Error> {
    if period == 0 || elapsed > period || escrow < 0 {
        return Err(Error::BadAmount);
    }
    let unused = period - elapsed;
    let refund = mul_div(escrow, unused, period)?;
    let isp = escrow.checked_sub(refund).ok_or(Error::Overflow)?;
    Ok((refund, isp))
}

/// Never pay more than the formula, the bond reserved for this subscription,
/// or the tokens actually sitting in the bond pool.
pub fn payable(owed: i128, reserve_left: i128, pool_balance: i128) -> i128 {
    if owed <= 0 || reserve_left <= 0 || pool_balance <= 0 {
        return 0;
    }
    let mut pay = owed;
    if pay > reserve_left {
        pay = reserve_left;
    }
    if pay > pool_balance {
        pay = pool_balance;
    }
    pay
}

pub fn mul_div(amount: i128, numerator: u64, denom: u64) -> Result<i128, Error> {
    if denom == 0 {
        return Err(Error::BadPeriod);
    }
    if amount < 0 {
        return Err(Error::BadAmount);
    }
    let product = amount
        .checked_mul(i128::from(numerator))
        .ok_or(Error::Overflow)?;
    Ok(product / i128::from(denom))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allowance_for_a_99_percent_month() {
        // 30 days. 1% of that is 25,920 seconds, about 7.2 hours.
        assert_eq!(allowed_downtime(2_592_000, 9_900).unwrap(), 25_920);
        assert_eq!(allowed_downtime(2_592_000, 10_000).unwrap(), 0);
    }

    #[test]
    fn downtime_inside_the_allowance_pays_nothing() {
        let allowed = 100u64;
        assert_eq!(credit_owed(10_000, 10_000, 0, 100, allowed).unwrap(), 0);
    }

    #[test]
    fn only_the_excess_is_credited() {
        // First 100 seconds are free. The next 50 are owed.
        assert_eq!(credit_owed(10_000, 10_000, 100, 50, 100).unwrap(), 50);
        // One report that crosses the line pays only the excess, not the whole window.
        assert_eq!(credit_owed(10_000, 10_000, 0, 150, 100).unwrap(), 50);
    }

    #[test]
    fn demo_outage_is_half_a_usdc() {
        // 10.0000000 USDC, 600 second plan, 100% promise, 30 second outage.
        let price = 100_000_000;
        assert_eq!(credit_owed(price, 600, 0, 30, 0).unwrap(), 5_000_000);
    }

    #[test]
    fn one_hour_past_a_99_percent_month() {
        let allowed = allowed_downtime(2_592_000, 9_900).unwrap();
        // 30 USDC, and the allowance is already used up. One more hour is owed.
        let credit = credit_owed(300_000_000, 2_592_000, allowed, 3_600, allowed).unwrap();
        assert_eq!(credit, 416_666);
    }

    #[test]
    fn refund_split_matches_unused_time() {
        assert_eq!(cancel_split(1_000, 400, 1_000).unwrap(), (600, 400));
        // 100 * 2 / 3 = 66, and the ISP keeps the leftover 34.
        assert_eq!(cancel_split(100, 1, 3).unwrap(), (66, 34));
        assert_eq!(cancel_split(100, 0, 60).unwrap(), (100, 0));
        assert_eq!(cancel_split(100, 60, 60).unwrap(), (0, 100));
    }

    #[test]
    fn payout_cannot_exceed_the_bond() {
        assert_eq!(payable(500, 200, 150), 150);
        assert_eq!(payable(10, 0, 100), 0);
        assert_eq!(payable(10, 100, 0), 0);
        assert_eq!(payable(40, 100, 1_000), 40);
        assert_eq!(payable(-5, 100, 100), 0);
    }

    #[test]
    fn multiply_that_does_not_fit_is_an_error() {
        let err = credit_owed(i128::MAX, 2, 0, 2, 0).unwrap_err();
        assert_eq!(err, Error::Overflow);
    }
}
