const test = require("node:test");
const assert = require("node:assert/strict");
const { CATEGORIES, requirementsFor, missingProofs, earliestExpiry } = require("../src/listingProofCatalog");

test("all 19 listing categories have a proof catalog", () => {
  assert.equal(CATEGORIES.length, 19);
  const keys = CATEGORIES.map((item) => item.key);
  assert.equal(new Set(keys).size, 19);
});

test("machinery requires RC, license, and plate photo", () => {
  const requirements = requirementsFor("Machinery", "Rental", "Mahindra tractor");
  assert.equal(requirements.key, "machinery");
  const missing = missingProofs(requirements, {}, {});
  assert.ok(missing.includes("Vehicle RC number"));
  assert.ok(missing.includes("Operator driving license number"));
  assert.ok(missing.includes("Machine photo with number plate"));
});

test("farm equipment accepts a bill or an owner declaration", () => {
  const requirements = requirementsFor("Farm Equipment", "Rental", "Water pump");
  const files = { equipment_photo: 1 };
  assert.deepEqual(missingProofs(requirements, {}, files), ["Purchase invoice or owner self-declaration"]);
  assert.deepEqual(missingProofs(requirements, { owner_declaration: "I own this pump." }, files), []);
  assert.equal(requirements.items.find((item) => item.id === "purchase_bill")?.accept, "document");
  assert.equal(requirements.items.find((item) => item.id === "warranty_card")?.accept, "document");
});

test("land records are collected as documents", () => {
  const requirements = requirementsFor("Land", "Rental", "5 acre farm");
  assert.equal(requirements.items.find((item) => item.id === "land_record")?.accept, "document");
});

test("tractor titles map to machinery proofs", () => {
  assert.equal(requirementsFor("Tractor 50 HP", "Rental", "Tractor").key, "machinery");
});

test("earliest expiry uses the soonest dated proof", () => {
  const requirements = requirementsFor("Drivers", "Rental", "Driver");
  assert.equal(earliestExpiry(requirements, { dl_expiry: "2027-04-01" }), "2027-04-01");
});
