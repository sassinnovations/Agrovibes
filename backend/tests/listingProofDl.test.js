const test = require("node:test");
const assert = require("node:assert/strict");
const { parseIsoDate } = require("../src/providerKycIdentity");

test("driving license dates accept ISO and day-first formats", () => {
  assert.equal(parseIsoDate("1990-01-15"), "1990-01-15");
  assert.equal(parseIsoDate("15/01/1990"), "1990-01-15");
  assert.equal(parseIsoDate("15-01-1990"), "1990-01-15");
  assert.equal(parseIsoDate("15.01.1990"), "1990-01-15");
  assert.equal(parseIsoDate("15 Jan 1990"), "");
});
