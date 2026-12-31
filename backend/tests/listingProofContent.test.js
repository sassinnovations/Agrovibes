process.env.DATABASE_URL = "";
process.env.GEMINI_API_KEY = "test-key";
process.env.SUREPASS_TOKEN = "test-token";

const test = require("node:test");
const assert = require("node:assert/strict");
const { query } = require("../src/db");
const { CATEGORIES } = require("../src/listingProofCatalog");
const { EXPECTATIONS } = require("../src/listingProofContent");
const proofs = require("../src/listingProofs");

let surepassReply;
let geminiCalls = 0;

function reply(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

// Test files are "<field>:<anything>". The fake model accepts a file only for the field named in it.
global.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  if (!String(url).includes("generativelanguage")) return reply(surepassReply.status, surepassReply.body);
  geminiCalls += 1;
  const [prompt, file] = body.contents[0].parts;
  const [shows] = Buffer.from(file.inline_data.data, "base64").toString().split(":");
  const verdict = {
    detected: "a photo of a tractor",
    matches: prompt.text.includes(EXPECTATIONS[shows]?.[1] || "\u0000"),
    readable: true,
    confidence: 95
  };
  return reply(200, { candidates: [{ content: { parts: [{ text: JSON.stringify(verdict) }] } }] });
};

const file = (text) => ({ buffer: Buffer.from(text), mimetype: "image/jpeg", originalname: "OIP.jpg" });
const upload = (categoryKey, proofId, text) => proofs.saveProofFile(1, file(text), { categoryKey, proofId });

test.before(async () => {
  await query(`CREATE TABLE provider_kyc_submissions (id SERIAL PRIMARY KEY, user_id INTEGER, status TEXT)`);
  await query(`INSERT INTO provider_kyc_submissions (user_id, status) VALUES (1, 'approved')`);
});

test("every proof upload has a content rule", () => {
  for (const category of CATEGORIES) {
    for (const item of category.items) {
      if (item.kind === "file") assert.ok(EXPECTATIONS[item.id], `${category.key}.${item.id}`);
    }
  }
});

test("unrelated photos are rejected at upload", async () => {
  for (const [category, id] of [
    ["land", "land_record"],
    ["land", "water_photo"],
    ["land", "soil_card"],
    ["farm_equipment", "purchase_bill"],
    ["farm_equipment", "warranty_card"]
  ]) {
    await assert.rejects(() => upload(category, id, "tractor:1"), (error) => error.status === 422 && /tractor/.test(error.message));
    assert.ok((await upload(category, id, `${id}:1`)).id);
  }
});

test("submission rechecks files that skipped the upload check", async () => {
  const photo = await upload("farm_equipment", "equipment_photo", "equipment_photo:2");
  const legacy = await proofs.saveProofFile(1, file("tractor:2"));
  const submit = (files) =>
    proofs.prepareProofPacket({ userId: 1, category: "Farm Equipment", channel: "Rental", title: "Driller", proofs: { fields: {}, files } });

  await assert.rejects(() => submit({ equipment_photo: photo.id, purchase_bill: legacy.id }), /Purchase invoice or bill/);
  await assert.rejects(() => submit({ equipment_photo: photo.id, purchase_bill: photo.id }), /same file/);

  const bill = await upload("farm_equipment", "purchase_bill", "purchase_bill:2");
  await assert.rejects(() => submit({ equipment_photo: photo.id, purchase_bill: bill.id, warranty_card: bill.id }), /Brand warranty card/);

  const before = geminiCalls;
  const packet = await submit({ equipment_photo: photo.id, purchase_bill: bill.id });
  assert.equal(geminiCalls, before);
  assert.equal(packet.answers.purchase_bill.fileId, bill.id);
});

test("files are refused when the content check is not configured", async () => {
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(() => upload("land", "land_record", "land_record:3"), (error) => error.status === 503);
  process.env.GEMINI_API_KEY = "test-key";
});

test("a disabled Surepass API sends the license to admin review", async () => {
  surepassReply = { status: 401, body: { success: false, message: "Your access token is not valid for this API" } };
  const result = await proofs.runProofCheck("dl", "TS0920190001234", { dob: "15/01/1990", vehicleClass: "LMV" });
  assert.equal(result.manualReview, true);
  await assert.rejects(() => proofs.runProofCheck("dl", "12345678901", { dob: "1990-01-15" }), /driving license number/);

  const front = await upload("drivers", "dl_front", "dl_front:1");
  const back = await upload("drivers", "dl_back", "dl_back:1");
  const packet = await proofs.prepareProofPacket({
    userId: 1,
    category: "Drivers",
    channel: "Rental",
    title: "Driver",
    proofs: {
      fields: { dl_number: "TS0920190001234", dl_dob: "15/01/1990", dl_expiry: "01/04/2090", vehicle_class: "LMV" },
      files: { dl_front: front.id, dl_back: back.id }
    }
  });
  assert.equal(packet.checks[0].status, "manual_review");
  assert.equal(packet.earliestExpiry, "2090-04-01");
});

test("an invalid license is still rejected and a valid one passes", async () => {
  surepassReply = { status: 422, body: { success: false, message: "Verification Failed." } };
  await assert.rejects(() => proofs.runProofCheck("dl", "TS0920190001234", { dob: "1990-01-15" }), /Verification Failed/);

  surepassReply = {
    status: 200,
    body: { success: true, data: { name: "A B", doe: "1800-01-01", transport_doe: "2090-01-01", vehicle_classes: ["TRANS"] } }
  };
  const result = await proofs.runProofCheck("dl", "TS0920190001234", { dob: "1990-01-15", vehicleClass: "HMV" });
  assert.equal(result.expiry, "2090-01-01");
});
