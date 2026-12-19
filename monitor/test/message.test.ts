import assert from "node:assert/strict";
import test from "node:test";
import { encodeOutageMessage, MAGIC, MESSAGE_LEN } from "../src/message.ts";

test("outage message is 104 bytes and big-endian", () => {
  const contractId = `C${"A".repeat(55)}`;
  const message = encodeOutageMessage({
    contractId,
    subId: 1n,
    nonce: 1n,
    outageStart: 1_700_000_000n,
    outageEnd: 1_700_000_030n,
  });

  assert.equal(message.length, MESSAGE_LEN);
  assert.equal(message.subarray(0, 16).toString("ascii"), MAGIC);
  assert.equal(message.subarray(16, 72).toString("ascii"), contractId);
  assert.equal(message.readBigUInt64BE(72), 1n);
  assert.equal(message.readBigUInt64BE(80), 1n);
  assert.equal(message.readBigUInt64BE(88), 1_700_000_000n);
  assert.equal(message.readBigUInt64BE(96), 1_700_000_030n);
});

test("a contract id of the wrong length is rejected", () => {
  assert.throws(() =>
    encodeOutageMessage({
      contractId: "CABC",
      subId: 1n,
      nonce: 1n,
      outageStart: 1n,
      outageEnd: 2n,
    }),
  );
});
