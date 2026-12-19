//! What we check before this contract is deployed.
//!
//! The names are the spec: happy path, forged signature, replay, double claim,
//! refund math, bond exhaustion, and auth. Amounts are token base units.

use super::{Error, NetBond, NetBondArgs, NetBondClient};
use crate::math::{cancel_split, credit_owed};
use crate::message::{write_outage_message, MSG_LEN};
use crate::types::{STATUS_ACTIVE, STATUS_CLOSED, STATUS_DISPUTED};
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::testutils::{Address as _, EnvTestConfig, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{Address, BytesN, Env, String};

const T0: u64 = 1_700_000_000;

struct World {
    env: Env,
    contract: Address,
    token: Address,
    admin: Address,
    isp: Address,
    subscriber: Address,
    key: SigningKey,
}

fn test_env() -> Env {
    Env::new_with_config(EnvTestConfig {
        capture_snapshot_at_drop: false,
    })
}

fn world(window: u64) -> World {
    let env = test_env();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = T0;
        // Production TTLs are tens of days. Give the local ledger the same room.
        li.max_entry_ttl = 3_110_400;
    });

    let admin = Address::generate(&env);
    let isp = Address::generate(&env);
    let subscriber = Address::generate(&env);
    let issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(issuer);
    let token = sac.address();
    let minted = 1_000_000_000_000i128;
    let asset = StellarAssetClient::new(&env, &token);
    asset.mint(&isp, &minted);
    asset.mint(&subscriber, &minted);

    let key = SigningKey::from_bytes(&[7u8; 32]);
    let monitor = BytesN::from_array(&env, &key.verifying_key().to_bytes());
    let contract = env.register(
        NetBond,
        NetBondArgs::__constructor(&admin, &token, &monitor, &window),
    );

    World {
        env,
        contract,
        token,
        admin,
        isp,
        subscriber,
        key,
    }
}

impl World {
    fn client(&self) -> NetBondClient<'_> {
        NetBondClient::new(&self.env, &self.contract)
    }

    fn bal(&self, id: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(id)
    }
}

fn warp(env: &Env, ts: u64) {
    env.ledger().with_mut(|li| li.timestamp = ts);
}

fn open_plan(w: &World, price: i128, period: u64, uptime: u32) -> u64 {
    let name = String::from_str(&w.env, "Swiftnet Home");
    w.client()
        .create_plan(&w.isp, &name, &price, &period, &uptime)
}

fn fund_and_subscribe(w: &World, price: i128, period: u64, uptime: u32, deposit: i128) -> u64 {
    let plan = open_plan(w, price, period, uptime);
    w.client().deposit_bond(&w.isp, &deposit);
    w.client().subscribe(&w.subscriber, &plan)
}

fn local_message(w: &World, sub_id: u64, nonce: u64, start: u64, end: u64) -> [u8; MSG_LEN] {
    let text = w.contract.to_string();
    assert_eq!(text.len(), 56, "contract ids are 56-character strkeys");
    let mut contract_id = [0u8; 56];
    text.copy_into_slice(&mut contract_id);
    let mut raw = [0u8; MSG_LEN];
    write_outage_message(&mut raw, &contract_id, sub_id, nonce, start, end);
    raw
}

fn sign_with(
    w: &World,
    key: &SigningKey,
    sub_id: u64,
    nonce: u64,
    start: u64,
    end: u64,
) -> BytesN<64> {
    let raw = local_message(w, sub_id, nonce, start, end);
    BytesN::from_array(&w.env, &key.sign(&raw).to_bytes())
}

fn sign(w: &World, sub_id: u64, nonce: u64, start: u64, end: u64) -> BytesN<64> {
    sign_with(w, &w.key, sub_id, nonce, start, end)
}

fn books_balance(w: &World, sub_ids: &[u64]) {
    let bond = w.client().bond(&w.isp);
    let mut escrow = 0i128;
    let mut reserved = 0i128;
    for id in sub_ids {
        let sub = w.client().subscription(id);
        assert!(sub.escrow >= 0);
        assert!(sub.bond_reserved >= 0);
        assert!(sub.credits >= 0);
        if sub.status == STATUS_CLOSED {
            assert_eq!(sub.escrow, 0);
            assert_eq!(sub.bond_reserved, 0);
        } else {
            escrow += sub.escrow;
            reserved += sub.bond_reserved;
        }
    }
    assert_eq!(
        bond.reserved, reserved,
        "reserved bond must match open subs"
    );
    assert!(bond.balance >= bond.reserved);
    assert!(bond.balance >= 0);
    assert_eq!(
        w.bal(&w.contract),
        bond.balance + escrow,
        "tokens in the contract are the bond plus escrow, nothing else"
    );
}

#[test]
fn happy_path_credit_comes_from_the_bond() {
    let w = world(86_400);
    let price = 10_000i128;
    let period = 10_000u64;
    let sub_before = w.bal(&w.subscriber);
    let sub_id = fund_and_subscribe(&w, price, period, 9_900, price);
    assert_eq!(w.bal(&w.subscriber), sub_before - price);

    let sub = w.client().subscription(&sub_id);
    assert_eq!(sub.status, STATUS_ACTIVE);
    assert_eq!(sub.next_nonce, 1);
    assert_eq!(sub.bond_reserved, price);
    assert_eq!(w.client().globals().sub_count, 1);

    // 99% of 10_000 seconds allows 100 seconds. That report pays nothing
    // but it is recorded, so the next outage is past the allowance.
    warp(&w.env, sub.start + 400);
    let inside = sign(&w, sub_id, 1, sub.start, sub.start + 100);
    let credit = w
        .client()
        .submit_outage(&sub_id, &1, &sub.start, &(sub.start + 100), &inside);
    assert_eq!(credit, 0);
    assert_eq!(w.client().subscription(&sub_id).downtime_secs, 100);
    assert_eq!(w.client().subscription(&sub_id).credits, 0);

    let again = sign(&w, sub_id, 1, sub.start, sub.start + 100);
    assert_eq!(
        w.client()
            .try_submit_outage(&sub_id, &1, &sub.start, &(sub.start + 100), &again),
        Err(Ok(Error::Replay))
    );

    let owed = credit_owed(price, period, 100, 50, 100).unwrap();
    assert_eq!(owed, 50);
    let second_start = sub.start + 100;
    let second_end = sub.start + 150;
    let sig = sign(&w, sub_id, 2, second_start, second_end);
    let paid = w
        .client()
        .submit_outage(&sub_id, &2, &second_start, &second_end, &sig);
    assert_eq!(paid, 50);
    assert_eq!(w.bal(&w.subscriber), sub_before - price + 50);
    assert_eq!(w.client().subscription(&sub_id).credits, 50);
    assert_eq!(w.client().bond(&w.isp).balance, price - 50);
    // The prepayment is still in escrow. The credit did not touch it.
    assert_eq!(w.client().subscription(&sub_id).escrow, price);
    books_balance(&w, &[sub_id]);

    let claim = w.client().recent_claims(&5).get(0).unwrap();
    assert_eq!(claim.credit, 50);
    assert_eq!(claim.nonce, 2);
}

#[test]
fn forged_and_tampered_signatures_are_rejected() {
    let w = world(86_400);
    let sub_id = fund_and_subscribe(&w, 1_000, 1_000, 10_000, 1_000);
    let sub = w.client().subscription(&sub_id);
    warp(&w.env, sub.start + 100);
    let start = sub.start;
    let end = sub.start + 60;

    let forger = SigningKey::from_bytes(&[9u8; 32]);
    let forged = sign_with(&w, &forger, sub_id, 1, start, end);
    let forged_result = w
        .client()
        .try_submit_outage(&sub_id, &1, &start, &end, &forged);
    assert!(
        forged_result.is_err(),
        "a different key must not verify, got {forged_result:?}"
    );
    assert_eq!(w.client().subscription(&sub_id).next_nonce, 1);

    // Valid shape, but the signed end time is not the end time we submit.
    let signed = sign(&w, sub_id, 1, start, end - 1);
    let tampered = w
        .client()
        .try_submit_outage(&sub_id, &1, &start, &end, &signed);
    assert!(
        tampered.is_err(),
        "changed bytes must not verify, got {tampered:?}"
    );

    // Same key, but the message was built for a different contract id.
    let mut raw = local_message(&w, sub_id, 1, start, end);
    raw[20] ^= 0x01;
    let foreign = BytesN::from_array(&w.env, &w.key.sign(&raw).to_bytes());
    let foreign_result = w
        .client()
        .try_submit_outage(&sub_id, &1, &start, &end, &foreign);
    assert!(foreign_result.is_err(), "got {foreign_result:?}");

    // A real signature for this subscription still works, so the failures
    // above did not burn the nonce.
    let good = sign(&w, sub_id, 1, start, end);
    let paid = w.client().submit_outage(&sub_id, &1, &start, &end, &good);
    assert_eq!(paid, 60);
}

#[test]
fn signature_for_one_subscription_cannot_pay_another() {
    let w = world(86_400);
    let plan = open_plan(&w, 1_000, 1_000, 10_000);
    w.client().deposit_bond(&w.isp, &2_000);
    let first = w.client().subscribe(&w.subscriber, &plan);
    let second_user = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.token).mint(&second_user, &1_000);
    let second = w.client().subscribe(&second_user, &plan);
    let sub = w.client().subscription(&first);
    warp(&w.env, sub.start + 80);
    let sig = sign(&w, first, 1, sub.start, sub.start + 40);
    let moved = w
        .client()
        .try_submit_outage(&second, &1, &sub.start, &(sub.start + 40), &sig);
    assert!(moved.is_err(), "got {moved:?}");
    assert_eq!(w.client().subscription(&second).credits, 0);
}

#[test]
fn skipped_nonce_and_overlapping_window_are_rejected() {
    let w = world(86_400);
    let sub_id = fund_and_subscribe(&w, 1_000, 1_000, 10_000, 1_000);
    let start = w.client().subscription(&sub_id).start;
    warp(&w.env, start + 300);

    let skipped = sign(&w, sub_id, 2, start, start + 10);
    assert_eq!(
        w.client()
            .try_submit_outage(&sub_id, &2, &start, &(start + 10), &skipped),
        Err(Ok(Error::BadNonce))
    );

    let first = sign(&w, sub_id, 1, start, start + 100);
    w.client()
        .submit_outage(&sub_id, &1, &start, &(start + 100), &first);

    let overlap = sign(&w, sub_id, 2, start + 50, start + 120);
    assert_eq!(
        w.client()
            .try_submit_outage(&sub_id, &2, &(start + 50), &(start + 120), &overlap),
        Err(Ok(Error::Overlap))
    );
    books_balance(&w, &[sub_id]);
}

#[test]
fn future_empty_and_out_of_period_reports_are_rejected() {
    let w = world(86_400);
    let sub_id = fund_and_subscribe(&w, 1_000, 1_000, 10_000, 1_000);
    let start = w.client().subscription(&sub_id).start;
    let now = start + 50;
    warp(&w.env, now);

    let future = sign(&w, sub_id, 1, start, now + 10);
    assert_eq!(
        w.client()
            .try_submit_outage(&sub_id, &1, &start, &(now + 10), &future),
        Err(Ok(Error::FutureOutage))
    );

    let empty = sign(&w, sub_id, 1, start + 10, start + 10);
    assert_eq!(
        w.client()
            .try_submit_outage(&sub_id, &1, &(start + 10), &(start + 10), &empty),
        Err(Ok(Error::ZeroOutage))
    );

    warp(&w.env, start + 2_000);
    let past_the_period = sign(&w, sub_id, 1, start, start + 1_001);
    assert_eq!(
        w.client()
            .try_submit_outage(&sub_id, &1, &start, &(start + 1_001), &past_the_period),
        Err(Ok(Error::BadWindow))
    );
}

#[test]
fn customer_pays_only_for_uptime() {
    let w = world(86_400);
    let price = 1_000i128;
    let period = 1_000u64;
    let before = w.bal(&w.subscriber);
    let isp_before = w.bal(&w.isp);
    let sub_id = fund_and_subscribe(&w, price, period, 10_000, 5_000);
    let start = w.client().subscription(&sub_id).start;

    // 200 seconds down, then cancel at the halfway mark.
    warp(&w.env, start + 500);
    let sig = sign(&w, sub_id, 1, start, start + 200);
    let credit = w
        .client()
        .submit_outage(&sub_id, &1, &start, &(start + 200), &sig);
    assert_eq!(credit, 200);

    let refund = w.client().cancel(&w.subscriber, &sub_id);
    assert_eq!(refund, 500);
    // Paid 1000, got 200 credit + 500 refund. Net cost is the 300 uptime seconds.
    assert_eq!(w.bal(&w.subscriber) - before, -1_000 + 200 + 500);
    // ISP deposited 5000, received the 500 earned fee, and lost 200 of bond.
    assert_eq!(w.bal(&w.isp) - isp_before, -5_000 + 500);
    assert_eq!(w.client().bond(&w.isp).balance, 4_800);
    assert_eq!(w.client().bond(&w.isp).reserved, 0);
    assert_eq!(w.client().subscription(&sub_id).status, STATUS_CLOSED);
    books_balance(&w, &[sub_id]);
}

#[test]
fn full_outage_exhausts_the_matching_bond_and_leaves_escrow_alone() {
    let w = world(86_400);
    let price = 1_000i128;
    let before = w.bal(&w.subscriber);
    let sub_id = fund_and_subscribe(&w, price, 1_000, 10_000, price);
    let start = w.client().subscription(&sub_id).start;
    warp(&w.env, start + 1_000);

    let sig = sign(&w, sub_id, 1, start, start + 1_000);
    let credit = w
        .client()
        .submit_outage(&sub_id, &1, &start, &(start + 1_000), &sig);
    assert_eq!(credit, price);
    assert_eq!(w.client().bond(&w.isp).balance, 0);
    assert_eq!(w.client().bond(&w.isp).reserved, 0);
    assert_eq!(w.bal(&w.subscriber), before);
    // The prepayment is still here. Exhausting the bond did not spend it.
    assert_eq!(w.client().subscription(&sub_id).escrow, price);
    assert_eq!(w.bal(&w.contract), price);

    assert_eq!(
        w.client().try_withdraw_bond(&w.isp, &1),
        Err(Ok(Error::InsufficientBond))
    );
    let overlap = sign(&w, sub_id, 2, start, start + 1);
    assert_eq!(
        w.client()
            .try_submit_outage(&sub_id, &2, &start, &(start + 1), &overlap),
        Err(Ok(Error::Overlap))
    );

    let isp_before = w.bal(&w.isp);
    let paid = w.client().settle(&sub_id);
    assert_eq!(paid, price);
    assert_eq!(w.bal(&w.isp), isp_before + price);
    assert_eq!(w.bal(&w.contract), 0);
    books_balance(&w, &[sub_id]);
}

#[test]
fn cancel_refund_is_prorated_and_dust_is_not_stuck() {
    let w = world(86_400);
    let price = 100i128;
    let period = 60u64;
    let before = w.bal(&w.subscriber);
    let isp_before = w.bal(&w.isp);
    let sub_id = fund_and_subscribe(&w, price, period, 10_000, 1_000);
    let start = w.client().subscription(&sub_id).start;
    warp(&w.env, start + 1);

    let (refund, isp_amount) = cancel_split(price, 1, period).unwrap();
    assert_eq!((refund, isp_amount), (98, 2));
    assert_eq!(w.client().cancel(&w.subscriber, &sub_id), refund);
    assert_eq!(w.bal(&w.subscriber), before - price + refund);
    assert_eq!(w.bal(&w.isp), isp_before - 1_000 + isp_amount);
    // Bond was not slashed, so the ISP can take the whole deposit back.
    assert_eq!(w.client().withdraw_bond(&w.isp, &1_000), 0);
    assert_eq!(w.bal(&w.contract), 0);
    books_balance(&w, &[sub_id]);
}

#[test]
fn immediate_cancel_returns_the_whole_prepayment() {
    let w = world(86_400);
    let before = w.bal(&w.subscriber);
    let sub_id = fund_and_subscribe(&w, 10_000, 600, 10_000, 10_000);
    assert_eq!(w.client().cancel(&w.subscriber, &sub_id), 10_000);
    assert_eq!(w.bal(&w.subscriber), before);
    assert_eq!(w.client().bond(&w.isp).reserved, 0);
    books_balance(&w, &[sub_id]);
}

#[test]
fn cannot_subscribe_or_withdraw_past_the_matching_bond() {
    let w = world(86_400);
    let plan = open_plan(&w, 1_000, 600, 9_900);
    w.client().deposit_bond(&w.isp, &500);
    assert_eq!(
        w.client().try_subscribe(&w.subscriber, &plan),
        Err(Ok(Error::InsufficientBond))
    );
    w.client().deposit_bond(&w.isp, &500);
    let sub_id = w.client().subscribe(&w.subscriber, &plan);
    assert_eq!(w.client().bond(&w.isp).reserved, 1_000);
    assert_eq!(
        w.client().try_withdraw_bond(&w.isp, &1),
        Err(Ok(Error::InsufficientBond))
    );

    let other = Address::generate(&w.env);
    StellarAssetClient::new(&w.env, &w.token).mint(&other, &1_000);
    assert_eq!(
        w.client().try_subscribe(&other, &plan),
        Err(Ok(Error::InsufficientBond))
    );
    w.client().deposit_bond(&w.isp, &1_000);
    let second = w.client().subscribe(&other, &plan);
    assert_eq!(w.client().bond(&w.isp).reserved, 2_000);
    books_balance(&w, &[sub_id, second]);
}

#[test]
fn wrong_caller_cannot_cancel_withdraw_or_rotate_the_monitor() {
    let w = world(86_400);
    let sub_id = fund_and_subscribe(&w, 1_000, 600, 10_000, 1_000);
    let random = Address::generate(&w.env);
    let key = BytesN::from_array(&w.env, &[4u8; 32]);

    assert_eq!(
        w.client().try_cancel(&w.isp, &sub_id),
        Err(Ok(Error::NotAuthorized))
    );
    // Withdrawal is of the signer's own bond. The subscriber has none, so
    // this cannot reach Swiftnet's deposit. The signature is what ties the
    // call to an account; mock_all_auths supplies that signature in tests.
    assert_eq!(
        w.client().try_withdraw_bond(&w.subscriber, &1),
        Err(Ok(Error::InsufficientBond))
    );
    assert_eq!(w.client().bond(&w.isp).balance, 1_000);
    assert_eq!(
        w.client().try_set_monitor(&w.isp, &key),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        w.client().try_set_dispute_window(&w.isp, &120),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        w.client().try_open_dispute(&random, &sub_id),
        Err(Ok(Error::NotAuthorized))
    );
    assert_eq!(
        w.client().try_set_dispute_window(&w.admin, &30),
        Err(Ok(Error::WindowTooShort))
    );
    // Books did not move.
    books_balance(&w, &[sub_id]);
}

#[test]
fn create_plan_requires_a_signature() {
    let env = test_env();
    env.ledger().with_mut(|li| {
        li.timestamp = T0;
        li.max_entry_ttl = 3_110_400;
    });
    let admin = Address::generate(&env);
    let token = Address::generate(&env);
    let monitor = BytesN::from_array(&env, &[3u8; 32]);
    let window = 60u64;
    let contract = env.register(
        NetBond,
        NetBondArgs::__constructor(&admin, &token, &monitor, &window),
    );
    let client = NetBondClient::new(&env, &contract);
    let isp = Address::generate(&env);
    let name = String::from_str(&env, "Swiftnet");
    let result = client.try_create_plan(&isp, &name, &1_000i128, &600u64, &9_900u32);
    assert!(
        result.is_err(),
        "create_plan must require the ISP's signature, got {result:?}"
    );
}

#[test]
fn settle_waits_for_the_end_then_pays_the_isp() {
    let w = world(86_400);
    let price = 1_000i128;
    let sub_id = fund_and_subscribe(&w, price, 600, 9_900, price);
    assert_eq!(w.client().try_settle(&sub_id), Err(Ok(Error::TooEarly)));
    let start = w.client().subscription(&sub_id).start;
    // A late report, after the period but before settle, still pays.
    warp(&w.env, start + 900);
    let sig = sign(&w, sub_id, 1, start, start + 600);
    // 99% of 600 seconds allows 6 seconds, so 594 seconds are owed.
    let credit = w
        .client()
        .submit_outage(&sub_id, &1, &start, &(start + 600), &sig);
    assert_eq!(credit, credit_owed(price, 600, 0, 600, 6).unwrap());

    let random = Address::generate(&w.env);
    let isp_before = w.bal(&w.isp);
    let random_before = w.bal(&random);
    let paid = w.client().settle(&sub_id);
    assert_eq!(paid, price);
    assert_eq!(w.bal(&w.isp), isp_before + price);
    assert_eq!(w.bal(&random), random_before);
    assert_eq!(
        w.client().try_submit_outage(
            &sub_id,
            &2,
            &start,
            &(start + 10),
            &sign(&w, sub_id, 2, start, start + 10)
        ),
        Err(Ok(Error::BadStatus))
    );
    books_balance(&w, &[sub_id]);
}

#[test]
fn dispute_blocks_settlement_until_the_other_side_agrees() {
    let w = world(60);
    let price = 1_000i128;
    let sub_id = fund_and_subscribe(&w, price, 600, 10_000, price);
    let deadline = w.client().open_dispute(&w.subscriber, &sub_id);
    let sub = w.client().subscription(&sub_id);
    assert_eq!(sub.status, STATUS_DISPUTED);
    assert_eq!(deadline, sub.dispute_deadline);

    assert_eq!(w.client().try_settle(&sub_id), Err(Ok(Error::BadStatus)));
    assert_eq!(
        w.client().try_cancel(&w.subscriber, &sub_id),
        Err(Ok(Error::BadStatus))
    );
    assert_eq!(
        w.client().try_accept_settlement(&w.isp, &sub_id),
        Err(Ok(Error::NoProposal))
    );

    w.client()
        .propose_settlement(&w.subscriber, &sub_id, &price, &200);
    assert_eq!(
        w.client().try_accept_settlement(&w.subscriber, &sub_id),
        Err(Ok(Error::SameParty))
    );

    let before = w.bal(&w.subscriber);
    let refund = w.client().accept_settlement(&w.isp, &sub_id);
    assert_eq!(refund, price);
    // Full escrow back, plus the agreed 200 from the bond.
    assert_eq!(w.bal(&w.subscriber), before + price + 200);
    assert_eq!(w.client().subscription(&sub_id).status, STATUS_CLOSED);
    assert_eq!(w.client().bond(&w.isp).balance, price - 200);
    books_balance(&w, &[sub_id]);
}

#[test]
fn dispute_window_must_elapse_and_cannot_be_reopened() {
    let w = world(60);
    let sub_id = fund_and_subscribe(&w, 1_000, 600, 10_000, 1_000);
    w.client().open_dispute(&w.isp, &sub_id);
    let deadline = w.client().subscription(&sub_id).dispute_deadline;
    warp(&w.env, deadline - 1);
    assert_eq!(
        w.client().try_close_dispute(&sub_id),
        Err(Ok(Error::TooEarly))
    );
    warp(&w.env, deadline);
    w.client().close_dispute(&sub_id);
    assert_eq!(w.client().subscription(&sub_id).status, STATUS_ACTIVE);
    assert_eq!(
        w.client().try_open_dispute(&w.subscriber, &sub_id),
        Err(Ok(Error::DisputeUsed))
    );

    let start = w.client().subscription(&sub_id).start;
    warp(&w.env, start + 600);
    w.client().settle(&sub_id);
    books_balance(&w, &[sub_id]);
}

#[test]
fn inactive_plan_and_bad_inputs_are_rejected() {
    let w = world(86_400);
    let plan = open_plan(&w, 1_000, 600, 9_900);
    w.client().set_plan_active(&w.isp, &plan, &false);
    w.client().deposit_bond(&w.isp, &1_000);
    assert_eq!(
        w.client().try_subscribe(&w.subscriber, &plan),
        Err(Ok(Error::PlanInactive))
    );

    let isp = w.isp.clone();
    let name = String::from_str(&w.env, "Swiftnet");
    assert_eq!(
        w.client()
            .try_create_plan(&isp, &name, &0i128, &600u64, &9_900u32),
        Err(Ok(Error::BadPrice))
    );
    assert_eq!(
        w.client()
            .try_create_plan(&isp, &name, &100i128, &30u64, &9_900u32),
        Err(Ok(Error::BadPeriod))
    );
    assert_eq!(
        w.client()
            .try_create_plan(&isp, &name, &100i128, &600u64, &10_001u32),
        Err(Ok(Error::BadUptime))
    );
    let blank = String::from_str(&w.env, "");
    assert_eq!(
        w.client()
            .try_create_plan(&isp, &blank, &100i128, &600u64, &9_900u32),
        Err(Ok(Error::BadName))
    );
}

#[test]
fn rotating_the_monitor_retires_the_old_key() {
    let w = world(86_400);
    let sub_id = fund_and_subscribe(&w, 1_000, 1_000, 10_000, 1_000);
    let start = w.client().subscription(&sub_id).start;
    warp(&w.env, start + 90);
    let old = sign(&w, sub_id, 1, start, start + 40);

    let replacement = SigningKey::from_bytes(&[8u8; 32]);
    let public = BytesN::from_array(&w.env, &replacement.verifying_key().to_bytes());
    w.client().set_monitor(&w.admin, &public);

    let rejected = w
        .client()
        .try_submit_outage(&sub_id, &1, &start, &(start + 40), &old);
    assert!(rejected.is_err(), "got {rejected:?}");

    let fresh = sign_with(&w, &replacement, sub_id, 1, start, start + 40);
    assert_eq!(
        w.client()
            .submit_outage(&sub_id, &1, &start, &(start + 40), &fresh),
        40
    );
}

#[test]
fn on_chain_demo_credit_is_half_a_usdc() {
    // The walkthrough: 10 USDC, 10 minute plan, 100% promise, 30 second outage.
    let w = world(86_400);
    let price = 100_000_000i128;
    let sub_id = fund_and_subscribe(&w, price, 600, 10_000, price);
    let start = w.client().subscription(&sub_id).start;
    warp(&w.env, start + 30);
    let sig = sign(&w, sub_id, 1, start, start + 30);
    assert_eq!(
        w.client()
            .submit_outage(&sub_id, &1, &start, &(start + 30), &sig),
        5_000_000
    );
}

#[test]
fn contract_message_matches_the_off_chain_layout() {
    let w = world(86_400);
    let sub_id = fund_and_subscribe(&w, 1_000, 600, 10_000, 1_000);
    let start = w.client().subscription(&sub_id).start;
    let end = start + 30;
    let on_chain = w.client().outage_message(&sub_id, &1, &start, &end);
    let local = local_message(&w, sub_id, 1, start, end);
    assert_eq!(on_chain.len(), MSG_LEN as u32);
    for i in 0..MSG_LEN {
        assert_eq!(on_chain.get(i as u32).unwrap(), local[i]);
    }
}

#[test]
fn keepalive_does_not_move_money() {
    let w = world(86_400);
    let sub_id = fund_and_subscribe(&w, 1_000, 600, 10_000, 1_000);
    let before = w.bal(&w.contract);
    w.client().keepalive(&sub_id);
    assert_eq!(w.bal(&w.contract), before);
    books_balance(&w, &[sub_id]);
}

#[test]
#[should_panic]
fn rejects_a_short_dispute_window() {
    let env = test_env();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let token = Address::generate(&env);
    let monitor = BytesN::from_array(&env, &[5u8; 32]);
    let window = 10u64;
    env.register(
        NetBond,
        NetBondArgs::__constructor(&admin, &token, &monitor, &window),
    );
}
