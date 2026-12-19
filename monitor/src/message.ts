/**
 * The 104-byte outage message. This must match contracts/netbond/src/message.rs.
 *
 *   0   16  ASCII "NETBONDOUTAGE_V1"
 *  16   56  contract id (the C... address)
 *  72    8  subscription id, big-endian
 *  80    8  nonce, big-endian
 *  88    8  outage start, unix seconds, big-endian
 *  96    8  outage end, unix seconds, big-endian
 */

export const MAGIC = "NETBONDOUTAGE_V1";
export const MESSAGE_LEN = 104;

export function encodeOutageMessage(parts: {
  contractId: string;
  subId: bigint;
  nonce: bigint;
  outageStart: bigint;
  outageEnd: bigint;
}): Buffer {
  if (parts.contractId.length !== 56) {
    throw new Error("Contract id must be the 56-character C... address");
  }
  const out = Buffer.alloc(MESSAGE_LEN);
  out.write(MAGIC, 0, "ascii");
  out.write(parts.contractId, 16, "ascii");
  out.writeBigUInt64BE(parts.subId, 72);
  out.writeBigUInt64BE(parts.nonce, 80);
  out.writeBigUInt64BE(parts.outageStart, 88);
  out.writeBigUInt64BE(parts.outageEnd, 96);
  return out;
}
