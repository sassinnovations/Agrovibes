import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../../auth/AuthContext";
import { LocationMapPicker } from "../../components/profile/LocationMapPicker";
import { fetchProviderKycStatus, submitProviderListing } from "../../api/providerKyc";
import { fetchListingProofRequirements } from "../../api/listingProofs";
import { emptyProofDraft, ListingProofFields, proofGap, type ListingProofDraft, type ListingProofRequirements } from "./ListingProofFields";
import { uploadImageFile } from "../../api/uploads";
import { saveListingImage } from "./listingImages";
import {
  assetsForChannel,
  CHANNELS,
  CONSULTANCY_ADVISORY_FOCUS,
  CONSULTANCY_BACKGROUND,
  CONSULTANCY_DELIVERY,
  CONSULTANCY_EXPERIENCE,
  CONSULTANCY_FARMERS_GET,
  CONSULTANCY_LANGUAGES,
  CONSULTANCY_SEASONS,
  DELIVERY_AVAILABLE,
  DRIVER_AVAILABILITY,
  DRIVER_EXPERIENCE_YEARS,
  DRIVER_EXPERTISE,
  DRIVER_LANGUAGES,
  DRIVER_LICENSE_TYPES,
  DRIVER_SKILL_SETS,
  DRONE_BRANDS,
  DRONE_CAPACITY,
  DRONE_COVERAGE,
  DRONE_CROPS,
  DRONE_EQUIPMENT,
  DRONE_EXPERIENCE,
  DRONE_FLUID,
  DRONE_INSURANCE,
  DRONE_LICENSE,
  DRONE_MAX_AREA,
  DRONE_MIN_AREA,
  DRONE_PHASE,
  DRONE_POLICY,
  DRONE_SERVICE_TYPES,
  ENGINE_TYPES,
  EQUIPMENT_TYPES,
  FUEL_CONSUMPTION,
  FUEL_TYPES,
  LABOR_CATEGORIES,
  LABOR_GENDER,
  LABOR_HOURS,
  LABOR_LANGUAGE,
  LABOR_MIN_DURATION,
  LABOR_PERIOD,
  LABOR_SHIFT,
  LABOR_TEAM_SIZE,
  LABOR_TYPES,
  LAND_AVAILABLE_FROM,
  LAND_CATEGORIES,
  LAND_DISTRICTS,
  LAND_RENTAL_TYPES,
  LAND_TOWNS,
  LAND_TYPES,
  LAND_UNITS,
  LAND_WATER_ACCESS,
  OPERATOR_SUPPORT,
  POWER_OPTIONS,
  RATE_UNITS_LABOR,
  RATE_UNITS_LAND,
  RATE_UNITS_RENTAL,
  RATE_UNITS_SERVICE,
  RATE_UNITS_WAREHOUSE,
  SERVICE_SUPPORT_AREAS,
  SOIL_CROPS,
  SOIL_REPORT_FORMATS,
  SOIL_SAMPLE_COLLECTION,
  SOIL_SAMPLES_PER_VISIT,
  SOIL_TEST_LOCATIONS,
  SOIL_TEST_PACKAGES,
  SOIL_TURNAROUND,
  USAGE_GUIDANCE,
  WAREHOUSE_CAPACITY_UNITS,
  WAREHOUSE_COVERAGE,
  WAREHOUSE_LOADING,
  WAREHOUSE_POWER_WATER,
  WAREHOUSE_SECURITY,
  WAREHOUSE_STORAGE_TYPES,
  type ListingChannel
} from "./listingFormCatalog";

type Step = 1 | 2 | 3 | 4;

function Field({
  label,
  required,
  children
}: {
  label: string;
  required?: boolean;
  children: ReactNode;
}) {
  return (
    <label>
      {label}
      {required ? " *" : ""}
      {children}
    </label>
  );
}

function SelectField({
  label,
  required,
  value,
  options,
  placeholder,
  onChange
}: {
  label: string;
  required?: boolean;
  value: string;
  options: string[];
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} required={required}>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{placeholder}</option>
        {options.map((item) => (
          <option key={item} value={item}>
            {item}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function ProviderNewListingPage() {
  const { token, user } = useAuth();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>(1);
  const [proofDraft, setProofDraft] = useState<ListingProofDraft>(emptyProofDraft());
  const [proofRequirements, setProofRequirements] = useState<ListingProofRequirements | null>(null);
  const [channel, setChannel] = useState<ListingChannel>("Rental");
  const [selectedAsset, setSelectedAsset] = useState("");
  const [equipmentName, setEquipmentName] = useState("");
  const [description, setDescription] = useState("");
  const [farmersGet, setFarmersGet] = useState("");
  const [equipmentType, setEquipmentType] = useState("");
  const [powerHp, setPowerHp] = useState("");
  const [fuel, setFuel] = useState("");
  const [usageGuidance, setUsageGuidance] = useState("");
  const [engineType, setEngineType] = useState("");
  const [fuelConsumption, setFuelConsumption] = useState("");
  const [operatorSupport, setOperatorSupport] = useState("");
  const [deliveryAvailable, setDeliveryAvailable] = useState("");
  const [laborCategory, setLaborCategory] = useState("");
  const [laborType, setLaborType] = useState("");
  const [laborTeamSize, setLaborTeamSize] = useState("");
  const [laborGender, setLaborGender] = useState("");
  const [laborShift, setLaborShift] = useState("");
  const [laborHours, setLaborHours] = useState("");
  const [laborLanguage, setLaborLanguage] = useState("");
  const [laborPeriod, setLaborPeriod] = useState("Day");
  const [laborMinDuration, setLaborMinDuration] = useState("");
  const [driverSkillSet, setDriverSkillSet] = useState("");
  const [driverExpertise, setDriverExpertise] = useState("");
  const [driverLicense, setDriverLicense] = useState("");
  const [driverExperience, setDriverExperience] = useState("");
  const [driverAvailability, setDriverAvailability] = useState("");
  const [driverLanguage, setDriverLanguage] = useState("");
  const [landCategory, setLandCategory] = useState("");
  const [landType, setLandType] = useState("");
  const [landDistrict, setLandDistrict] = useState("");
  const [landTown, setLandTown] = useState("");
  const [landUnit, setLandUnit] = useState("");
  const [landRentalType, setLandRentalType] = useState("");
  const [landWaterAccess, setLandWaterAccess] = useState("");
  const [landAvailableFrom, setLandAvailableFrom] = useState("");
  const [warehouseStorageType, setWarehouseStorageType] = useState("");
  const [warehouseCapacity, setWarehouseCapacity] = useState("");
  const [warehouseCoverage, setWarehouseCoverage] = useState("");
  const [warehouseSecurity, setWarehouseSecurity] = useState("");
  const [warehouseLoading, setWarehouseLoading] = useState("");
  const [warehousePowerWater, setWarehousePowerWater] = useState("");
  const [warehouseHours, setWarehouseHours] = useState("");
  const [soilTestPackage, setSoilTestPackage] = useState("");
  const [soilTestingLocation, setSoilTestingLocation] = useState("");
  const [soilSampleCollection, setSoilSampleCollection] = useState("");
  const [soilSamplesPerVisit, setSoilSamplesPerVisit] = useState("");
  const [soilCrops, setSoilCrops] = useState("");
  const [soilReportFormat, setSoilReportFormat] = useState("");
  const [soilTurnaround, setSoilTurnaround] = useState("");
  const [serviceSupportArea, setServiceSupportArea] = useState("");
  const [consultancyAdvisoryFocus, setConsultancyAdvisoryFocus] = useState("");
  const [consultancyDelivery, setConsultancyDelivery] = useState("");
  const [consultancyExperience, setConsultancyExperience] = useState("");
  const [consultancyBackground, setConsultancyBackground] = useState("");
  const [consultancySeasons, setConsultancySeasons] = useState("");
  const [consultancyLanguages, setConsultancyLanguages] = useState("");
  const [droneBrand, setDroneBrand] = useState("");
  const [droneServiceType, setDroneServiceType] = useState("");
  const [droneMinArea, setDroneMinArea] = useState("");
  const [droneMaxArea, setDroneMaxArea] = useState("");
  const [droneExperience, setDroneExperience] = useState("");
  const [droneLicense, setDroneLicense] = useState("");
  const [droneInsurance, setDroneInsurance] = useState("");
  const [droneCrops, setDroneCrops] = useState("");
  const [droneFluid, setDroneFluid] = useState("");
  const [droneEquipment, setDroneEquipment] = useState("");
  const [droneCoverage, setDroneCoverage] = useState("");
  const [droneCapacity, setDroneCapacity] = useState("");
  const [dronePhase, setDronePhase] = useState("");
  const [dronePolicy, setDronePolicy] = useState("");
  const [dailyRate, setDailyRate] = useState("");
  const [priceHr, setPriceHr] = useState("");
  const [rateUnit, setRateUnit] = useState("Day");
  const [radiusKm, setRadiusKm] = useState("10");
  const [locationLabel, setLocationLabel] = useState(user?.locationLabel?.trim() || "");
  const [locationLat, setLocationLat] = useState<number | null>(user?.locationLat ?? null);
  const [locationLng, setLocationLng] = useState<number | null>(user?.locationLng ?? null);
  const [mapOpen, setMapOpen] = useState(false);
  const [photo, setPhoto] = useState("");
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const assets = useMemo(() => assetsForChannel(channel), [channel]);
  const selectedAssetMeta = assets.find((item) => item.id === selectedAsset) || assets[0];
  const isService = channel === "Services";
  const isMachinery = selectedAsset === "machinery";
  const isLabor = selectedAsset === "labor";
  const isDriver = selectedAsset === "drivers";
  const isLand = selectedAsset === "land";
  const isWarehouse = selectedAsset === "warehouse";
  const isSoilTesting = selectedAsset === "soil_testing";
  const isFarmConsultancy = selectedAsset === "farm_consultancy";
  const isDrone = selectedAsset === "drone_spraying";
  const isFarmEquipment = selectedAsset === "farm_equipment" || (!isService && !isMachinery && !isLabor && !isDriver && !isLand && !isWarehouse);

  const rateUnits = isWarehouse
    ? RATE_UNITS_WAREHOUSE
    : isLand
      ? RATE_UNITS_LAND
      : isLabor
        ? RATE_UNITS_LABOR
        : isService
          ? RATE_UNITS_SERVICE
          : RATE_UNITS_RENTAL;

  const resetListingDraft = () => {
    setEquipmentName("");
    setDescription("");
    setPhoto("");
    setPhotoFile(null);
    setProofDraft(emptyProofDraft());
    setProofRequirements(null);
    setDailyRate("");
    setPriceHr("");
  };

  const onChannel = (next: ListingChannel) => {
    setChannel(next);
    setSelectedAsset("");
    resetListingDraft();
    setStep(1);
    setError("");
    setRateUnit(next === "Services" ? "Per Visit" : "Day");
  };

  const onPhoto = (file: File | undefined) => {
    if (!file) return;
    setPhotoFile(file);
    const reader = new FileReader();
    reader.onload = () => setPhoto(typeof reader.result === "string" ? reader.result : "");
    reader.readAsDataURL(file);
  };

  const detailsReady = () => {
    if (!selectedAsset) return "Choose what you are listing.";
    if (equipmentName.trim().length < 2) return "Enter the listing name.";
    if (isMachinery && !engineType) return "Select the engine type.";
    if (isFarmEquipment && !isMachinery && !equipmentType) return "Select the equipment type.";
    if (isLabor && (!laborCategory || !laborType || !laborTeamSize)) return "Complete the labour details.";
    if (isDriver && (!driverSkillSet || !driverLicense || !driverExperience)) return "Complete the driver details.";
    if (isLand && (!landCategory || !landType || !landDistrict || !landUnit)) return "Complete the land details.";
    if (isWarehouse && (!warehouseStorageType || !warehouseCapacity || !warehouseCoverage)) return "Complete the warehouse details.";
    if (isSoilTesting && (!soilTestPackage || !soilTestingLocation || !soilTurnaround)) return "Complete the soil testing details.";
    if (isFarmConsultancy && (!farmersGet || !consultancyAdvisoryFocus || !consultancyDelivery)) return "Complete the consultancy details.";
    if (isDrone && (!droneBrand || !droneServiceType || !droneMinArea)) return "Complete the drone service details.";
    if (isService && !isSoilTesting && !isFarmConsultancy && !isDrone && farmersGet.trim().length < 2) {
      return "Describe what farmers get.";
    }
    return "";
  };

  const pricingReady = () => {
    const rate = (dailyRate.trim() || (isMachinery ? priceHr.trim() : "")).replace(/,/g, "");
    if (!rate || Number(rate) <= 0) return "Enter a rate.";
    if (!rateUnit) return "Select a rate unit.";
    if (isWarehouse && (!warehouseHours || Number(warehouseHours) <= 0)) return "Enter warehouse hours.";
    if (isLabor && !laborMinDuration) return "Select the minimum duration.";
    if (isLand && !landAvailableFrom) return "Select when the land is available.";
    if (locationLat == null || locationLng == null) return "Add the listing location.";
    return "";
  };

  useEffect(() => {
    if (!token || !selectedAssetMeta?.title) return;
    fetchListingProofRequirements(token, selectedAssetMeta.title, channel, equipmentName)
      .then((data) => setProofRequirements(data.requirements))
      .catch(() => setProofRequirements(null));
  }, [channel, equipmentName, selectedAssetMeta?.title, token]);

  const goNext = () => {
    setError("");
    if (step === 1) {
      if (!selectedAsset) {
        setError("Choose what you are listing.");
        return;
      }
      setStep(2);
      return;
    }
    if (step === 2) {
      const gap = detailsReady();
      if (gap) {
        setError(gap);
        return;
      }
      setStep(3);
      return;
    }
    if (step === 3) {
      const gap = pricingReady();
      if (gap) {
        setError(gap);
        return;
      }
      setStep(4);
    }
  };

  const detailLines = () => {
    const rows: string[] = [];
    if (isMachinery) {
      if (engineType) rows.push(`Engine: ${engineType}`);
      if (fuelConsumption) rows.push(`Fuel: ${fuelConsumption}`);
      if (operatorSupport) rows.push(`Operator: ${operatorSupport}`);
      if (deliveryAvailable) rows.push(`Delivery: ${deliveryAvailable}`);
    } else if (isLabor) {
      if (laborCategory) rows.push(`Category: ${laborCategory}`);
      if (laborType) rows.push(`Type: ${laborType}`);
      if (laborTeamSize) rows.push(`Team: ${laborTeamSize}`);
      if (laborShift) rows.push(`Shift: ${laborShift}`);
      if (laborHours) rows.push(`Hours: ${laborHours}`);
    } else if (isDriver) {
      if (driverSkillSet) rows.push(`Skill: ${driverSkillSet}`);
      if (driverExpertise) rows.push(`Expertise: ${driverExpertise}`);
      if (driverLicense) rows.push(`License: ${driverLicense}`);
      if (driverExperience) rows.push(`Experience: ${driverExperience}`);
    } else if (isLand) {
      if (landCategory) rows.push(`Category: ${landCategory}`);
      if (landType) rows.push(`Type: ${landType}`);
      if (landDistrict) rows.push(`District: ${landDistrict}`);
      if (landTown) rows.push(`Town: ${landTown}`);
      if (landUnit) rows.push(`Unit: ${landUnit}`);
      if (landRentalType) rows.push(`Rental: ${landRentalType}`);
    } else if (isWarehouse) {
      if (warehouseStorageType) rows.push(`Storage: ${warehouseStorageType}`);
      if (warehouseCapacity) rows.push(`Capacity: ${warehouseCapacity}`);
      if (warehouseCoverage) rows.push(`Coverage: ${warehouseCoverage}`);
      if (warehouseSecurity) rows.push(`Security: ${warehouseSecurity}`);
    } else if (isSoilTesting) {
      if (soilTestPackage) rows.push(`Package: ${soilTestPackage}`);
      if (soilTestingLocation) rows.push(`Location: ${soilTestingLocation}`);
      if (soilTurnaround) rows.push(`Turnaround: ${soilTurnaround}`);
    } else if (isFarmConsultancy) {
      if (consultancyAdvisoryFocus) rows.push(`Focus: ${consultancyAdvisoryFocus}`);
      if (consultancyDelivery) rows.push(`Delivery: ${consultancyDelivery}`);
      if (consultancyExperience) rows.push(`Experience: ${consultancyExperience}`);
    } else if (isDrone) {
      if (droneBrand) rows.push(`Brand: ${droneBrand}`);
      if (droneServiceType) rows.push(`Service: ${droneServiceType}`);
      if (droneMinArea) rows.push(`Min area: ${droneMinArea}`);
      if (droneMaxArea) rows.push(`Max/day: ${droneMaxArea}`);
    } else if (isFarmEquipment) {
      if (equipmentType) rows.push(`Type: ${equipmentType}`);
      if (powerHp) rows.push(`Power: ${powerHp}`);
      if (fuel) rows.push(`Fuel: ${fuel}`);
      if (usageGuidance) rows.push(`Guidance: ${usageGuidance}`);
    }
    if (farmersGet.trim()) rows.push(`Farmers get: ${farmersGet.trim()}`);
    if (description.trim()) rows.push(description.trim());
    return rows;
  };

  const publish = async () => {
    if (!token) return;
    const gap = pricingReady() || detailsReady() || proofGap(proofRequirements, proofDraft);
    if (gap) {
      setError(gap);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const status = await fetchProviderKycStatus(token);
      if (status.status !== "approved") {
        setError("Admin must approve your provider registration before a listing can be submitted.");
        return;
      }
      let imageUrl = "";
      let photoWarning = "";
      if (photoFile) {
        try {
          const uploaded = await uploadImageFile(photoFile);
          imageUrl = uploaded.url;
        } catch (uploadErr) {
          const msg = uploadErr instanceof Error ? uploadErr.message : String(uploadErr || "");
          if (/S3|AWS_|not signed up/i.test(msg)) {
            photoWarning = "Photo could not be uploaded (S3 is not configured on the server). The listing was still submitted without the photo.";
          } else {
            throw uploadErr;
          }
        }
      }
      const publishedRate = (dailyRate.trim() || (isMachinery ? priceHr.trim() : "")).replace(/,/g, "");
      const publishedUnit = !dailyRate.trim() && isMachinery && priceHr.trim() ? "Hour" : rateUnit;
      const created = await submitProviderListing(token, {
        title: equipmentName.trim(),
        category: selectedAssetMeta?.title || (isService ? "Service" : "Rental"),
        channel,
        imageUrl: imageUrl || undefined,
        dailyRate: publishedRate || undefined,
        rateUnit: publishedUnit,
        locationLabel: locationLabel || [landTown, landDistrict].filter(Boolean).join(", ") || user?.locationLabel || "",
        locationLat: locationLat ?? undefined,
        locationLng: locationLng ?? undefined,
        radiusKm: Number(radiusKm) || 10,
        proofs: { fields: proofDraft.fields, files: proofDraft.files }
      });
      if (imageUrl && created.listing?.id) saveListingImage(created.listing.id, imageUrl);
      else if (!photoWarning && photo && created.listing?.id) saveListingImage(created.listing.id, photo);
      if (photoWarning) {
        setError(photoWarning);
        window.setTimeout(() => {
          navigate(channel === "Services" ? "/provider/services" : "/provider/rental");
        }, 1800);
        return;
      }
      navigate(channel === "Services" ? "/provider/services" : "/provider/rental");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The listing was not sent to admin.");
    } finally {
      setBusy(false);
    }
  };

  const detailForm = () => {
    if (isSoilTesting) {
      return (
        <>
          <Field label="Service name" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="E.g. Fast Soil NPK Testing" />
          </Field>
          <Field label="What farmers get" required>
            <input value={farmersGet} onChange={(event) => setFarmersGet(event.target.value)} placeholder="E.g. Lab report + crop advice" />
          </Field>
          <SelectField label="Test package" required value={soilTestPackage} options={SOIL_TEST_PACKAGES} placeholder="Select Test Package" onChange={setSoilTestPackage} />
          <SelectField label="Testing location" required value={soilTestingLocation} options={SOIL_TEST_LOCATIONS} placeholder="Select Testing Location" onChange={setSoilTestingLocation} />
          <SelectField label="Sample collection" required value={soilSampleCollection} options={SOIL_SAMPLE_COLLECTION} placeholder="Select Sample Collection" onChange={setSoilSampleCollection} />
          <SelectField label="Samples per visit" required value={soilSamplesPerVisit} options={SOIL_SAMPLES_PER_VISIT} placeholder="Select Samples Per Visit" onChange={setSoilSamplesPerVisit} />
          <SelectField label="Crops you support" required value={soilCrops} options={SOIL_CROPS} placeholder="Select Crops You Support" onChange={setSoilCrops} />
          <SelectField label="Report format" required value={soilReportFormat} options={SOIL_REPORT_FORMATS} placeholder="Select Report Format" onChange={setSoilReportFormat} />
          <SelectField label="Typical turnaround" required value={soilTurnaround} options={SOIL_TURNAROUND} placeholder="Select Typical Turnaround" onChange={setSoilTurnaround} />
          <SelectField label="Area you support" value={serviceSupportArea} options={SERVICE_SUPPORT_AREAS} placeholder="Select Area You Support" onChange={setServiceSupportArea} />
        </>
      );
    }
    if (isFarmConsultancy) {
      return (
        <>
          <Field label="Service name" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="e.g. Complete Soil Health Test" />
          </Field>
          <SelectField label="What farmers get" required value={farmersGet} options={CONSULTANCY_FARMERS_GET} placeholder="Select Category" onChange={setFarmersGet} />
          <SelectField label="Advisory focus" required value={consultancyAdvisoryFocus} options={CONSULTANCY_ADVISORY_FOCUS} placeholder="Select Advisory Focus" onChange={setConsultancyAdvisoryFocus} />
          <SelectField label="How you deliver" required value={consultancyDelivery} options={CONSULTANCY_DELIVERY} placeholder="Select Delivery method" onChange={setConsultancyDelivery} />
          <SelectField label="Years of experience" required value={consultancyExperience} options={CONSULTANCY_EXPERIENCE} placeholder="Select years of experience" onChange={setConsultancyExperience} />
          <SelectField label="Background / qualification" required value={consultancyBackground} options={CONSULTANCY_BACKGROUND} placeholder="Select Background / Qualification" onChange={setConsultancyBackground} />
          <SelectField label="Crops you support" required value={soilCrops} options={SOIL_CROPS} placeholder="Select Crops You Support" onChange={setSoilCrops} />
          <SelectField label="Best seasons for your advice" required value={consultancySeasons} options={CONSULTANCY_SEASONS} placeholder="Select Best Seasons" onChange={setConsultancySeasons} />
          <SelectField label="Languages you explain in" required value={consultancyLanguages} options={CONSULTANCY_LANGUAGES} placeholder="Select Languages" onChange={setConsultancyLanguages} />
          <Field label="Description">
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Briefly explain the service rendered" rows={3} />
          </Field>
        </>
      );
    }
    if (isDrone) {
      return (
        <>
          <Field label="Service name" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="T-50 Drone Spray For Maize Farm" />
          </Field>
          <SelectField label="Brand/Model" required value={droneBrand} options={DRONE_BRANDS} placeholder="Select Brand/Model" onChange={setDroneBrand} />
          <SelectField label="Drone service type" required value={droneServiceType} options={DRONE_SERVICE_TYPES} placeholder="Select Drone Service Type" onChange={setDroneServiceType} />
          <SelectField label="Minimum area" required value={droneMinArea} options={DRONE_MIN_AREA} placeholder="Select Minimum Area" onChange={setDroneMinArea} />
          <SelectField label="Maximum area per day" required value={droneMaxArea} options={DRONE_MAX_AREA} placeholder="Select Max Area Per Day" onChange={setDroneMaxArea} />
          <SelectField label="Experience level of operator" required value={droneExperience} options={DRONE_EXPERIENCE} placeholder="Select Experience Level" onChange={setDroneExperience} />
          <SelectField label="Operator license" required value={droneLicense} options={DRONE_LICENSE} placeholder="Select Operator License" onChange={setDroneLicense} />
          <SelectField label="Insurance status" required value={droneInsurance} options={DRONE_INSURANCE} placeholder="Select Insurance Status" onChange={setDroneInsurance} />
          <SelectField label="Crop specialization" required value={droneCrops} options={DRONE_CROPS} placeholder="Select Crops to be sprayed" onChange={setDroneCrops} />
          <SelectField label="Fluid type" required value={droneFluid} options={DRONE_FLUID} placeholder="Select Fluid Type" onChange={setDroneFluid} />
          <SelectField label="Equipment" required value={droneEquipment} options={DRONE_EQUIPMENT} placeholder="Select Equipment" onChange={setDroneEquipment} />
          <SelectField label="Coverage" required value={droneCoverage} options={DRONE_COVERAGE} placeholder="Select Coverage" onChange={setDroneCoverage} />
          <SelectField label="Drone capacity" required value={droneCapacity} options={DRONE_CAPACITY} placeholder="Select Drone Tank Capacity" onChange={setDroneCapacity} />
          <SelectField label="Crop phase" required value={dronePhase} options={DRONE_PHASE} placeholder="Select Crop Phase" onChange={setDronePhase} />
          <SelectField label="Service policy" required value={dronePolicy} options={DRONE_POLICY} placeholder="Select Weather Policy" onChange={setDronePolicy} />
          <Field label="Description">
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe your drone spray service" rows={3} />
          </Field>
        </>
      );
    }
    if (isService) {
      return (
        <>
          <Field label="Service name" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="Give your service a clear name" />
          </Field>
          <Field label="What farmers get" required>
            <textarea value={farmersGet} onChange={(event) => setFarmersGet(event.target.value)} placeholder="Describe what is included in this service" rows={3} />
          </Field>
          <SelectField label="Area you support" required value={serviceSupportArea} options={SERVICE_SUPPORT_AREAS} placeholder="Select Area You Support" onChange={setServiceSupportArea} />
          <SelectField label="Crops you support" value={soilCrops} options={SOIL_CROPS} placeholder="Select Crops You Support" onChange={setSoilCrops} />
        </>
      );
    }
    if (isWarehouse) {
      return (
        <>
          <Field label="Warehouse title" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="Give it a catchy name" />
          </Field>
          <SelectField label="Storage type" required value={warehouseStorageType} options={WAREHOUSE_STORAGE_TYPES} placeholder="Select Storage Type" onChange={setWarehouseStorageType} />
          <SelectField label="Capacity / Unit" required value={warehouseCapacity} options={WAREHOUSE_CAPACITY_UNITS} placeholder="Select Capacity/Unit" onChange={setWarehouseCapacity} />
          <SelectField label="Coverage" required value={warehouseCoverage} options={WAREHOUSE_COVERAGE} placeholder="Select Coverage" onChange={setWarehouseCoverage} />
          <SelectField label="Security features" required value={warehouseSecurity} options={WAREHOUSE_SECURITY} placeholder="Select Security Features" onChange={setWarehouseSecurity} />
          <SelectField label="Loading access" required value={warehouseLoading} options={WAREHOUSE_LOADING} placeholder="Select Loading Access" onChange={setWarehouseLoading} />
          <SelectField label="Power & water" required value={warehousePowerWater} options={WAREHOUSE_POWER_WATER} placeholder="Select Power & Water" onChange={setWarehousePowerWater} />
          <Field label="Storage description">
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Write a brief about your warehouse" rows={3} />
          </Field>
        </>
      );
    }
    if (isLand) {
      return (
        <>
          <Field label="List name" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="E.g. 5 Acre Irrigated Farmland" />
          </Field>
          <SelectField label="Category" required value={landCategory} options={LAND_CATEGORIES} placeholder="Select Category" onChange={setLandCategory} />
          <SelectField label="Land type" required value={landType} options={LAND_TYPES} placeholder="Select Land Type" onChange={setLandType} />
          <SelectField label="District" required value={landDistrict} options={LAND_DISTRICTS} placeholder="Select District" onChange={setLandDistrict} />
          <SelectField label="Town / Location" required value={landTown} options={LAND_TOWNS} placeholder="Select Town / Location" onChange={setLandTown} />
          <SelectField label="Unit of measurement" required value={landUnit} options={LAND_UNITS} placeholder="Select Unit" onChange={setLandUnit} />
          <SelectField label="Select rental type" required value={landRentalType} options={LAND_RENTAL_TYPES} placeholder="Select Rental Type" onChange={setLandRentalType} />
          <SelectField label="Access to water?" value={landWaterAccess} options={LAND_WATER_ACCESS} placeholder="Select Water Access" onChange={setLandWaterAccess} />
        </>
      );
    }
    if (isDriver) {
      return (
        <>
          <Field label="Full name" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="Enter driver name as per ID proof" />
          </Field>
          <SelectField label="Skill set" required value={driverSkillSet} options={DRIVER_SKILL_SETS} placeholder="Select The Skill Set" onChange={setDriverSkillSet} />
          <SelectField label="Area of expertise" required value={driverExpertise} options={DRIVER_EXPERTISE} placeholder="Select Area Of Expertise" onChange={setDriverExpertise} />
          <SelectField label="License type you have" required value={driverLicense} options={DRIVER_LICENSE_TYPES} placeholder="Select License Category" onChange={setDriverLicense} />
          <SelectField label="Total working experience" required value={driverExperience} options={DRIVER_EXPERIENCE_YEARS} placeholder="Select Years Of Working Experience" onChange={setDriverExperience} />
          <SelectField label="Available" required value={driverAvailability} options={DRIVER_AVAILABILITY} placeholder="Select Availability" onChange={setDriverAvailability} />
          <SelectField label="Language known" value={driverLanguage} options={DRIVER_LANGUAGES} placeholder="Select Language You Know" onChange={setDriverLanguage} />
          <Field label="Experience">
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe driving experience and specialties" rows={3} />
          </Field>
        </>
      );
    }
    if (isLabor) {
      return (
        <>
          <Field label="Enter item name" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="E.g. Farm Harvest Helpers" />
          </Field>
          <SelectField label="Select category" required value={laborCategory} options={LABOR_CATEGORIES} placeholder="Select Category" onChange={setLaborCategory} />
          <SelectField label="Labour type" required value={laborType} options={LABOR_TYPES} placeholder="Select Labour Type" onChange={setLaborType} />
          <SelectField label="Labour count" required value={laborTeamSize} options={LABOR_TEAM_SIZE} placeholder="Enter Number Of Persons" onChange={setLaborTeamSize} />
          <SelectField label="Labour gender" required value={laborGender} options={LABOR_GENDER} placeholder="Select Gender" onChange={setLaborGender} />
          <SelectField label="Select shift" required value={laborShift} options={LABOR_SHIFT} placeholder="Select Shift" onChange={setLaborShift} />
          <SelectField label="Labour availability" required value={laborHours} options={LABOR_HOURS} placeholder="Select Daily Hours" onChange={setLaborHours} />
          <SelectField label="Language" value={laborLanguage} options={LABOR_LANGUAGE} placeholder="Select Language" onChange={setLaborLanguage} />
          <Field label="Description">
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe work type and experience" rows={3} />
          </Field>
        </>
      );
    }
    if (isMachinery) {
      return (
        <>
          <Field label="Equipment name" required>
            <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="E.g. John Deere 5050 D | 50 HP" />
          </Field>
          <Field label="Price (hr)" required>
            <input value={priceHr} onChange={(event) => setPriceHr(event.target.value)} inputMode="decimal" placeholder="E.g. 800" />
          </Field>
          <SelectField label="Engine type" required value={engineType} options={ENGINE_TYPES} placeholder="Select Engine Type" onChange={setEngineType} />
          <SelectField label="Fuel consumption" required value={fuelConsumption} options={FUEL_CONSUMPTION} placeholder="Select Fuel Consumption" onChange={setFuelConsumption} />
          <SelectField label="Operator support" required value={operatorSupport} options={OPERATOR_SUPPORT} placeholder="Select Operator Support" onChange={setOperatorSupport} />
          <SelectField label="Delivery available" required value={deliveryAvailable} options={DELIVERY_AVAILABLE} placeholder="Select Delivery Available" onChange={setDeliveryAvailable} />
          <Field label="Description">
            <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Add model details and other information" rows={3} />
          </Field>
        </>
      );
    }
    return (
      <>
        <Field label="Equipment name" required>
          <input value={equipmentName} onChange={(event) => setEquipmentName(event.target.value)} placeholder="E.g. Johan Deere 39368 D Tractor" />
        </Field>
        <SelectField label="Equipment type" required value={equipmentType} options={EQUIPMENT_TYPES} placeholder="Select Equipment Type" onChange={setEquipmentType} />
        <SelectField label="Power (HP)" required value={powerHp} options={POWER_OPTIONS} placeholder="Select Power (HP)" onChange={setPowerHp} />
        <SelectField label="Fuel" value={fuel} options={FUEL_TYPES} placeholder="Select Fuel Type" onChange={setFuel} />
        <SelectField label="Usage guidance available?" required value={usageGuidance} options={USAGE_GUIDANCE} placeholder="Select Usage Guidance Available?" onChange={setUsageGuidance} />
        <Field label="Description">
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe condition, fuel tank, usage notes…" rows={3} />
        </Field>
      </>
    );
  };

  return (
    <section className="provider-panel provider-listing">
      <div className="provider-listing__channels">
        {CHANNELS.map((item) => (
          <button
            key={item}
            type="button"
            className={channel === item ? "is-active" : undefined}
            onClick={() => onChannel(item)}
          >
            {item}
          </button>
        ))}
      </div>

      <div className="provider-listing__head">
        <div>
          <p className="provider-listing__eyebrow">
            {step === 1
              ? channel === "Services"
                ? "List Your Services"
                : "List Your Asset"
              : step === 2
                ? channel === "Services"
                  ? "Service Details"
                  : "Asset Details & Condition"
                : step === 3
                  ? "Pricing & Availability"
                  : "Review & Publish"}
          </p>
          <h1>{step === 4 ? "Review & Publish" : "New Listing"}</h1>
          <p>
            Step {step} of 4
            {selectedAssetMeta && step > 1 ? ` | ${selectedAssetMeta.title}` : ""}
          </p>
        </div>
        <div className="provider-listing__steps" aria-label={`Step ${step} of 4`}>
          {[1, 2, 3, 4].map((item) => (
            <span key={item} className={step >= item ? "is-on" : undefined} />
          ))}
        </div>
      </div>

      {step === 1 ? (
        <div className="provider-listing__card">
          <h2>{channel === "Services" ? "What Type Of Service Do You Provide?" : "What Are You Listing?"}</h2>
          <div className="provider-listing__assets">
            {assets.map((asset) => {
              const selected = selectedAsset === asset.id;
              return (
                <button
                  key={asset.id}
                  type="button"
                  className={selected ? "provider-listing__asset is-selected" : "provider-listing__asset"}
                  onClick={() => {
                    if (selectedAsset && selectedAsset !== asset.id) resetListingDraft();
                    setSelectedAsset(asset.id);
                  }}
                >
                  <span>
                    <strong>{asset.title}</strong>
                    <small>{asset.subtitle}</small>
                  </span>
                  <em />
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {step === 2 ? (
        <div className="provider-listing__card">
          <h2>{selectedAssetMeta?.title || "Details"}</h2>
          {detailForm()}
          <Field label="Photo">
            <input type="file" accept="image/*" onChange={(event) => onPhoto(event.target.files?.[0])} />
          </Field>
          {photo ? <img className="provider-card__photo" src={photo} alt="" /> : null}
        </div>
      ) : null}

      {step === 3 ? (
        <div className="provider-listing__card">
          <h2>Pricing & Availability</h2>
          {isMachinery ? (
            <>
              <Field label="Hourly rate (₹)" required>
                <input value={priceHr} onChange={(event) => setPriceHr(event.target.value)} inputMode="decimal" placeholder="800" />
              </Field>
              <Field label="Daily rate (₹, optional)">
                <input value={dailyRate} onChange={(event) => setDailyRate(event.target.value)} inputMode="decimal" placeholder="Leave blank to use hourly rate" />
              </Field>
            </>
          ) : (
            <Field label="Rate (₹)" required>
              <input value={dailyRate} onChange={(event) => setDailyRate(event.target.value)} inputMode="decimal" placeholder="800" />
            </Field>
          )}
          <SelectField label="Rate unit" required value={rateUnit} options={rateUnits} placeholder="Select unit" onChange={setRateUnit} />
          {isWarehouse ? (
            <Field label="Hours available" required>
              <input value={warehouseHours} onChange={(event) => setWarehouseHours(event.target.value)} inputMode="numeric" placeholder="8" />
            </Field>
          ) : null}
          {isLabor ? (
            <>
              <SelectField label="Billing period" required value={laborPeriod} options={LABOR_PERIOD} placeholder="Select Period" onChange={setLaborPeriod} />
              <SelectField label="Minimum duration" required value={laborMinDuration} options={LABOR_MIN_DURATION} placeholder="Select Minimum Duration" onChange={setLaborMinDuration} />
            </>
          ) : null}
          {isLand ? (
            <SelectField label="Available from" required value={landAvailableFrom} options={LAND_AVAILABLE_FROM} placeholder="Select Available From" onChange={setLandAvailableFrom} />
          ) : null}
          <Field label="Listing location" required>
            <button type="button" className="provider-location" onClick={() => setMapOpen(true)}>
              {locationLabel || "Choose on Google Maps"}
            </button>
          </Field>
          <label>
            Show to farmers within
            <select value={radiusKm} onChange={(event) => setRadiusKm(event.target.value)}>
              <option value="5">5 km</option>
              <option value="10">10 km</option>
            </select>
          </label>
        </div>
      ) : null}

      {step === 4 ? (
        <div className="provider-listing__card">
          <h2>Review</h2>
          <p>
            <strong>{equipmentName}</strong>
          </p>
          <p>
            {channel} · {selectedAssetMeta?.title}
          </p>
          <p>
            ₹{(dailyRate.trim() || priceHr.trim() || "0")} / {(!dailyRate.trim() && isMachinery && priceHr.trim() ? "Hour" : rateUnit) || "Day"}
          </p>
          <p>{locationLabel || "Location set"} · {radiusKm} km</p>
          {detailLines().length ? (
            <ul className="provider-listing__review">
              {detailLines().map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {photo ? <img className="provider-card__photo" src={photo} alt="" /> : null}
          {token ? (
            <ListingProofFields
              token={token}
              category={selectedAssetMeta?.title || ""}
              channel={channel}
              title={equipmentName}
              draft={proofDraft}
              onChange={(next) => {
                if (error && error === proofGap(proofRequirements, proofDraft)) setError("");
                setProofDraft(next);
              }}
              listingPhotoName={photoFile?.name}
              listingPhotoSize={photoFile?.size}
              hideGap={Boolean(error) && error === proofGap(proofRequirements, proofDraft)}
            />
          ) : null}
        </div>
      ) : null}

      {error ? <p className="provider-error">{error}</p> : null}

      <div className="provider-listing__actions">
        {step > 1 ? (
          <button type="button" className="provider-btn provider-btn--ghost" onClick={() => setStep((prev) => (prev - 1) as Step)}>
            Back
          </button>
        ) : null}
        {step < 4 ? (
          <button type="button" className="provider-btn" onClick={goNext}>
            Next
          </button>
        ) : (
          <button type="button" className="provider-btn" disabled={busy} onClick={() => void publish()}>
            {busy ? "Submitting…" : "Submit for approval"}
          </button>
        )}
      </div>

      <LocationMapPicker
        open={mapOpen}
        label={locationLabel}
        lat={locationLat}
        lng={locationLng}
        onClose={() => setMapOpen(false)}
        onSelect={(value) => {
          setLocationLabel(value.label);
          setLocationLat(value.lat);
          setLocationLng(value.lng);
          setMapOpen(false);
        }}
      />
    </section>
  );
}
