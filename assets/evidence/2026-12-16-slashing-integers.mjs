// Run with Node.js 22+: node 2026-12-16-slashing-integers.mjs
// This probes representation loss, NOT signature validity, native bindings,
// fork-choice behavior, or an end-to-end slashing. Inputs are synthetic.
import assert from "node:assert/strict";
import {createHash} from "node:crypto";

const before = "fcd0442137fe0b8297d9780c384378df2e131359";
const after = "11e742a50b8357cd98aaac2d8e88cf19d2ee3a35";
const path = "packages/fork-choice/src/forkChoice/nativeForkChoice.ts";
async function source(sha) {
  const url = `https://raw.githubusercontent.com/ChainSafe/lodestar/${sha}/${path}`;
  const response = await fetch(url);
  assert.equal(response.status, 200, url);
  const text = await response.text();
  return {url, text, sha256: createHash("sha256").update(text).digest("hex")};
}
const [oldSource, newSource] = await Promise.all([source(before), source(after)]);
const signature = 'function toNativeAttestationData(data: AttesterSlashing["attestation1"]["data"]): NativeAttestationData {';
assert.equal(oldSource.text.split(signature).length, 2, "exactly one old adapter");
const tail = oldSource.text.split(signature)[1];
const end = tail.indexOf("\n}");
assert.ok(end >= 0, "adapter terminator");
const convert = new Function("data", tail.slice(0, end));
assert.ok(!newSource.text.includes("function toNativeAttestationData("));
assert.match(newSource.text, /this\.store\.onAttesterSlashing\(\s*attestation1\.data,\s*Uint32Array\.from\(attestation1\.attestingIndices\),\s*attestation2\.data,/);

const large = 2n ** 60n;
const root = new Uint8Array(32);
const data = (sourceEpoch, targetEpoch) => ({
  slot: large, index: large, beaconBlockRoot: root,
  source: {epoch: sourceEpoch, root}, target: {epoch: targetEpoch, root},
});
// Only the surround-vote comparison from the phase0 spec is evaluated here.
const surrounds = (a, b) => a.source.epoch < b.source.epoch && b.target.epoch < a.target.epoch;
const outer = data(large, large + 3n);
const inner = data(large + 1n, large + 2n);
assert.equal(surrounds(outer, inner), true);
assert.equal(surrounds(convert(outer), convert(inner)), false);
const epochs = [outer.source.epoch, inner.source.epoch, inner.target.epoch, outer.target.epoch];
const rounded = epochs.map(Number);
assert.equal(new Set(epochs).size, 4);
assert.equal(new Set(rounded).size, 1);
assert.equal(rounded.every(Number.isSafeInteger), false);

const maxU64 = 2n ** 64n - 1n;
assert.equal(BigInt(convert(data(0n, maxU64)).target.epoch), 2n ** 64n);
const smallOuter = data(10n, 13n);
const smallInner = data(11n, 12n);
assert.equal(surrounds(convert(smallOuter), convert(smallInner)), true);

console.log(JSON.stringify({
  node: process.version,
  sources: [oldSource, newSource].map(({url, sha256}) => ({url, sha256})),
  exactEpochs: epochs.map(String),
  roundedEpochsAsIntegers: rounded.map(x => BigInt(x).toString()),
  surroundWithBigInt: surrounds(outer, inner),
  surroundAfterOldAdapter: surrounds(convert(outer), convert(inner)),
  roundedEpochsAreSafeIntegers: rounded.every(Number.isSafeInteger),
  maxU64: maxU64.toString(),
  maxU64AfterNumberRoundTrip: BigInt(Number(maxU64)).toString(),
  smallEpochControl: surrounds(convert(smallOuter), convert(smallInner)),
  newSourcePassesSlashingDataDirectly: true,
  scope: "JavaScript adapter and integer comparisons only; native binding not executed",
}, null, 2));
