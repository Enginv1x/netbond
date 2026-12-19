//! Testnet play-money faucet.
//!
//! This is not the bond. Reviewers call `drip` once to receive nUSDC so they
//! can subscribe without Circle's faucet. The issuer funds this contract
//! ahead of time. Each address can drip once.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, panic_with_error, token::TokenClient,
    Address, Env,
};

const LEDGERS_PER_DAY: u32 = 17_280;
const TTL_THRESHOLD: u32 = 10 * LEDGERS_PER_DAY;
const TTL_EXTEND: u32 = 60 * LEDGERS_PER_DAY;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    AlreadyClaimed = 2,
    FaucetEmpty = 3,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
enum DataKey {
    Token,
    Amount,
    Claimed(Address),
}

#[contract]
pub struct Faucet;

#[contractimpl]
impl Faucet {
    pub fn __constructor(env: Env, token: Address, drip_amount: i128) {
        if drip_amount <= 0 {
            panic_with_error!(&env, Error::BadAmount);
        }
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Amount, &drip_amount);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Pay `drip_amount` to `to`, once. `to` must sign.
    pub fn drip(env: Env, to: Address) -> Result<i128, Error> {
        to.require_auth();
        let key = DataKey::Claimed(to.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::AlreadyClaimed);
        }
        let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        let amount: i128 = env.storage().instance().get(&DataKey::Amount).unwrap();
        let me = env.current_contract_address();
        let balance = TokenClient::new(&env, &token).balance(&me);
        if balance < amount {
            return Err(Error::FaucetEmpty);
        }
        // Record the claim before the transfer so a callback cannot drip twice.
        env.storage().persistent().set(&key, &true);
        env.storage()
            .persistent()
            .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        TokenClient::new(&env, &token).transfer(&me, &to, &amount);
        Ok(amount)
    }

    pub fn drip_amount(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::Amount).unwrap()
    }

    pub fn has_claimed(env: Env, to: Address) -> bool {
        env.storage().persistent().has(&DataKey::Claimed(to))
    }

    pub fn available(env: Env) -> i128 {
        let token: Address = env.storage().instance().get(&DataKey::Token).unwrap();
        TokenClient::new(&env, &token).balance(&env.current_contract_address())
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::Address as _;
    use soroban_sdk::testutils::EnvTestConfig;
    use soroban_sdk::token::{StellarAssetClient, TokenClient};
    use soroban_sdk::{Address, Env};

    fn test_env() -> Env {
        Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        })
    }

    #[test]
    fn drip_pays_once() {
        let env = test_env();
        env.mock_all_auths();
        let issuer = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(issuer);
        let token = sac.address();
        let amount = 500_000_000i128;
        let faucet = env.register(Faucet, FaucetArgs::__constructor(&token, &amount));
        StellarAssetClient::new(&env, &token).mint(&faucet, &(amount * 2));
        let user = Address::generate(&env);
        let client = FaucetClient::new(&env, &faucet);

        assert_eq!(client.drip(&user), amount);
        assert_eq!(TokenClient::new(&env, &token).balance(&user), amount);
        assert!(client.has_claimed(&user));
        assert_eq!(client.try_drip(&user), Err(Ok(Error::AlreadyClaimed)));

        let other = Address::generate(&env);
        assert_eq!(client.drip(&other), amount);
        assert_eq!(client.available(), 0);
    }

    #[test]
    fn empty_faucet_does_not_mark_the_address() {
        let env = test_env();
        env.mock_all_auths();
        let issuer = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(issuer);
        let token = sac.address();
        let faucet = env.register(Faucet, FaucetArgs::__constructor(&token, &10i128));
        let user = Address::generate(&env);
        let client = FaucetClient::new(&env, &faucet);
        assert_eq!(client.try_drip(&user), Err(Ok(Error::FaucetEmpty)));
        assert!(!client.has_claimed(&user));
    }

    #[test]
    fn drip_requires_a_signature() {
        // Auth is checked before the token is touched, so this does not need a funded faucet.
        let env = test_env();
        let token = Address::generate(&env);
        let faucet = env.register(Faucet, FaucetArgs::__constructor(&token, &10i128));
        let user = Address::generate(&env);
        let client = FaucetClient::new(&env, &faucet);
        assert!(client.try_drip(&user).is_err());
    }
}
