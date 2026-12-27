import type {
  AnchorTenant,
  CoolingArchitecture,
  EpistemicStatus,
  GridFuelMixItem,
  FacilityIndexItem,
  LifecycleStatus,
  PulseStream,
  WatershedStress,
} from "@shared/types";

const intFormatter = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 0,
});

const dec1Formatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

const dec2Formatter = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatNumber(
  value: number | null | undefined,
  decimals = 0,
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  if (decimals === 2) return dec2Formatter.format(value);
  if (decimals === 1) return dec1Formatter.format(value);
  return intFormatter.format(value);
}

export const RATING_LABEL = { it: "IT capacity", site: "Site capacity", utility: "Utility capacity" };

export function formatMw(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "Undisclosed";
  }
  return `${value.toLocaleString("en-US")} MW`;
}

export function formatDischargeCfs(cfs: number | null): string {
  if (cfs === null || !Number.isFinite(cfs)) return "Unavailable";
  return `${formatNumber(cfs, Math.abs(cfs) < 20 ? 1 : 0)} ft³/s${cfs < 0 ? " (reverse flow)" : ""}`;
}

export function formatTempPair(
  tempF: number | null,
  tempC: number | null,
): string {
  if (tempF === null || tempC === null) return "Unavailable";
  return `${dec1Formatter.format(tempF)}°F (${dec1Formatter.format(tempC)}°C)`;
}

/** Calendar date for filings, which are published as a day, not an instant. */
export function formatDate(iso: string | null): string {
  if (!iso) return "Undated";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function formatTimestamp(iso: string | null): string {
  if (!iso) return "Unavailable";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString("en-US", {
    year: dt.getFullYear() === new Date().getFullYear() ? undefined : "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export const LIFECYCLE_LABELS: Record<LifecycleStatus, string> = {
  operational: "Operational",
  unknown: "Unknown",
  expanding: "Expanding",
  under_construction: "Under construction",
  permitted: "Permitted",
  proposed: "Proposed",
  contested: "Contested",
  moratorium: "Moratorium",
};

export const EPISTEMIC_LABELS: Record<EpistemicStatus, string> = {
  measured: "Measured",
  permitted: "Permitted",
  filed: "Filed",
  disclosed: "Disclosed",
  estimated: "Estimated",
  reported: "Reported",
  undisclosed: "Undisclosed",
};

export const COOLING_LABELS: Record<CoolingArchitecture, string> = {
  closed_loop_liquid: "Closed-loop liquid",
  air_chiller_zero_evap: "Air chillers",
  adiabatic_hybrid: "Adiabatic hybrid",
  evaporative_tower: "Evaporative tower",
  hybrid_liquid_evap: "Liquid and evaporative",
  undisclosed: "Undisclosed",
};

export const WATERSHED_STRESS_LABELS: Record<WatershedStress, string> = {
  low: "Low",
  low_medium: "Low–Medium",
  medium_high: "Medium–High",
  high: "High",
  extremely_high: "Extremely high",
};

export const INTERCONNECTION_LABELS: Record<FacilityIndexItem["interconnectionStatus"], string> = {
  unknown: "Unknown",
  energized: "Energized",
  phased_energization: "Connecting in phases",
  interconnection_queue: "Awaiting connection",
  ferc_or_puc_contested: "Disputed connection",
  transmission_upgrade_pending: "Awaiting transmission upgrades",
};

export const TENANT_ROLE_LABELS: Record<AnchorTenant["role"], string> = {
  hyperscale_owner: "Hyperscale owner",
  anchor_tenant: "Anchor tenant",
  ai_compute_tenant: "AI compute tenant",
  colocation_platform: "Colocation platform",
  reported_tenant: "Reported tenant",
};

export const PULSE_STREAM_LABELS: Record<PulseStream, string> = {
  federal_register: "Federal Register",
  sec_edgar: "SEC EDGAR",
  peeringdb: "PeeringDB",
};

export function computeCleanSharePct(fuelMix: GridFuelMixItem[]): number | null {
  if (!Array.isArray(fuelMix) || fuelMix.length === 0) return null;
  let clean = 0;
  for (const item of fuelMix) {
    if (
      item.fuel === "nuclear" ||
      item.fuel === "wind" ||
      item.fuel === "solar" ||
      item.fuel === "hydro"
    ) {
      clean += item.sharePct;
    }
  }
  return Math.max(0, Math.min(100, Math.round(clean)));
}
