// Reproduce with Node.js and @chainsafe/ssz@1.6.2 installed:
//   npm install --no-save @chainsafe/ssz@1.6.2
//   node 2026-12-02-cell-proof-limits.mjs
// SSZ_MODULE_URL optionally selects an existing installation's lib/index.js.
// These are synthetic SSZ byte vectors, NOT cryptographically valid KZG proofs.
// No node, network, KZG verification, or full Lodestar suite is exercised.
// Mainnet preset sources:
// https://github.com/ethereum/consensus-specs/blob/7091c5ce64c9dbaf98543f4dd9978d0f55d3e984/presets/mainnet/fulu.yaml
// https://github.com/ethereum/consensus-specs/blob/7091c5ce64c9dbaf98543f4dd9978d0f55d3e984/presets/mainnet/deneb.yaml
// Type change:
// https://github.com/ChainSafe/lodestar/blob/1ccd296a01fc475d55f4914f2d70a5146f69c392/packages/types/src/fulu/sszTypes.ts
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";

const moduleUrl = import.meta.resolve(process.env.SSZ_MODULE_URL ?? "@chainsafe/ssz");
const packageInfo = JSON.parse(readFileSync(new URL("../package.json", moduleUrl), "utf8"));
assert.equal(packageInfo.name, "@chainsafe/ssz");
assert.equal(packageInfo.version, "1.6.2");
const {ByteVectorType, ListCompositeType} = await import(moduleUrl);

const FIELD_ELEMENTS_PER_EXT_BLOB = 8192;
const CELLS_PER_EXT_BLOB = 128;
const MAX_BLOB_COMMITMENTS_PER_BLOCK = 4096;
const BYTES_PER_PROOF = 48;
const oldLimit = FIELD_ELEMENTS_PER_EXT_BLOB * MAX_BLOB_COMMITMENTS_PER_BLOCK;
const newLimit = CELLS_PER_EXT_BLOB * MAX_BLOB_COMMITMENTS_PER_BLOCK;
const proof = new ByteVectorType(BYTES_PER_PROOF);
const oldType = new ListCompositeType(proof, oldLimit);
const newType = new ListCompositeType(proof, newLimit);

const examples = [];
for (const count of [0, 1, CELLS_PER_EXT_BLOB]) {
  const value = Array.from({length: count}, (_, i) =>
    Uint8Array.from({length: BYTES_PER_PROOF}, (_, j) => (i + j) % 256)
  );
  const oldBytes = oldType.serialize(value);
  const newBytes = newType.serialize(value);
  assert.deepEqual(oldBytes, newBytes);
  assert.deepEqual(oldType.deserialize(newBytes), value);
  assert.deepEqual(newType.deserialize(oldBytes), value);
  const oldRoot = Buffer.from(oldType.hashTreeRoot(value)).toString("hex");
  const newRoot = Buffer.from(newType.hashTreeRoot(value)).toString("hex");
  assert.notEqual(oldRoot, newRoot);
  examples.push({count, bytes: newBytes.length, sameEncoding: true, oldRoot, newRoot});
}

// Allocate only just beyond the corrected limit, never the old maximum.
const oversized = new Uint8Array((newLimit + 1) * BYTES_PER_PROOF);
assert.equal(newType.deserialize(oversized.subarray(0, newLimit * BYTES_PER_PROOF)).length, newLimit);
assert.equal(oldType.deserialize(oversized).length, newLimit + 1);
let rejection;
try {
  newType.deserialize(oversized);
} catch (error) {
  rejection = error.message;
}
assert.ok(rejection, "corrected type must reject newLimit + 1 entries");
assert.match(rejection, /over limit/);

console.log(JSON.stringify({
  library: `${packageInfo.name}@${packageInfo.version}`,
  oldLimit,
  newLimit,
  ratio: oldLimit / newLimit,
  examples,
  boundary: {
    correctedMaximumAccepted: newLimit,
    oversizedCount: newLimit + 1,
    oversizedAcceptedByOldType: true,
    correctedTypeRejection: rejection,
  },
  scope: "SSZ list encoding, decoding, and roots only; synthetic proof bytes",
}, null, 2));
