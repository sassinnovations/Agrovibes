"use strict";

const CATEGORIES = [
  {
    key: "machinery",
    channel: "Rental",
    title: "Machinery",
    aliases: ["machinery", "tractor", "harvester", "plough", "thresher"],
    items: [
      { id: "rc_number", label: "Vehicle RC number", kind: "text", required: true, verify: "rc" },
      { id: "rc_front", label: "RC card photo, front", kind: "file", required: true, accept: "image" },
      { id: "rc_back", label: "RC card photo, back", kind: "file", required: true, accept: "image" },
      { id: "operator_dl", label: "Operator driving license number", kind: "text", required: true, verify: "dl" },
      { id: "operator_dl_dob", label: "Operator date of birth", kind: "date", required: true },
      { id: "operator_dl_expiry", label: "Driving license expiry", kind: "date", required: true, expiry: true },
      { id: "machine_plate_photo", label: "Machine photo with number plate", kind: "file", required: true, accept: "image" },
      { id: "insurance_copy", label: "Insurance copy", kind: "file", required: false, accept: "image_or_pdf", expiryField: "insurance_expiry" },
      { id: "insurance_expiry", label: "Insurance expiry", kind: "date", required: false, expiry: true },
      { id: "fitness_puc", label: "Fitness or PUC certificate", kind: "file", required: false, accept: "image_or_pdf", expiryField: "fitness_expiry" },
      { id: "fitness_expiry", label: "Fitness or PUC expiry", kind: "date", required: false, expiry: true }
    ]
  },
  {
    key: "drivers",
    channel: "Rental",
    title: "Drivers",
    aliases: ["drivers", "driver"],
    items: [
      { id: "dl_number", label: "Driving license number", kind: "text", required: true, verify: "dl" },
      { id: "dl_dob", label: "Date of birth on the license", kind: "date", required: true },
      { id: "dl_expiry", label: "Driving license expiry", kind: "date", required: true, expiry: true },
      { id: "dl_front", label: "Driving license photo, front", kind: "file", required: true, accept: "image" },
      { id: "dl_back", label: "Driving license photo, back", kind: "file", required: true, accept: "image" },
      { id: "vehicle_class", label: "Vehicle class", kind: "select", required: true, options: ["LMV", "HMV", "Tractor"] },
      { id: "kyc_id", label: "Govt ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "selfie_with_dl", label: "Live selfie holding the driving license", kind: "file", required: false, accept: "image" },
      { id: "machine_certificate", label: "Machine operation certificate", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  },
  {
    key: "farm_equipment",
    channel: "Rental",
    title: "Farm Equipment",
    aliases: ["farm equipment", "equipment", "pump", "sprayer", "drill", "hand tool"],
    items: [
      { id: "equipment_photo", label: "Live equipment photo", kind: "file", required: true, accept: "image" },
      { id: "purchase_bill", label: "Purchase invoice or bill (PDF or photo of the bill)", kind: "file", required: false, accept: "document", group: "ownership" },
      { id: "owner_declaration", label: "Owner self-declaration", kind: "textarea", required: false, group: "ownership" },
      { id: "warranty_card", label: "Brand warranty card (PDF or photo of the card)", kind: "file", required: false, accept: "document" },
      { id: "subsidy_bill", label: "Govt subsidy bill (PDF or photo of the bill)", kind: "file", required: false, accept: "document" }
    ],
    groups: [{ id: "ownership", label: "Purchase invoice or owner self-declaration", required: true }]
  },
  {
    key: "labor",
    channel: "Rental",
    title: "Labor",
    aliases: ["labor", "labour"],
    items: [
      { id: "kyc_id", label: "Team leader Govt ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "profile_selfie", label: "Live profile selfie", kind: "file", required: true, accept: "image" },
      { id: "worker_headcount", label: "Worker headcount", kind: "text", required: true },
      { id: "sarpanch_letter", label: "Sarpanch or FPO letter", kind: "file", required: false, accept: "image_or_pdf" },
      { id: "emergency_contact", label: "Emergency contact", kind: "text", required: false }
    ]
  },
  {
    key: "land",
    channel: "Rental",
    title: "Land",
    aliases: ["land"],
    items: [
      { id: "land_record", label: "Land record PDF or photo of Pahani, 7-12, Pattadar Passbook, or Adangal", kind: "file", required: true, accept: "document" },
      { id: "survey_no", label: "Survey number", kind: "text", required: true },
      { id: "acres", label: "Acres", kind: "text", required: true },
      { id: "owner_name", label: "Owner name as on the land record", kind: "text", required: true },
      { id: "water_photo", label: "Borewell or canal water photo", kind: "file", required: false, accept: "image" },
      { id: "soil_card", label: "Soil health card", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  },
  {
    key: "warehouse",
    channel: "Rental",
    title: "Warehouse",
    aliases: ["warehouse", "cold storage", "godown"],
    items: [
      { id: "deed_or_lease", label: "Ownership deed or lease copy", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "inside_photo", label: "Inside photo", kind: "file", required: true, accept: "image" },
      { id: "outside_photo", label: "Outside photo", kind: "file", required: true, accept: "image" },
      { id: "trade_license", label: "Local trade or panchayat license", kind: "file", required: true, accept: "image_or_pdf", expiryField: "trade_license_expiry" },
      { id: "trade_license_expiry", label: "Trade license expiry", kind: "date", required: false, expiry: true },
      { id: "gstin", label: "GSTIN", kind: "text", required: false, verify: "gstin" },
      { id: "fssai_number", label: "FSSAI number", kind: "text", required: false, verify: "fssai" },
      { id: "wdra_certificate", label: "WDRA certificate", kind: "file", required: false, accept: "image_or_pdf" },
      { id: "cold_chain", label: "FSSAI or cold-chain calibration", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  },
  {
    key: "drone_spraying",
    channel: "Services",
    title: "Drone Spraying",
    aliases: ["drone spraying", "drone"],
    items: [
      { id: "rpc_number", label: "DGCA remote pilot certificate number", kind: "text", required: true },
      { id: "rpc_expiry", label: "Remote pilot certificate expiry", kind: "date", required: true, expiry: true },
      { id: "rpc_file", label: "DGCA remote pilot certificate", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "drone_uin", label: "Drone UIN number", kind: "text", required: true },
      { id: "uin_photo", label: "Drone photo showing the UIN label", kind: "file", required: true, accept: "image" },
      { id: "liability_insurance", label: "Drone liability insurance", kind: "file", required: false, accept: "image_or_pdf", expiryField: "insurance_expiry" },
      { id: "insurance_expiry", label: "Insurance expiry", kind: "date", required: false, expiry: true },
      { id: "spraying_permit", label: "State spraying permit", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  },
  {
    key: "soil_testing",
    channel: "Services",
    title: "Soil Testing",
    aliases: ["soil testing", "soil"],
    items: [
      { id: "lab_certificate", label: "Lab or NABL certificate", kind: "file", required: false, accept: "image_or_pdf", group: "lab_proof" },
      { id: "kit_calibration", label: "Portable kit calibration proof", kind: "file", required: false, accept: "image_or_pdf", group: "lab_proof" },
      { id: "sample_report", label: "Sample soil report PDF", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "gstin", label: "GSTIN for the lab", kind: "text", required: false, verify: "gstin" },
      { id: "qualification", label: "Agronomist or chemist qualification proof", kind: "file", required: false, accept: "image_or_pdf" }
    ],
    groups: [{ id: "lab_proof", label: "Lab certificate or kit calibration proof", required: true }]
  },
  {
    key: "farm_consultancy",
    channel: "Services",
    title: "Farm Consultancy",
    aliases: ["farm consultancy", "consultancy"],
    items: [
      { id: "credential", label: "Agri degree, diploma, KVK certificate, or experience proof", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "kyc_id", label: "Govt photo ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "fpo_registration", label: "FPO or agri-clinic registration", kind: "file", required: false, accept: "image_or_pdf" },
      { id: "testimonials", label: "Farmer testimonials", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  },
  {
    key: "mechanic_services",
    channel: "Services",
    title: "Mechanic Services",
    aliases: ["mechanic services", "mechanic"],
    items: [
      { id: "kyc_id", label: "Technician Govt photo ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "mechanic_certificate", label: "ITI or mechanic certificate", kind: "file", required: false, accept: "image_or_pdf", group: "skill_proof" },
      { id: "toolkit_photo", label: "Field toolkit and van photo", kind: "file", required: false, accept: "image", group: "skill_proof" },
      { id: "brand_letter", label: "Brand-authorized mechanic letter", kind: "file", required: false, accept: "image_or_pdf" }
    ],
    groups: [{ id: "skill_proof", label: "Mechanic certificate or toolkit photo", required: true }]
  },
  {
    key: "equipment_repair",
    channel: "Services",
    title: "Equipment Repair",
    aliases: ["equipment repair", "workshop"],
    items: [
      { id: "workshop_front", label: "Workshop front photo", kind: "file", required: true, accept: "image" },
      { id: "workshop_bay", label: "Workshop bay photo", kind: "file", required: true, accept: "image" },
      { id: "shop_license", label: "Shop license, Udyam, or GST certificate", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "udyam", label: "Udyam number", kind: "text", required: false, verify: "udyam", group: "business_id" },
      { id: "gstin", label: "GSTIN", kind: "text", required: false, verify: "gstin", group: "business_id" },
      { id: "oem_letter", label: "OEM authorized service center letter", kind: "file", required: false, accept: "image_or_pdf" }
    ],
    groups: [{ id: "business_id", label: "Udyam number or GSTIN", required: true }]
  },
  {
    key: "irrigation_services",
    channel: "Services",
    title: "Irrigation Services",
    aliases: ["irrigation services", "irrigation"],
    items: [
      { id: "business_proof", label: "Business proof: Udyam, GST, or trade license", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "udyam", label: "Udyam number", kind: "text", required: false, verify: "udyam", group: "business_id" },
      { id: "gstin", label: "GSTIN", kind: "text", required: false, verify: "gstin", group: "business_id" },
      { id: "install_photo_1", label: "Past field installation photo 1", kind: "file", required: true, accept: "image" },
      { id: "install_photo_2", label: "Past field installation photo 2", kind: "file", required: true, accept: "image" },
      { id: "pmksy", label: "PMKSY subsidy empanelment", kind: "file", required: false, accept: "image_or_pdf" },
      { id: "brand_partner", label: "Brand partner certificate", kind: "file", required: false, accept: "image_or_pdf" }
    ],
    groups: [{ id: "business_id", label: "Udyam number or GSTIN", required: true }]
  },
  {
    key: "crop_inspection",
    channel: "Services",
    title: "Crop Inspection",
    aliases: ["crop inspection"],
    items: [
      { id: "kyc_id", label: "Scout Govt photo ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "scout_credential", label: "Agri diploma or scouting certificate", kind: "file", required: false, accept: "image_or_pdf", group: "scout_proof" },
      { id: "fpo_letter", label: "FPO letter", kind: "file", required: false, accept: "image_or_pdf", group: "scout_proof" },
      { id: "scouting_report", label: "Sample scouting or NDVI report", kind: "file", required: false, accept: "image_or_pdf" }
    ],
    groups: [{ id: "scout_proof", label: "Scouting certificate or FPO letter", required: true }]
  },
  {
    key: "inputs",
    channel: "Store",
    title: "Farm Inputs",
    aliases: ["farm inputs", "inputs", "seeds", "fertilizer", "pesticide"],
    items: [
      { id: "dealer_license", label: "Govt dealer license (Form O)", kind: "file", required: true, accept: "image_or_pdf", expiryField: "dealer_license_expiry" },
      { id: "dealer_license_number", label: "Dealer license number", kind: "text", required: true },
      { id: "dealer_license_expiry", label: "Dealer license expiry", kind: "date", required: true, expiry: true },
      { id: "gstin", label: "GSTIN", kind: "text", required: true, verify: "gstin" },
      { id: "gst_certificate", label: "GST registration certificate", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "product_label", label: "Real product label or batch photo", kind: "file", required: true, accept: "image" },
      { id: "dealership_letter", label: "Brand dealership letter", kind: "file", required: false, accept: "image_or_pdf" },
      { id: "batch_expiry", label: "Batch expiry date", kind: "date", required: false, expiry: true }
    ]
  },
  {
    key: "tools",
    channel: "Store",
    title: "Tools & Parts",
    aliases: ["tools & parts", "tools and parts", "tools"],
    items: [
      { id: "shop_proof", label: "Shop, Udyam, or GST proof", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "udyam", label: "Udyam number", kind: "text", required: false, verify: "udyam", group: "business_id" },
      { id: "gstin", label: "GSTIN", kind: "text", required: false, verify: "gstin", group: "business_id" },
      { id: "product_photo", label: "Real product and packaging photo", kind: "file", required: true, accept: "image" },
      { id: "oem_authorization", label: "Genuine OEM part authorization", kind: "file", required: false, accept: "image_or_pdf" }
    ],
    groups: [{ id: "business_id", label: "Udyam number or GSTIN", required: true }]
  },
  {
    key: "produce",
    channel: "Store",
    title: "Produce",
    aliases: ["produce"],
    items: [
      { id: "kyc_id", label: "Farmer Govt ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "crop_photo", label: "Real photo of the crop lot or bags", kind: "file", required: true, accept: "image" },
      { id: "organic_certificate", label: "Organic or NPOP certificate", kind: "file", required: false, accept: "image_or_pdf" },
      { id: "mandi_slip", label: "Mandi or quality slip", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  },
  {
    key: "course",
    channel: "Educators",
    title: "Course",
    aliases: ["course"],
    items: [
      { id: "kyc_id", label: "Educator Govt ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "credential", label: "Degree, KVK, or field experience proof", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "syllabus", label: "Module syllabus PDF or photo", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "sample_lesson", label: "Sample lesson or preview slides", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  },
  {
    key: "workshop",
    channel: "Educators",
    title: "Workshop",
    aliases: ["workshop training", "educator workshop"],
    items: [
      { id: "kyc_id", label: "Educator Govt ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "credential", label: "Educator credential", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "session_plan", label: "Session plan", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "venue_photo", label: "Venue photo", kind: "file", required: true, accept: "image" },
      { id: "past_workshop", label: "Past workshop photos or sample certificate", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  },
  {
    key: "webinar",
    channel: "Educators",
    title: "Webinar",
    aliases: ["webinar"],
    items: [
      { id: "kyc_id", label: "Speaker Govt ID already verified in provider KYC", kind: "kyc", required: true },
      { id: "expertise", label: "Speaker expertise proof", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "agenda", label: "Topic outline and agenda", kind: "file", required: true, accept: "image_or_pdf" },
      { id: "talk_preview", label: "Previous talk or slide preview", kind: "file", required: false, accept: "image_or_pdf" }
    ]
  }
];

function normalizeLabel(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function categoryForListing(category, channel, title) {
  const hay = normalizeLabel(`${category || ""} ${title || ""}`);
  const channelName = String(channel || "").trim();
  const exact = CATEGORIES.find((item) => normalizeLabel(item.title) === normalizeLabel(category) || item.key === normalizeLabel(category).replace(/ /g, "_"));
  if (exact) return exact;
  const scoped = CATEGORIES.filter((item) => !channelName || item.channel === channelName);
  const pool = scoped.length ? scoped : CATEGORIES;
  const matched = pool.find((item) => item.aliases.some((alias) => hay.includes(alias)));
  if (matched) return matched;
  if (channelName === "Services") return CATEGORIES.find((item) => item.key === "farm_consultancy");
  if (channelName === "Store") return CATEGORIES.find((item) => item.key === "produce");
  if (channelName === "Educators") return CATEGORIES.find((item) => item.key === "course");
  return CATEGORIES.find((item) => item.key === "farm_equipment");
}

function requirementsFor(category, channel, title) {
  const found = categoryForListing(category, channel, title);
  return {
    key: found.key,
    channel: found.channel,
    title: found.title,
    privacyNote: "These documents stay private. Buyers only see a Verified badge after admin review.",
    items: found.items,
    groups: found.groups || []
  };
}

function filled(value) {
  return String(value || "").trim().length > 0;
}

function missingProofs(requirements, fields, files) {
  const missing = [];
  const fieldMap = fields && typeof fields === "object" ? fields : {};
  const fileMap = files && typeof files === "object" ? files : {};
  for (const item of requirements.items) {
    if (!item.required) continue;
    if (item.kind === "kyc") continue;
    if (item.kind === "file") {
      if (!Number(fileMap[item.id])) missing.push(item.label);
      continue;
    }
    if (!filled(fieldMap[item.id])) missing.push(item.label);
  }
  for (const group of requirements.groups || []) {
    if (!group.required) continue;
    const members = requirements.items.filter((item) => item.group === group.id);
    const ok = members.some((item) => (item.kind === "file" ? Number(fileMap[item.id]) : filled(fieldMap[item.id])));
    if (!ok) missing.push(group.label);
  }
  return missing;
}

function earliestExpiry(requirements, fields) {
  const dates = [];
  for (const item of requirements.items) {
    if (!item.expiry) continue;
    const raw = String(fields?.[item.id] || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) dates.push(raw);
  }
  dates.sort();
  return dates[0] || null;
}

module.exports = {
  CATEGORIES,
  categoryForListing,
  requirementsFor,
  missingProofs,
  earliestExpiry
};
