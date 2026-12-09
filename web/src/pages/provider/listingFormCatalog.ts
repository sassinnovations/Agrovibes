export type ListingChannel = "Store" | "Rental" | "Services" | "Educators";

export type AssetOption = {
  id: string;
  title: string;
  subtitle: string;
};

export const CHANNELS: ListingChannel[] = ["Store", "Rental", "Services", "Educators"];

export const RENTAL_ASSETS: AssetOption[] = [
  { id: "farm_equipment", title: "Farm Equipment", subtitle: "Pumps, Sprayers, Drills, Tools" },
  { id: "machinery", title: "Machinery", subtitle: "Tractors, Harvesters, Ploughs, Threshers" },
  { id: "labor", title: "Labor", subtitle: "Farm Hands, Laborers, Seasonal Workers" },
  { id: "drivers", title: "Drivers", subtitle: "Professional Truck Drivers, Delivery Drivers" },
  { id: "land", title: "Land", subtitle: "Agricultural Land, Farmland For Lease/Rent" },
  { id: "warehouse", title: "Warehouse", subtitle: "Cold Storage, Dry Storage, Climate-Controlled Storage" }
];

export const SERVICE_ASSETS: AssetOption[] = [
  { id: "soil_testing", title: "Soil Testing", subtitle: "NPK, pH, micronutrients & lab reports" },
  { id: "farm_consultancy", title: "Farm Consultancy", subtitle: "Crop advice, planning & field visits" },
  { id: "mechanic_services", title: "Mechanic Services", subtitle: "On-farm equipment diagnosis & repair" },
  { id: "irrigation_services", title: "Irrigation Services", subtitle: "Drip, sprinkler setup & maintenance" },
  { id: "drone_spraying", title: "Drone Spraying", subtitle: "Precision pesticide & nutrient spraying" },
  { id: "crop_inspection", title: "Crop Inspection", subtitle: "Health checks, pest & disease scouting" },
  { id: "equipment_repair", title: "Equipment Repair", subtitle: "Workshop repair for farm machinery" }
];

export const STORE_ASSETS: AssetOption[] = [
  { id: "inputs", title: "Farm Inputs", subtitle: "Seeds, fertilizers, pesticides" },
  { id: "tools", title: "Tools & Parts", subtitle: "Spare parts and hand tools" },
  { id: "produce", title: "Produce", subtitle: "Sell harvested crops" }
];

export const EDUCATOR_ASSETS: AssetOption[] = [
  { id: "course", title: "Course", subtitle: "Structured learning modules" },
  { id: "workshop", title: "Workshop", subtitle: "Hands-on training sessions" },
  { id: "webinar", title: "Webinar", subtitle: "Live online education" }
];

export function assetsForChannel(channel: ListingChannel): AssetOption[] {
  switch (channel) {
    case "Services":
      return SERVICE_ASSETS;
    case "Store":
      return STORE_ASSETS;
    case "Educators":
      return EDUCATOR_ASSETS;
    default:
      return RENTAL_ASSETS;
  }
}

export const EQUIPMENT_TYPES = ["Sprayer", "Power Sprayer", "Power Generator", "Water Pump", "Weed Tools", "Brush Cutter", "Chain Saw", "Other"];
export const POWER_OPTIONS = ["< 20 HP", "20-40 HP", "40-60 HP", "60-90 HP", "90+ HP", "N/A"];
export const FUEL_TYPES = ["Petrol", "Manual", "Electric", "Diesel"];
export const USAGE_GUIDANCE = ["Yes — Instructional Material Included", "Yes — Available On Request", "No"];
export const ENGINE_TYPES = ["Petrol", "Manual", "Electric", "Diesel"];
export const FUEL_CONSUMPTION = ["1-2 Litre Per Hour", "3 Litre Per Hour", "4-7 Litre Per Hour", "8-12 Litre Per Hour"];
export const OPERATOR_SUPPORT = ["Operator Included", "Training", "Machine Only", "With Driver"];
export const DELIVERY_AVAILABLE = ["Self: Free Service Within Area", "Paid: Paid Delivery Services", "Pick Up Only"];

export const LABOR_CATEGORIES = ["Agriculture", "Construction", "Harvesting", "Livestock", "Other"];
export const LABOR_TYPES = ["Skilled", "Unskilled", "Semi-skilled", "Strong Labour", "Other"];
export const LABOR_TEAM_SIZE = ["1-3 People", "4-6 People", "7-9 People", "9-12 People", "12-20 People"];
export const LABOR_GENDER = ["Male", "Female", "Both (Mixed)"];
export const LABOR_SHIFT = ["Day Shift", "Night Shift", "Both"];
export const LABOR_HOURS = ["0-2 Hours", "2-4 Hours", "4-6 Hours", "6-8 Hours", "8+ Hours"];
export const LABOR_LANGUAGE = ["English", "Telugu", "Hindi"];
export const LABOR_PERIOD = ["Hour", "Day", "Week"];
export const LABOR_MIN_DURATION = ["1 Day", "2 Days", "3 Days", "1 Week", "2 Weeks"];

export const DRIVER_SKILL_SETS = ["Wheel Drive", "Crawler / Chain", "Harvester", "Drill", "Baler", "Other Equipment"];
export const DRIVER_EXPERTISE = ["Tractor Driving", "Harvester Operation", "Heavy Machinery", "Transport / Delivery", "Multi-Equipment"];
export const DRIVER_LICENSE_TYPES = ["LMV", "HMV", "HMV With Trailer", "Trans", "Tractor"];
export const DRIVER_EXPERIENCE_YEARS = ["0-2 Years", "2-4 Years", "4-6 Years", "6-8 Years", "8-10 Years", "10-15 Years"];
export const DRIVER_AVAILABILITY = ["Full Time", "Part Time", "On Demand"];
export const DRIVER_LANGUAGES = ["English", "Telugu", "Hindi", "Kannada"];

export const LAND_CATEGORIES = ["Agricultural", "Commercial", "Residential Farm", "Industrial", "Other"];
export const LAND_TYPES = ["Cultivated With Irrigation", "Bare Land", "Building", "Greenhouse", "Orchard", "Other"];
export const LAND_DISTRICTS = ["Guntur", "Krishna", "West Godavari", "East Godavari", "Prakasam", "Other"];
export const LAND_TOWNS = ["Amaravati", "Vijayawada", "Guntur", "Eluru", "Ongole", "Other"];
export const LAND_UNITS = ["Acre", "Hectare", "Sq. Ft", "Sq. Yard", "Cent"];
export const LAND_RENTAL_TYPES = ["Short Term Lease", "Long Term Lease", "Seasonal", "Share Cropping"];
export const LAND_WATER_ACCESS = ["Yes — Borewell", "Yes — Canal", "Yes — River", "No"];
export const LAND_AVAILABLE_FROM = ["Now", "Within 1 Week", "Within 1 Month", "Select Date"];

export const WAREHOUSE_STORAGE_TYPES = [
  "Warehouse Space",
  "Silobins",
  "Cold Storage",
  "Storage Barn (Outside Flat)",
  "Small Silo / Container",
  "Drying Shed",
  "Greenhouse",
  "Open Space / Shipping Yard"
];
export const WAREHOUSE_CAPACITY_UNITS = ["Square Feet (Sq Ft)", "Square Meters", "Bags", "Tons", "Cubic Meters"];
export const WAREHOUSE_COVERAGE = ["Open (Uncovered)", "Partly Covered", "Fully Covered", "Limited / Partitioned Area", "Others"];
export const WAREHOUSE_SECURITY = ["Fenced & Gated Access", "24/7 On-site Guard", "CCTV Cameras", "Alarm System", "No Special Security"];
export const WAREHOUSE_LOADING = ["Truck / Articulated Truck", "Tractor Access", "Loading Ramp", "Forklift / Hand-Lift Access", "Dedicated Loading Bay"];
export const WAREHOUSE_POWER_WATER = ["National Grid Power", "3-Phase Power", "Backup Generator", "Water Tap On-site", "No Power / Water"];

export const SOIL_TEST_PACKAGES = ["Basic NPK", "NPK + pH", "Full Micronutrient", "Custom Package"];
export const SOIL_TEST_LOCATIONS = ["On-farm collection", "Drop-off at lab", "Either"];
export const SOIL_SAMPLE_COLLECTION = ["Included", "Farmer collects", "Extra charge"];
export const SOIL_SAMPLES_PER_VISIT = ["1 sample", "2-3 samples", "4-6 samples", "7+ samples"];
export const SOIL_CROPS = ["Paddy", "Cotton", "Chilli", "Maize", "Vegetables", "Multiple crops"];
export const SOIL_REPORT_FORMATS = ["PDF report", "Printed report", "Both"];
export const SOIL_TURNAROUND = ["Same day", "1-2 days", "3-5 days", "1 week"];
export const SERVICE_SUPPORT_AREAS = ["5 km", "10 km", "15 km", "20 km", "25 km", "50 km"];

export const CONSULTANCY_FARMERS_GET = ["Field visit", "Phone advice", "Crop plan", "Season package"];
export const CONSULTANCY_ADVISORY_FOCUS = ["Crop planning", "Pest management", "Soil health", "Irrigation", "General"];
export const CONSULTANCY_DELIVERY = ["On-farm", "Phone / Video", "Both"];
export const CONSULTANCY_EXPERIENCE = ["0-2 Years", "2-5 Years", "5-10 Years", "10+ Years"];
export const CONSULTANCY_BACKGROUND = ["Agriculture graduate", "Experienced farmer", "Certified advisor", "Other"];
export const CONSULTANCY_SEASONS = ["Kharif", "Rabi", "Summer", "All seasons"];
export const CONSULTANCY_LANGUAGES = ["Telugu", "Hindi", "English", "Kannada"];

export const DRONE_BRANDS = ["DJI", "XAG", "IoTech", "Marut", "Other"];
export const DRONE_SERVICE_TYPES = ["Pesticide spray", "Nutrient spray", "Mapping", "Surveillance"];
export const DRONE_MIN_AREA = ["0.5 acre", "1 acre", "2 acres", "5 acres"];
export const DRONE_MAX_AREA = ["10 acres/day", "20 acres/day", "40 acres/day", "60+ acres/day"];
export const DRONE_EXPERIENCE = ["Beginner", "Intermediate", "Expert"];
export const DRONE_LICENSE = ["DGCA certified", "Pending", "Not required"];
export const DRONE_INSURANCE = ["Insured", "Not insured"];
export const DRONE_CROPS = ["Paddy", "Cotton", "Chilli", "Maize", "Multiple"];
export const DRONE_FLUID = ["Pesticide", "Nutrient", "Both"];
export const DRONE_EQUIPMENT = ["Drone only", "Drone + chemicals", "Full package"];
export const DRONE_COVERAGE = ["Village", "Mandal", "District"];
export const DRONE_CAPACITY = ["5 L", "10 L", "16 L", "20 L+", "Other"];
export const DRONE_PHASE = ["Vegetative", "Flowering", "Fruiting", "Any stage"];
export const DRONE_POLICY = ["Weather dependent", "Rain cancel free", "Reschedule only"];

export const RATE_UNITS_RENTAL = ["Hour", "Day", "Shift"];
export const RATE_UNITS_SERVICE = ["Per Visit", "Hour", "Day", "Acre"];
export const RATE_UNITS_WAREHOUSE = ["Hour", "Day", "Week", "Month"];
export const RATE_UNITS_LAND = ["Acre / Season", "Acre / Month", "Acre / Year", "Whole plot"];
export const RATE_UNITS_LABOR = ["Hour", "Day", "Week"];
