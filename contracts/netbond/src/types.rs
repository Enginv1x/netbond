//! The accounts, plans, and errors NetBond stores.
//!
//! Amounts are token base units. USDC and our testnet nUSDC use 7 decimals,
//! so 10 USDC is the integer 100_000_000. The contract never converts that
//! to dollars; the website does.

use soroban_sdk::{contracterror, contracttype, Address, BytesN, String};

/// Subscription is open. Outages can be reported and the customer can cancel.
pub const STATUS_ACTIVE: u32 = 1;
/// One dispute is open. Settlement and cancellation wait for an agreement
/// or for the window to run out.
pub const STATUS_DISPUTED: u32 = 2;
/// Finished. Escrow has been paid out and the bond reserve has been released.
pub const STATUS_CLOSED: u32 = 3;

/// Shortest plan we accept. The demo plan is 10 minutes; a real Swiftnet
/// plan would be 30 days. The floor exists so a plan cannot be a 1-second trick.
pub const MIN_PERIOD_SECS: u64 = 60;
/// Shortest dispute window. Long enough that a same-ledger open-and-close
/// cannot skip the pause.
pub const MIN_DISPUTE_WINDOW: u64 = 60;
pub const MAX_NAME_LEN: u32 = 32;
pub const MAX_UPTIME_BPS: u32 = 10_000;
/// Hard caps so one ISP cannot fill the ledger. A production version would
/// archive old subscriptions instead.
pub const MAX_PLANS: u64 = 50;
pub const MAX_SUBS: u64 = 200;
pub const MAX_PLANS_PER_ISP: u32 = 16;
pub const MAX_SUBS_PER_USER: u32 = 32;
pub const MAX_SUBS_PER_ISP: u32 = 100;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotInitialized = 1,
    NotAuthorized = 2,
    PlanNotFound = 3,
    PlanInactive = 4,
    BadName = 5,
    BadPrice = 6,
    BadPeriod = 7,
    BadUptime = 8,
    BadAmount = 9,
    InsufficientBond = 10,
    SubNotFound = 11,
    BadStatus = 12,
    /// The nonce was already used. The report is a replay.
    Replay = 13,
    /// The nonce skipped ahead. Reports must arrive in order.
    BadNonce = 14,
    BadWindow = 15,
    Overlap = 16,
    FutureOutage = 17,
    ZeroOutage = 18,
    Overflow = 19,
    Invariant = 20,
    Reentered = 21,
    WindowTooShort = 22,
    DisputeUsed = 23,
    NotDisputed = 24,
    NoProposal = 25,
    SameParty = 26,
    TooEarly = 27,
    TooMany = 28,
    BadContractId = 29,
    BadMonitor = 30,
}

/// A plan plus the id the website uses to subscribe. The id is not stored
/// inside the plan; it is the key the plan is saved under.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PlanView {
    pub id: u64,
    pub plan: Plan,
}

/// A subscription plus the id the website uses to cancel or open a dispute.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SubView {
    pub id: u64,
    pub sub: Subscription,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Plan {
    pub isp: Address,
    pub name: String,
    /// Prepaid price, in token base units.
    pub price: i128,
    pub period_secs: u64,
    /// Promised uptime in basis points. 9900 means 99.00%. 10000 means any
    /// reported downtime is owed back.
    pub uptime_bps: u32,
    pub active: bool,
    pub subscriber_count: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Subscription {
    pub subscriber: Address,
    pub isp: Address,
    pub plan_id: u64,
    pub start: u64,
    pub period_secs: u64,
    pub price: i128,
    /// What is still held from the prepayment. Starts equal to `price`.
    pub escrow: i128,
    /// Matching bond still locked for this subscription. Starts equal to `price`
    /// and shrinks as credits are paid.
    pub bond_reserved: i128,
    /// Total already paid to the subscriber from the bond.
    pub credits: i128,
    pub downtime_secs: u64,
    /// Outage reports must start at or after this time, so windows cannot overlap.
    pub covered_until: u64,
    /// The only nonce the contract will accept next. Starts at 1.
    pub next_nonce: u64,
    pub status: u32,
    pub dispute_deadline: u64,
    pub dispute_used: bool,
    pub has_proposal: bool,
    pub proposal_refund: i128,
    pub proposal_credit: i128,
    pub proposal_by_subscriber: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Bond {
    /// Token units the ISP has deposited and not yet withdrawn or slashed.
    pub balance: i128,
    /// Portion of `balance` locked by active subscriptions.
    pub reserved: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claim {
    pub id: u64,
    pub sub_id: u64,
    pub nonce: u64,
    pub outage_start: u64,
    pub outage_end: u64,
    pub downtime_secs: u64,
    pub credit: i128,
    pub at: u64,
}

/// Public configuration. The monitor key is a public key; the secret never
/// goes in the contract.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Globals {
    pub admin: Address,
    pub token: Address,
    pub monitor: BytesN<32>,
    pub dispute_window_secs: u64,
    pub plan_count: u64,
    pub sub_count: u64,
    pub claim_count: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct Config {
    pub admin: Address,
    pub token: Address,
    pub monitor: BytesN<32>,
    pub dispute_window_secs: u64,
    pub next_plan_id: u64,
    pub next_sub_id: u64,
    pub next_claim_id: u64,
    pub locked: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum InstanceKey {
    Config,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) enum DataKey {
    Plan(u64),
    Sub(u64),
    Claim(u64),
    Bond(Address),
    IspPlans(Address),
    IspSubs(Address),
    UserSubs(Address),
}
