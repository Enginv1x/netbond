//! The exact bytes a monitor signs.
//!
//! A report is not a free-form message. Both the contract and the off-chain
//! monitor build the same 104-byte string:
//!
//! ```text
//! offset  length  field
//! 0       16      ASCII "NETBONDOUTAGE_V1"
//! 16      56      this contract's id (C... address)
//! 72      8       subscription id, big-endian
//! 80      8       nonce, big-endian
//! 88      8       outage start, unix seconds, big-endian
//! 96      8       outage end, unix seconds, big-endian
//! ```
//!
//! The contract id is inside the message so a signature for one deployment
//! cannot be replayed against another. The nonce stops a replay against the
//! same subscription. The monitor signs these bytes with a normal ed25519 key.

pub const MAGIC: &[u8; 16] = b"NETBONDOUTAGE_V1";
pub const MSG_LEN: usize = 104;

pub fn write_outage_message(
    out: &mut [u8; MSG_LEN],
    contract_id: &[u8; 56],
    sub_id: u64,
    nonce: u64,
    outage_start: u64,
    outage_end: u64,
) {
    out[..16].copy_from_slice(MAGIC);
    out[16..72].copy_from_slice(contract_id);
    out[72..80].copy_from_slice(&sub_id.to_be_bytes());
    out[80..88].copy_from_slice(&nonce.to_be_bytes());
    out[88..96].copy_from_slice(&outage_start.to_be_bytes());
    out[96..104].copy_from_slice(&outage_end.to_be_bytes());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layout_is_fixed_width_and_big_endian() {
        let mut contract_id = [b'A'; 56];
        contract_id[0] = b'C';
        let mut out = [0u8; MSG_LEN];
        write_outage_message(&mut out, &contract_id, 1, 1, 1_700_000_000, 1_700_000_030);

        assert_eq!(&out[..16], b"NETBONDOUTAGE_V1");
        assert_eq!(&out[16..72], &contract_id[..]);
        assert_eq!(&out[72..80], &1u64.to_be_bytes());
        assert_eq!(&out[80..88], &1u64.to_be_bytes());
        assert_eq!(&out[88..96], &1_700_000_000u64.to_be_bytes());
        assert_eq!(&out[96..104], &1_700_000_030u64.to_be_bytes());
        assert_eq!(out.len(), 104);
    }
}
