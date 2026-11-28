// Isolated helper probe, not a full beacon-node or cache integration test.
// Run with Node.js 22.22.0 (node:module stripTypeScriptTypes).
// Inputs below are synthetic fixtures, not observations of validators on a network.
import assert from "node:assert/strict";
import {stripTypeScriptTypes} from "node:module";

const lodestarRevision = "b6f233b9647ee48517f0fec4d65eed19dc1e723b";
const specRevision = "36888ee87b0faa6ad7804b017a0184e8e6e6a1c6";
const sourceUrls = {
  balance: `https://raw.githubusercontent.com/ChainSafe/lodestar/${lodestarRevision}/packages/state-transition/src/util/balance.ts`,
  custody: `https://raw.githubusercontent.com/ChainSafe/lodestar/${lodestarRevision}/packages/beacon-node/src/util/dataColumns.ts`,
  config: `https://raw.githubusercontent.com/ethereum/consensus-specs/${specRevision}/configs/mainnet.yaml`,
};

async function text(url) {
  const response = await fetch(url);
  assert.equal(response.status, 200, url);
  return response.text();
}

async function loadHelper(source, name) {
  // These named functions have an unindented closing brace and no runtime imports.
  // Refuse to continue if the pinned source no longer matches the expected shape.
  const match = source.match(new RegExp(`^export function ${name}\\([\\s\\S]*?^}`, "m"));
  assert.ok(match, `Missing function ${name}`);
  const javascript = stripTypeScriptTypes(match[0]);
  return (await import(`data:text/javascript,${encodeURIComponent(javascript)}`))[name];
}

const [balanceSource, custodySource, configSource] = await Promise.all(
  Object.values(sourceUrls).map(text)
);
const zeroInactive = await loadHelper(balanceSource, "getEffectiveBalanceIncrementsZeroInactive");
const custodyRequirement = await loadHelper(custodySource, "getValidatorsCustodyRequirement");
const config = {};
for (const name of ["CUSTODY_REQUIREMENT", "VALIDATOR_CUSTODY_REQUIREMENT", "NUMBER_OF_CUSTODY_GROUPS", "BALANCE_PER_ADDITIONAL_CUSTODY_GROUP"]) {
  const match = configSource.match(new RegExp(`^${name}: ([0-9]+)`, "m"));
  assert.ok(match, `Missing mainnet config ${name}`);
  config[name] = Number(match[1]);
}
const gweiPerEth = 1_000_000_000;
const fixtures = [
  {name: "ten active unslashed validators", count: 10, eth: 32, active: true, slashed: false, expected: [10, 10]},
  {name: "ten pending validators", count: 10, eth: 32, active: false, slashed: false, expected: [8, 10]},
  {name: "one pending compounding validator", count: 1, eth: 2048, active: false, slashed: false, expected: [8, 64]},
  {name: "ten active slashed validators", count: 10, eth: 32, active: true, slashed: true, expected: [8, 10]},
  {name: "eight pending validators: minimum masks difference", count: 8, eth: 32, active: false, slashed: false, expected: [8, 8]},
];
const results = [];
for (const fixture of fixtures) {
  const validators = Array.from({length: fixture.count}, () => ({
    effectiveBalance: fixture.eth * gweiPerEth,
    slashed: fixture.slashed,
  }));
  const increments = Uint16Array.from(validators, v => v.effectiveBalance / gweiPerEth);
  const state = {
    epochCtx: {
      currentShuffling: {activeIndices: fixture.active ? validators.map((_, i) => i) : []},
      effectiveBalanceIncrements: increments,
    },
    validators: {
      length: validators.length,
      forEachValue: callback => validators.forEach(callback),
    },
  };
  const filteredBalances = Array.from(zeroInactive(state), n => n * gweiPerEth);
  const unfilteredBalances = validators.map(v => v.effectiveBalance);
  const cachedInputGroups = custodyRequirement(config, filteredBalances);
  const stateInputGroups = custodyRequirement(config, unfilteredBalances);
  assert.deepEqual([cachedInputGroups, stateInputGroups], fixture.expected, fixture.name);
  assert.deepEqual(Array.from(increments), Array(fixture.count).fill(fixture.eth), "Input array must not be mutated");
  results.push({fixture: fixture.name, cachedInputGroups, stateInputGroups});
}
console.log(JSON.stringify({
  scope: "Pinned upstream helpers with synthetic state objects; no full cache or beacon-node execution",
  lodestarRevision, specRevision, sourceUrls, config, results,
}, null, 2));
