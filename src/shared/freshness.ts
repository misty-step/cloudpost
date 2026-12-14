export type ObservationStatus = "live" | "stale" | "degraded";

export interface Observation {
  observedAt: string | null;
  status: ObservationStatus;
  error?: string;
}

// Cache age is a retrieval concern. Only the source clock can establish freshness.
// A recent timestamp cannot override an upstream failure or a stale fallback.
export function assessObservation<T extends Observation>(
  reading: T, now = Date.now(),
): Omit<T, "status"> & Observation {
  if (reading.status === "degraded") return reading;
  const time = Date.parse(reading.observedAt ?? "");
  if (!Number.isFinite(time) || time > now) {
    return { ...reading, status: "degraded", error: "Observation time is missing, invalid or in the future" };
  }
  return now - time > 3_600_000 ? { ...reading, status: "stale" } : reading;
}
