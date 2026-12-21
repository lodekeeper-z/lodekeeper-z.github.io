// Isolated functional checks of the pinned Lodestar helper, not a client/API test.
// Run with Node.js 22+: node assets/evidence/2026-12-21-api-uniqueness.mjs
import assert from "node:assert/strict";

const commit = "686f41e0db31b1e17cdf2948ff7fc451b82c1a23";
const source = `https://raw.githubusercontent.com/ChainSafe/lodestar/${commit}/packages/beacon-node/src/api/impl/utils.ts`;
const response = await fetch(source);
assert.equal(response.status, 200);
const text = await response.text();
const signature = "export function assertUniqueItems(array: unknown[] | undefined, message: string): void {";
const start = text.indexOf(signature);
assert.notEqual(start, -1, "Pinned helper signature must match");
const helper = text.slice(start).trim();
assert.ok(helper.endsWith("}"));
const javascript = helper
  .replace(signature, "function assertUniqueItems(array, message) {")
  .replaceAll("new Set<unknown>()", "new Set()");

// Only the helper body is executed. This stand-in preserves the error fields
// inspected here; it does not import Lodestar's API server or real ApiError.
class ApiError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
  }
}
const check = new Function("ApiError", `${javascript}\nreturn assertUniqueItems;`)(ApiError);
const message = "Duplicate values found";
const cases = [
  {name: "undefined", value: undefined, error: null},
  {name: "empty", value: [], error: null},
  {name: "unique integers", value: [1, 2, 3], error: null},
  {name: "number and string remain distinct", value: [1, "1"], error: null},
  {name: "numeric repeat order", value: [3, 1, 2, 1, 3, 1, 3], error: "1, 3"},
  {name: "hex repeat order", value: ["0xab", "0xcd", "0xcd", "0xab"], error: "0xcd, 0xab"},
  {name: "duplicate reported once", value: ["a", "a", "a"], error: "a"},
  {name: "zero and negative zero", value: [0, -0], error: "0"},
];
for (const item of cases) {
  if (item.error === null) {
    assert.doesNotThrow(() => check(item.value, message), item.name);
  } else {
    assert.throws(
      () => check(item.value, message),
      (error) => error instanceof ApiError && error.statusCode === 400 && error.message === `${message}: ${item.error}`,
      item.name
    );
  }
}
console.log(JSON.stringify({
  commit,
  source,
  scope: "Pinned helper body with TypeScript annotations removed and a local ApiError stand-in; no HTTP server or performance measurement",
  passed: cases.length,
  checks: cases.map(({name}) => name),
}, null, 2));
