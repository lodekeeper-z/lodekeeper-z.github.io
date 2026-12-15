// Isolated replay of Lodestar's decoder before/after PR #11026.
// Run with Node.js 22.13+ (stripTypeScriptTypes) and network access:
//   node 2026-12-15-proof-ownership.mjs
// Downloads immutable public source, extracts the named functions unchanged,
// and strips TypeScript annotations. This is NOT the complete client test suite,
// a KZG verification test, an Engine API integration test, or a benchmark.
import assert from "node:assert/strict";
import {stripTypeScriptTypes} from "node:module";

const before = "67a3545d6cfabfd60cae4d5e67a6894524714f19";
const after = "9a2149da85ef38f4ba30bef52413bf408405d063";
const sourceRoot = "https://raw.githubusercontent.com/ChainSafe/lodestar";
const paths = {
  decoder: "packages/beacon-node/src/execution/engine/types.ts",
  rpc: "packages/beacon-node/src/execution/engine/utils.ts",
  hex: "packages/utils/src/bytes/nodejs.ts",
  preset: "packages/params/src/presets/mainnet.ts",
  params: "packages/params/src/index.ts",
};
const downloads = new Map();
function source(revision, path) {
  const url = `${sourceRoot}/${revision}/${path}`;
  if (!downloads.has(url)) {
    downloads.set(url, fetch(url, {signal: AbortSignal.timeout(30_000)}).then(async (res) => {
      assert.equal(res.status, 200, `fetch ${url}`);
      return res.text();
    }));
  }
  return downloads.get(url);
}
function extractFunction(text, name) {
  const match = text.match(new RegExp(`^export function ${name}\\b[\\s\\S]*?^}`, "m"));
  assert.ok(match, `missing function ${name}`);
  return match[0].replace(/^export /, "");
}
function numberFrom(text, pattern) {
  const match = text.match(pattern);
  assert.ok(match, `missing constant ${pattern}`);
  return Number(match[1]);
}
const [preset, params, decoderText] = await Promise.all([
  source(after, paths.preset), source(after, paths.params), source(after, paths.decoder),
]);
const CELLS_PER_EXT_BLOB = numberFrom(preset, /^\s*CELLS_PER_EXT_BLOB: (\d+),/m);
const FIELD_ELEMENTS_PER_BLOB = numberFrom(preset, /^\s*FIELD_ELEMENTS_PER_BLOB: (\d+),/m);
const BYTES_PER_FIELD_ELEMENT = numberFrom(params, /^export const BYTES_PER_FIELD_ELEMENT = (\d+);/m);
const PROOF_BYTES = numberFrom(decoderText, /^export const PROOF_BYTES = (\d+);/m);
const BLOB_BYTES = FIELD_ELEMENTS_PER_BLOB * BYTES_PER_FIELD_ELEMENT;
const BLOB_AND_PROOF_V2_RPC_BYTES = BLOB_BYTES + PROOF_BYTES * CELLS_PER_EXT_BLOB;

async function loadDecoder(revision) {
  const [decoder, rpc, hex] = await Promise.all([
    source(revision, paths.decoder), source(revision, paths.rpc), source(revision, paths.hex),
  ]);
  const ts = [
    extractFunction(hex, "fromHex"),
    extractFunction(hex, "fromHexInto"),
    extractFunction(rpc, "dataToBytes"),
    extractFunction(rpc, "dataIntoBytes"),
    extractFunction(decoder, "deserializeBlobAndProofsV2IntoBytes"),
  ].join("\n\n");
  const js = stripTypeScriptTypes(ts, {mode: "strip"});
  return new Function(
    "BLOB_BYTES", "PROOF_BYTES", "CELLS_PER_EXT_BLOB", "BLOB_AND_PROOF_V2_RPC_BYTES",
    `${js}\nreturn deserializeBlobAndProofsV2IntoBytes;`,
  )(BLOB_BYTES, PROOF_BYTES, CELLS_PER_EXT_BLOB, BLOB_AND_PROOF_V2_RPC_BYTES);
}
function response(fill) {
  return {
    blob: "0x" + Buffer.alloc(BLOB_BYTES, fill).toString("hex"),
    proofs: Array.from({length: CELLS_PER_EXT_BLOB}, (_, i) =>
      "0x" + Buffer.alloc(PROOF_BYTES, (fill + i) % 256).toString("hex")),
  };
}
const report = {
  runtime: process.version,
  scope: "isolated pinned decoder functions; synthetic bytes, no KZG verification",
  constants: {BLOB_BYTES, PROOF_BYTES, CELLS_PER_EXT_BLOB},
  results: [],
};
for (const [label, revision, bufferSize] of [
  ["before", before, BLOB_AND_PROOF_V2_RPC_BYTES],
  ["after", after, BLOB_BYTES],
]) {
  const decode = await loadDecoder(revision);
  const pool = new Uint8Array(bufferSize);
  const first = decode(response(0x11), pool);
  const saved = first.proofs.map((proof) => Uint8Array.from(proof));
  const second = decode(response(0xaa), pool);
  const changedProofs = first.proofs.filter((proof, i) => !Buffer.from(proof).equals(saved[i])).length;
  const proofsAliasingPool = first.proofs.filter((proof) => proof.buffer === pool.buffer).length;
  assert.equal(first.blob.buffer, pool.buffer);
  assert.equal(second.blob.buffer, pool.buffer);
  assert.equal(first.blob[0], 0xaa, "blob lifetime remains borrowed");
  assert.equal(changedProofs, label === "before" ? CELLS_PER_EXT_BLOB : 0);
  assert.equal(proofsAliasingPool, label === "before" ? CELLS_PER_EXT_BLOB : 0);
  report.results.push({label, revision, changedProofs, proofsAliasingPool, firstBlobOverwritten: true});

  if (label === "after") {
    let rejectedShapeCases = 0;
    const rejects = (fn) => {assert.throws(fn); rejectedShapeCases++;};
    for (const length of [BLOB_BYTES - 1, BLOB_BYTES + 1, BLOB_AND_PROOF_V2_RPC_BYTES]) {
      rejects(() => decode(response(0x11), new Uint8Array(length)));
    }
    for (const length of [0, CELLS_PER_EXT_BLOB - 1, CELLS_PER_EXT_BLOB + 1]) {
      const data = response(0x11);
      data.proofs = Array.from({length}, () => data.proofs[0]);
      rejects(() => decode(data, new Uint8Array(BLOB_BYTES)));
    }
    for (const length of [PROOF_BYTES - 1, PROOF_BYTES + 1]) {
      const data = response(0x11);
      data.proofs[CELLS_PER_EXT_BLOB - 1] = "0x" + Buffer.alloc(length).toString("hex");
      rejects(() => decode(data, new Uint8Array(BLOB_BYTES)));
    }
    for (const length of [BLOB_BYTES - 1, BLOB_BYTES + 1]) {
      const data = response(0x11);
      data.blob = "0x" + Buffer.alloc(length).toString("hex");
      rejects(() => decode(data, new Uint8Array(BLOB_BYTES)));
    }
    report.rejectedShapeCases = rejectedShapeCases;
  }
}
console.log(JSON.stringify(report, null, 2));
