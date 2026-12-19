//! NetBond — uptime-guaranteed internet subscriptions on Stellar.
//!
//! Swiftnet posts a bond in test USDC. A subscriber prepays a plan, and the
//! contract locks a matching amount of that bond. A monitor signs an outage
//! report; this contract checks the ed25519 signature and pays the subscriber
//! from the bond when downtime passes the promised uptime. The subscriber can
//! cancel and take the unused part of the prepayment back.
//!
//! If the monitor goes quiet, either side can open one dispute window. Funds
//! stay put until both sides agree a settlement, or until the window ends and
//! the original rules resume. The admin can rotate a dead monitor key. The
//! admin cannot withdraw anyone's money: there is no function for that.
//!
//! # How the money moves
//!
//! - `deposit_bond` — ISP tokens move into the contract and add to the pool.
//! - `subscribe` — the subscriber's prepayment is held as escrow, and the same
//!   amount of the bond is reserved. Free bond = balance − reserved.
//! - `submit_outage` — a credit is paid from the reserved bond to the subscriber.
//! - `cancel` / `settle` — escrow is split. Unused time goes to the subscriber,
//!   used time goes to the ISP, and leftover bond is unlocked.
//!
//! The customer ends up paying for uptime only. See `math.rs`.
//!
//! # Security model (short)
//!
//! - Forged reports die in `ed25519_verify`. The signed bytes include this
//!   contract's id, so a signature cannot be moved to another deployment.
//! - Replays die because each subscription has one increasing nonce.
//! - Overlapping outages die because `covered_until` only moves forward.
//! - Every payout is capped by the bond reserved for that subscription.
//! - Token transfers happen after the books are updated, and a reentrancy
//!   lock rejects a second entry. A failing call rolls the whole transaction
//!   back, including the lock.
//! - Storage is capped and its lifetime is extended on each write.

#![no_std]

use soroban_sdk::{
    contract, contractimpl, panic_with_error, token::TokenClient, Address, Bytes, BytesN, Env,
    String, Symbol, Vec,
};

mod math;
mod message;
mod types;

#[cfg(test)]
mod test;

use math::{allowed_downtime, cancel_split, credit_owed, elapsed_secs, payable};
use message::{write_outage_message, MSG_LEN};
use types::{
    Bond, Claim, Config, DataKey, Error, Globals, InstanceKey, Plan, PlanView, SubView,
    Subscription, MAX_NAME_LEN, MAX_PLANS, MAX_PLANS_PER_ISP, MAX_SUBS, MAX_SUBS_PER_ISP,
    MAX_SUBS_PER_USER, MAX_UPTIME_BPS, MIN_DISPUTE_WINDOW, MIN_PERIOD_SECS, STATUS_ACTIVE,
    STATUS_CLOSED, STATUS_DISPUTED,
};

/// About 5 seconds per ledger. We refresh storage when fewer than 10 days
/// remain, and we extend it out to 60 days. `keepalive` can be called by
/// anyone if a subscription sits untouched.
const LEDGERS_PER_DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = 10 * LEDGERS_PER_DAY;
const TTL_EXTEND: u32 = 60 * LEDGERS_PER_DAY;

#[contract]
pub struct NetBond;

#[contractimpl]
impl NetBond {
    /// Called once, on deploy. `monitor_pubkey` is the raw 32-byte ed25519
    /// public key, not the secret.
    pub fn __constructor(
        env: Env,
        admin: Address,
        token: Address,
        monitor_pubkey: BytesN<32>,
        dispute_window_secs: u64,
    ) {
        if dispute_window_secs < MIN_DISPUTE_WINDOW {
            panic_with_error!(&env, Error::WindowTooShort);
        }
        if is_zero_key(&monitor_pubkey) {
            panic_with_error!(&env, Error::BadMonitor);
        }
        admin.require_auth();
        save_config(
            &env,
            &Config {
                admin,
                token,
                monitor: monitor_pubkey,
                dispute_window_secs,
                next_plan_id: 1,
                next_sub_id: 1,
                next_claim_id: 1,
                locked: false,
            },
        );
        bump_instance(&env);
    }

    /// ISP lists a plan. `uptime_bps` is the promise: 9900 = 99.00%.
    pub fn create_plan(
        env: Env,
        isp: Address,
        name: String,
        price: i128,
        period_secs: u64,
        uptime_bps: u32,
    ) -> Result<u64, Error> {
        isp.require_auth();
        let mut cfg = ensure_open(&env)?;
        check_name(&name)?;
        if price <= 0 {
            return Err(Error::BadPrice);
        }
        if period_secs < MIN_PERIOD_SECS {
            return Err(Error::BadPeriod);
        }
        if uptime_bps > MAX_UPTIME_BPS {
            return Err(Error::BadUptime);
        }
        if cfg.next_plan_id > MAX_PLANS {
            return Err(Error::TooMany);
        }

        let plan_id = cfg.next_plan_id;
        cfg.next_plan_id = plan_id + 1;
        save_config(&env, &cfg);

        let plan = Plan {
            isp: isp.clone(),
            name,
            price,
            period_secs,
            uptime_bps,
            active: true,
            subscriber_count: 0,
        };
        save_plan(&env, plan_id, &plan);
        push_index(&env, &DataKey::IspPlans(isp), plan_id, MAX_PLANS_PER_ISP)?;
        emit_amount(&env, "plan", plan_id, price);
        Ok(plan_id)
    }

    /// Pause or resume new sales. Existing subscribers are not affected.
    pub fn set_plan_active(
        env: Env,
        isp: Address,
        plan_id: u64,
        active: bool,
    ) -> Result<(), Error> {
        isp.require_auth();
        ensure_open(&env)?;
        let mut plan = load_plan(&env, plan_id)?;
        if plan.isp != isp {
            return Err(Error::NotAuthorized);
        }
        plan.active = active;
        save_plan(&env, plan_id, &plan);
        Ok(())
    }

    /// ISP adds tokens to the bond pool.
    pub fn deposit_bond(env: Env, isp: Address, amount: i128) -> Result<i128, Error> {
        isp.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let cfg = begin(&env)?;
        let mut bond = load_bond(&env, &isp);
        bond.balance = add_i128(bond.balance, amount)?;
        save_bond(&env, &isp, &bond);
        transfer(
            &env,
            &cfg.token,
            &isp,
            &env.current_contract_address(),
            amount,
        );
        let free = free_of(&bond)?;
        emit_amount(&env, "deposit", 0, amount);
        end(&env, cfg);
        Ok(free)
    }

    /// ISP withdraws bond that is not locked to a subscriber.
    pub fn withdraw_bond(env: Env, isp: Address, amount: i128) -> Result<i128, Error> {
        isp.require_auth();
        if amount <= 0 {
            return Err(Error::BadAmount);
        }
        let cfg = begin(&env)?;
        let mut bond = load_bond(&env, &isp);
        let free = free_of(&bond)?;
        if amount > free {
            return Err(Error::InsufficientBond);
        }
        bond.balance = sub_i128(bond.balance, amount)?;
        save_bond(&env, &isp, &bond);
        transfer(
            &env,
            &cfg.token,
            &env.current_contract_address(),
            &isp,
            amount,
        );
        let free = free_of(&bond)?;
        emit_amount(&env, "withdraw", 0, amount);
        end(&env, cfg);
        Ok(free)
    }

    /// Subscriber prepays `plan.price`. The contract reserves the same amount
    /// of the ISP's bond. Returns the new subscription id.
    pub fn subscribe(env: Env, subscriber: Address, plan_id: u64) -> Result<u64, Error> {
        subscriber.require_auth();
        let mut cfg = begin(&env)?;
        let mut plan = load_plan(&env, plan_id)?;
        if !plan.active {
            return Err(Error::PlanInactive);
        }
        if cfg.next_sub_id > MAX_SUBS {
            return Err(Error::TooMany);
        }

        let mut bond = load_bond(&env, &plan.isp);
        if free_of(&bond)? < plan.price {
            return Err(Error::InsufficientBond);
        }

        let sub_id = cfg.next_sub_id;
        cfg.next_sub_id = sub_id + 1;
        let now = env.ledger().timestamp();
        let sub = Subscription {
            subscriber: subscriber.clone(),
            isp: plan.isp.clone(),
            plan_id,
            start: now,
            period_secs: plan.period_secs,
            price: plan.price,
            escrow: plan.price,
            bond_reserved: plan.price,
            credits: 0,
            downtime_secs: 0,
            covered_until: now,
            next_nonce: 1,
            status: STATUS_ACTIVE,
            dispute_deadline: 0,
            dispute_used: false,
            has_proposal: false,
            proposal_refund: 0,
            proposal_credit: 0,
            proposal_by_subscriber: false,
        };

        bond.reserved = add_i128(bond.reserved, plan.price)?;
        plan.subscriber_count = plan
            .subscriber_count
            .checked_add(1)
            .ok_or(Error::Overflow)?;

        save_plan(&env, plan_id, &plan);
        save_bond(&env, &plan.isp, &bond);
        save_sub(&env, sub_id, &sub);
        push_index(
            &env,
            &DataKey::UserSubs(subscriber.clone()),
            sub_id,
            MAX_SUBS_PER_USER,
        )?;
        push_index(
            &env,
            &DataKey::IspSubs(plan.isp.clone()),
            sub_id,
            MAX_SUBS_PER_ISP,
        )?;

        transfer(
            &env,
            &cfg.token,
            &subscriber,
            &env.current_contract_address(),
            plan.price,
        );
        emit_amount(&env, "subscribe", sub_id, plan.price);
        end(&env, cfg);
        Ok(sub_id)
    }

    /// Anyone may submit this. The monitor's signature is the authorization.
    /// Returns the credit actually paid (0 when the outage is inside the
    /// allowance, or when the bond for this subscription is already used up).
    pub fn submit_outage(
        env: Env,
        sub_id: u64,
        nonce: u64,
        outage_start: u64,
        outage_end: u64,
        signature: BytesN<64>,
    ) -> Result<i128, Error> {
        let mut cfg = begin(&env)?;
        let mut sub = load_sub(&env, sub_id)?;
        if sub.status != STATUS_ACTIVE && sub.status != STATUS_DISPUTED {
            return Err(Error::BadStatus);
        }
        if nonce != sub.next_nonce {
            return Err(if nonce < sub.next_nonce {
                Error::Replay
            } else {
                Error::BadNonce
            });
        }

        let now = env.ledger().timestamp();
        let downtime = checked_window(&sub, outage_start, outage_end, now)?;
        let plan = load_plan(&env, sub.plan_id)?;
        let allowed = allowed_downtime(sub.period_secs, plan.uptime_bps)?;
        let owed = credit_owed(
            sub.price,
            sub.period_secs,
            sub.downtime_secs,
            downtime,
            allowed,
        )?;
        let mut bond = load_bond(&env, &sub.isp);
        let pay = payable(owed, sub.bond_reserved, bond.balance);

        // Reject a forgery before any payout is recorded. A bad signature
        // traps the host; the transaction never lands.
        let message = message_bytes(&env, sub_id, nonce, outage_start, outage_end)?;
        env.crypto()
            .ed25519_verify(&cfg.monitor, &message, &signature);

        sub.next_nonce = sub.next_nonce.checked_add(1).ok_or(Error::Overflow)?;
        sub.downtime_secs = sub
            .downtime_secs
            .checked_add(downtime)
            .ok_or(Error::Overflow)?;
        sub.covered_until = outage_end;
        sub.credits = add_i128(sub.credits, pay)?;
        sub.bond_reserved = sub_i128(sub.bond_reserved, pay)?;
        // A claim changes what a fair settlement is, so drop a stale proposal.
        sub.has_proposal = false;
        bond.reserved = sub_i128(bond.reserved, pay)?;
        bond.balance = sub_i128(bond.balance, pay)?;

        let claim_id = cfg.next_claim_id;
        cfg.next_claim_id = claim_id.checked_add(1).ok_or(Error::Overflow)?;
        let claim = Claim {
            id: claim_id,
            sub_id,
            nonce,
            outage_start,
            outage_end,
            downtime_secs: downtime,
            credit: pay,
            at: now,
        };

        save_sub(&env, sub_id, &sub);
        save_bond(&env, &sub.isp, &bond);
        save_claim(&env, claim_id, &claim);
        if pay > 0 {
            transfer(
                &env,
                &cfg.token,
                &env.current_contract_address(),
                &sub.subscriber,
                pay,
            );
        }
        emit_amount(&env, "credit", sub_id, pay);
        end(&env, cfg);
        Ok(pay)
    }

    /// Subscriber cancels. Unused time is refunded from escrow; used time is
    /// paid to the ISP. Bond still reserved here is unlocked. Credits already
    /// paid stay with the subscriber.
    pub fn cancel(env: Env, caller: Address, sub_id: u64) -> Result<i128, Error> {
        caller.require_auth();
        let cfg = begin(&env)?;
        let sub = load_sub(&env, sub_id)?;
        if caller != sub.subscriber {
            return Err(Error::NotAuthorized);
        }
        if sub.status != STATUS_ACTIVE {
            return Err(Error::BadStatus);
        }
        let elapsed = elapsed_secs(env.ledger().timestamp(), sub.start, sub.period_secs);
        let (refund, isp_amount) = cancel_split(sub.escrow, elapsed, sub.period_secs)?;
        let bond = load_bond(&env, &sub.isp);
        close_out(
            &env, cfg, sub, sub_id, bond, refund, isp_amount, 0, "cancel",
        )?;
        Ok(refund)
    }

    /// After the period, anyone can close the subscription. The ISP receives
    /// the remaining escrow and the leftover bond unlocks. Permissionless on
    /// purpose: the money can only go to the subscriber and the ISP.
    pub fn settle(env: Env, sub_id: u64) -> Result<i128, Error> {
        let cfg = begin(&env)?;
        let sub = load_sub(&env, sub_id)?;
        if sub.status != STATUS_ACTIVE {
            return Err(Error::BadStatus);
        }
        let end_at = sub
            .start
            .checked_add(sub.period_secs)
            .ok_or(Error::Overflow)?;
        if env.ledger().timestamp() < end_at {
            return Err(Error::TooEarly);
        }
        let isp_amount = sub.escrow;
        let bond = load_bond(&env, &sub.isp);
        close_out(&env, cfg, sub, sub_id, bond, 0, isp_amount, 0, "settle")?;
        Ok(isp_amount)
    }

    /// Either party can open the one dispute window for this subscription.
    /// While it is open the contract will not cancel or settle, so a late
    /// monitor report can still land. Returns the deadline (unix seconds).
    pub fn open_dispute(env: Env, caller: Address, sub_id: u64) -> Result<u64, Error> {
        caller.require_auth();
        let cfg = ensure_open(&env)?;
        let mut sub = load_sub(&env, sub_id)?;
        if caller != sub.subscriber && caller != sub.isp {
            return Err(Error::NotAuthorized);
        }
        if sub.status != STATUS_ACTIVE {
            return Err(Error::BadStatus);
        }
        if sub.dispute_used {
            return Err(Error::DisputeUsed);
        }
        let deadline = env
            .ledger()
            .timestamp()
            .checked_add(cfg.dispute_window_secs)
            .ok_or(Error::Overflow)?;
        sub.status = STATUS_DISPUTED;
        sub.dispute_deadline = deadline;
        sub.dispute_used = true;
        save_sub(&env, sub_id, &sub);
        emit_amount(&env, "dispute", sub_id, 0);
        Ok(deadline)
    }

    /// Offer a split: `refund` from escrow to the subscriber, `credit` from
    /// the bond to the subscriber. The other party must accept.
    pub fn propose_settlement(
        env: Env,
        caller: Address,
        sub_id: u64,
        refund: i128,
        credit: i128,
    ) -> Result<(), Error> {
        caller.require_auth();
        ensure_open(&env)?;
        let mut sub = load_sub(&env, sub_id)?;
        if sub.status != STATUS_DISPUTED {
            return Err(Error::NotDisputed);
        }
        let is_subscriber = caller == sub.subscriber;
        let is_isp = caller == sub.isp;
        if !is_subscriber && !is_isp {
            return Err(Error::NotAuthorized);
        }
        if refund < 0 || credit < 0 || refund > sub.escrow {
            return Err(Error::BadAmount);
        }
        let bond = load_bond(&env, &sub.isp);
        if credit > sub.bond_reserved || credit > bond.balance {
            return Err(Error::InsufficientBond);
        }
        sub.has_proposal = true;
        sub.proposal_refund = refund;
        sub.proposal_credit = credit;
        sub.proposal_by_subscriber = is_subscriber;
        save_sub(&env, sub_id, &sub);
        Ok(())
    }

    /// The party who did not propose accepts, and the split is paid.
    /// Returns the escrow refund.
    pub fn accept_settlement(env: Env, caller: Address, sub_id: u64) -> Result<i128, Error> {
        caller.require_auth();
        let cfg = begin(&env)?;
        let sub = load_sub(&env, sub_id)?;
        if sub.status != STATUS_DISPUTED {
            return Err(Error::NotDisputed);
        }
        if !sub.has_proposal {
            return Err(Error::NoProposal);
        }
        let is_subscriber = caller == sub.subscriber;
        let is_isp = caller == sub.isp;
        if !is_subscriber && !is_isp {
            return Err(Error::NotAuthorized);
        }
        if is_subscriber == sub.proposal_by_subscriber {
            return Err(Error::SameParty);
        }
        let refund = sub.proposal_refund;
        let credit = sub.proposal_credit;
        if refund > sub.escrow {
            return Err(Error::BadAmount);
        }
        let isp_amount = sub_i128(sub.escrow, refund)?;
        let bond = load_bond(&env, &sub.isp);
        close_out(
            &env, cfg, sub, sub_id, bond, refund, isp_amount, credit, "resolve",
        )?;
        Ok(refund)
    }

    /// After the deadline, anyone can end the dispute. No automatic penalty:
    /// a silent monitor is not proof of an outage. The subscription goes back
    /// to active, and it cannot be disputed a second time.
    pub fn close_dispute(env: Env, sub_id: u64) -> Result<(), Error> {
        ensure_open(&env)?;
        let mut sub = load_sub(&env, sub_id)?;
        if sub.status != STATUS_DISPUTED {
            return Err(Error::NotDisputed);
        }
        if env.ledger().timestamp() < sub.dispute_deadline {
            return Err(Error::TooEarly);
        }
        sub.status = STATUS_ACTIVE;
        sub.has_proposal = false;
        sub.proposal_refund = 0;
        sub.proposal_credit = 0;
        save_sub(&env, sub_id, &sub);
        Ok(())
    }

    /// Replace the monitor public key. Does not move funds.
    pub fn set_monitor(env: Env, admin: Address, monitor_pubkey: BytesN<32>) -> Result<(), Error> {
        admin.require_auth();
        if is_zero_key(&monitor_pubkey) {
            return Err(Error::BadMonitor);
        }
        let mut cfg = ensure_open(&env)?;
        if admin != cfg.admin {
            return Err(Error::NotAuthorized);
        }
        cfg.monitor = monitor_pubkey;
        save_config(&env, &cfg);
        Ok(())
    }

    pub fn set_dispute_window(env: Env, admin: Address, secs: u64) -> Result<(), Error> {
        admin.require_auth();
        if secs < MIN_DISPUTE_WINDOW {
            return Err(Error::WindowTooShort);
        }
        let mut cfg = ensure_open(&env)?;
        if admin != cfg.admin {
            return Err(Error::NotAuthorized);
        }
        cfg.dispute_window_secs = secs;
        save_config(&env, &cfg);
        Ok(())
    }

    /// Extend storage lifetime for one subscription, its plan, and its bond.
    /// Anyone can call this. It does not move money.
    pub fn keepalive(env: Env, sub_id: u64) -> Result<(), Error> {
        bump_instance(&env);
        let sub = load_sub(&env, sub_id)?;
        bump_key(&env, &DataKey::Sub(sub_id));
        bump_key(&env, &DataKey::Plan(sub.plan_id));
        bump_key(&env, &DataKey::Bond(sub.isp));
        Ok(())
    }

    // --- reads. These do not write, so the website can simulate them for free. ---

    pub fn globals(env: Env) -> Globals {
        let cfg = load_config(&env).unwrap_or_else(|e| panic_with_error!(&env, e));
        Globals {
            admin: cfg.admin,
            token: cfg.token,
            monitor: cfg.monitor,
            dispute_window_secs: cfg.dispute_window_secs,
            plan_count: cfg.next_plan_id - 1,
            sub_count: cfg.next_sub_id - 1,
            claim_count: cfg.next_claim_id - 1,
        }
    }

    pub fn ledger_now(env: Env) -> u64 {
        env.ledger().timestamp()
    }

    pub fn plan(env: Env, id: u64) -> Plan {
        load_plan(&env, id).unwrap_or_else(|e| panic_with_error!(&env, e))
    }

    pub fn subscription(env: Env, id: u64) -> Subscription {
        load_sub(&env, id).unwrap_or_else(|e| panic_with_error!(&env, e))
    }

    pub fn bond(env: Env, isp: Address) -> Bond {
        load_bond(&env, &isp)
    }

    pub fn claim_record(env: Env, id: u64) -> Claim {
        load_claim(&env, id).unwrap_or_else(|e| panic_with_error!(&env, e))
    }

    pub fn all_plans(env: Env) -> Vec<PlanView> {
        let cfg = load_config(&env).unwrap_or_else(|e| panic_with_error!(&env, e));
        let mut out = Vec::new(&env);
        let mut id = 1u64;
        while id < cfg.next_plan_id {
            if let Ok(plan) = load_plan(&env, id) {
                out.push_back(PlanView { id, plan });
            }
            id += 1;
        }
        out
    }

    pub fn user_subscriptions(env: Env, user: Address) -> Vec<SubView> {
        subs_for(&env, &DataKey::UserSubs(user))
    }

    pub fn isp_subscriptions(env: Env, isp: Address) -> Vec<SubView> {
        subs_for(&env, &DataKey::IspSubs(isp))
    }

    pub fn isp_plans(env: Env, isp: Address) -> Vec<PlanView> {
        let ids = id_list(&env, &DataKey::IspPlans(isp));
        let mut out = Vec::new(&env);
        let n = ids.len();
        for i in 0..n {
            if let Some(id) = ids.get(i) {
                if let Ok(plan) = load_plan(&env, id) {
                    out.push_back(PlanView { id, plan });
                }
            }
        }
        out
    }

    /// Newest claims first, at most 20.
    pub fn recent_claims(env: Env, limit: u32) -> Vec<Claim> {
        let cfg = load_config(&env).unwrap_or_else(|e| panic_with_error!(&env, e));
        let mut out = Vec::new(&env);
        let want = if limit == 0 { 0 } else { limit.min(20) };
        if want == 0 || cfg.next_claim_id <= 1 {
            return out;
        }
        let mut id = cfg.next_claim_id - 1;
        loop {
            if let Ok(claim) = load_claim(&env, id) {
                out.push_back(claim);
            }
            if out.len() >= want || id == 1 {
                break;
            }
            id -= 1;
        }
        out
    }

    /// The bytes the monitor must sign for this report. Useful for checking
    /// that an off-chain encoder matches the contract.
    pub fn outage_message(
        env: Env,
        sub_id: u64,
        nonce: u64,
        outage_start: u64,
        outage_end: u64,
    ) -> Bytes {
        message_bytes(&env, sub_id, nonce, outage_start, outage_end)
            .unwrap_or_else(|e| panic_with_error!(&env, e))
    }
}

/// Pay a subscription out and unlock whatever bond is left.
/// `refund + isp_amount` must equal the escrow. `credit` comes from the bond.
fn close_out(
    env: &Env,
    cfg: Config,
    mut sub: Subscription,
    sub_id: u64,
    mut bond: Bond,
    refund: i128,
    isp_amount: i128,
    credit: i128,
    event: &str,
) -> Result<(), Error> {
    if refund < 0 || isp_amount < 0 || credit < 0 {
        return Err(Error::BadAmount);
    }
    if add_i128(refund, isp_amount)? != sub.escrow {
        return Err(Error::Invariant);
    }
    if credit > sub.bond_reserved || credit > bond.balance || credit > bond.reserved {
        return Err(Error::InsufficientBond);
    }

    bond.balance = sub_i128(bond.balance, credit)?;
    bond.reserved = sub_i128(bond.reserved, credit)?;
    sub.bond_reserved = sub_i128(sub.bond_reserved, credit)?;
    // Unlock the rest of this subscription's matching bond.
    bond.reserved = sub_i128(bond.reserved, sub.bond_reserved)?;
    sub.bond_reserved = 0;
    sub.credits = add_i128(sub.credits, credit)?;
    sub.escrow = 0;
    sub.status = STATUS_CLOSED;
    sub.has_proposal = false;
    sub.proposal_refund = 0;
    sub.proposal_credit = 0;

    let subscriber = sub.subscriber.clone();
    let isp = sub.isp.clone();
    save_sub(env, sub_id, &sub);
    save_bond(env, &isp, &bond);

    let me = env.current_contract_address();
    if credit > 0 {
        transfer(env, &cfg.token, &me, &subscriber, credit);
    }
    if refund > 0 {
        transfer(env, &cfg.token, &me, &subscriber, refund);
    }
    if isp_amount > 0 {
        transfer(env, &cfg.token, &me, &isp, isp_amount);
    }
    emit_amount(env, event, sub_id, refund + credit);
    end(env, cfg);
    Ok(())
}

fn checked_window(sub: &Subscription, start: u64, end: u64, now: u64) -> Result<u64, Error> {
    if end <= start {
        return Err(Error::ZeroOutage);
    }
    if end > now {
        return Err(Error::FutureOutage);
    }
    let period_end = sub
        .start
        .checked_add(sub.period_secs)
        .ok_or(Error::Overflow)?;
    if start < sub.start || end > period_end {
        return Err(Error::BadWindow);
    }
    if start < sub.covered_until {
        return Err(Error::Overlap);
    }
    Ok(end - start)
}

fn check_name(name: &String) -> Result<(), Error> {
    let n = name.len();
    if n == 0 || n > MAX_NAME_LEN {
        return Err(Error::BadName);
    }
    let bytes = name.to_bytes();
    let mut i = 0u32;
    while i < bytes.len() {
        let b = bytes.get(i).ok_or(Error::BadName)?;
        if b < 32 {
            return Err(Error::BadName);
        }
        i += 1;
    }
    Ok(())
}

fn is_zero_key(key: &BytesN<32>) -> bool {
    let bytes = key.to_array();
    bytes.iter().all(|b| *b == 0)
}

fn message_bytes(
    env: &Env,
    sub_id: u64,
    nonce: u64,
    outage_start: u64,
    outage_end: u64,
) -> Result<Bytes, Error> {
    let text = env.current_contract_address().to_string();
    if text.len() != 56 {
        return Err(Error::BadContractId);
    }
    let mut contract_id = [0u8; 56];
    text.copy_into_slice(&mut contract_id);
    let mut raw = [0u8; MSG_LEN];
    write_outage_message(
        &mut raw,
        &contract_id,
        sub_id,
        nonce,
        outage_start,
        outage_end,
    );
    Ok(Bytes::from_slice(env, &raw))
}

fn transfer(env: &Env, token: &Address, from: &Address, to: &Address, amount: i128) {
    TokenClient::new(env, token).transfer(from, to, &amount);
}

fn add_i128(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_add(b).ok_or(Error::Overflow)
}

fn sub_i128(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_sub(b).ok_or(Error::Invariant)
}

fn free_of(bond: &Bond) -> Result<i128, Error> {
    if bond.balance < 0 || bond.reserved < 0 || bond.reserved > bond.balance {
        return Err(Error::Invariant);
    }
    Ok(bond.balance - bond.reserved)
}

/// Mark the contract busy, then do the token transfer.
/// On `Err`, Soroban rolls the transaction back, so the lock does not stick.
/// Every success path must call `end`.
fn begin(env: &Env) -> Result<Config, Error> {
    bump_instance(env);
    let mut cfg = load_config(env)?;
    if cfg.locked {
        return Err(Error::Reentered);
    }
    cfg.locked = true;
    save_config(env, &cfg);
    Ok(cfg)
}

fn end(env: &Env, mut cfg: Config) {
    cfg.locked = false;
    save_config(env, &cfg);
}

fn ensure_open(env: &Env) -> Result<Config, Error> {
    bump_instance(env);
    let cfg = load_config(env)?;
    if cfg.locked {
        return Err(Error::Reentered);
    }
    Ok(cfg)
}

fn load_config(env: &Env) -> Result<Config, Error> {
    env.storage()
        .instance()
        .get(&InstanceKey::Config)
        .ok_or(Error::NotInitialized)
}

fn save_config(env: &Env, cfg: &Config) {
    env.storage().instance().set(&InstanceKey::Config, cfg);
}

fn load_plan(env: &Env, id: u64) -> Result<Plan, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Plan(id))
        .ok_or(Error::PlanNotFound)
}

fn save_plan(env: &Env, id: u64, plan: &Plan) {
    let key = DataKey::Plan(id);
    env.storage().persistent().set(&key, plan);
    bump_key(env, &key);
}

fn load_sub(env: &Env, id: u64) -> Result<Subscription, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Sub(id))
        .ok_or(Error::SubNotFound)
}

fn save_sub(env: &Env, id: u64, sub: &Subscription) {
    let key = DataKey::Sub(id);
    env.storage().persistent().set(&key, sub);
    bump_key(env, &key);
}

fn load_claim(env: &Env, id: u64) -> Result<Claim, Error> {
    env.storage()
        .persistent()
        .get(&DataKey::Claim(id))
        .ok_or(Error::SubNotFound)
}

fn save_claim(env: &Env, id: u64, claim: &Claim) {
    let key = DataKey::Claim(id);
    env.storage().persistent().set(&key, claim);
    bump_key(env, &key);
}

fn load_bond(env: &Env, isp: &Address) -> Bond {
    env.storage()
        .persistent()
        .get(&DataKey::Bond(isp.clone()))
        .unwrap_or(Bond {
            balance: 0,
            reserved: 0,
        })
}

fn save_bond(env: &Env, isp: &Address, bond: &Bond) {
    let key = DataKey::Bond(isp.clone());
    env.storage().persistent().set(&key, bond);
    bump_key(env, &key);
}

fn id_list(env: &Env, key: &DataKey) -> Vec<u64> {
    env.storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| Vec::new(env))
}

fn push_index(env: &Env, key: &DataKey, id: u64, max: u32) -> Result<(), Error> {
    let mut ids = id_list(env, key);
    if ids.len() >= max {
        return Err(Error::TooMany);
    }
    ids.push_back(id);
    env.storage().persistent().set(key, &ids);
    bump_key(env, key);
    Ok(())
}

fn subs_for(env: &Env, key: &DataKey) -> Vec<SubView> {
    let ids = id_list(env, key);
    let mut out = Vec::new(env);
    let n = ids.len();
    for i in 0..n {
        if let Some(id) = ids.get(i) {
            if let Ok(sub) = load_sub(env, id) {
                out.push_back(SubView { id, sub });
            }
        }
    }
    out
}

fn bump_instance(env: &Env) {
    env.storage()
        .instance()
        .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn bump_key(env: &Env, key: &DataKey) {
    env.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
}

#[allow(deprecated)]
fn emit_amount(env: &Env, name: &str, id: u64, amount: i128) {
    // `publish` still emits a topic plus an amount. The kind is one of:
    // plan, deposit, withdraw, subscribe, credit, cancel, settle, dispute, resolve.
    env.events().publish((Symbol::new(env, name), id), amount);
}
