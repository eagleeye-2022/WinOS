// Office vs Remote, decided automatically at check-in from the GPS fix (no manual toggle).
// Pure rules (unit-tested in office-location.test.ts); the office is hardcoded in OFFICE_CONFIG.
//
// 1. Radius: the fix is within DEFAULT_OFFICE_RADIUS_M of DEFAULT_OFFICE_PIN, allowing for the
//    fix's own accuracy up to MAX_ACCURACY_ALLOWANCE_M.
// 2. Keywords: otherwise, the reverse-geocoded address (TomTom) names the office's area.
//    This covers GPS that lands a little off, or no office pin set yet.
// Anything else is Remote.

export type WorkMode = "OFFICE" | "REMOTE";

export interface OfficeConfig {
  latitude?: number;
  longitude?: number;
  /** Metres around the office pin that count as the office. */
  radiusM: number;
  /** Matched against the normalised address (lower-case, letters/digits only, single spaces). */
  keywords: string[];
}

export const DEFAULT_OFFICE_RADIUS_M = 500;

/** Chawla Chambers, Brijeshwari Extension, Indore (a ±40 m check-in fix from inside the office). */
export const DEFAULT_OFFICE_PIN = { latitude: 22.7051, longitude: 75.9066 } as const;

/**
 * A rough fix (±1 km Wi-Fi/IP guess) shouldn't count as the office just because its error circle
 * touches it, so at most this much of the reported accuracy is added to the radius.
 */
export const MAX_ACCURACY_ALLOWANCE_M = 100;

/**
 * Chawla Chambers, Brajeshwari Extension, Pipliyahana Square, Indore. Spellings vary between map
 * providers, so the area names are matched loosely. "Indore" / "Madhya Pradesh" are deliberately
 * not keywords: anyone working from home in Indore would then show as Office.
 */
export const DEFAULT_OFFICE_KEYWORDS = [
  "chawla chamber",
  // TomTom's spelling: "Brijeshwari Extension Colony".
  "brajeshwari",
  "brajeshwary",
  "brijeshwari",
  "pipliyahana",
  "piplyahana",
  "piplihana",
  "pipliahana",
  "piplya hana",
];

/** Lower-case, accents and punctuation removed, single spaces: "Brajeshwari Ext., Indore" → "brajeshwari ext indore". */
export function normaliseAddress(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Great-circle distance in metres. */
export function distanceMetres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6_371_000;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(bLat - aLat);
  const dLng = rad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function hasOfficePin(config: OfficeConfig): config is OfficeConfig & { latitude: number; longitude: number } {
  return Number.isFinite(config.latitude) && Number.isFinite(config.longitude);
}

/** True when the fix is close enough to the office pin. False when no pin is set. */
export function withinOfficeRadius(
  loc: { latitude: number; longitude: number; accuracy?: number },
  config: OfficeConfig
): boolean {
  if (!hasOfficePin(config)) return false;
  const d = distanceMetres(loc.latitude, loc.longitude, config.latitude, config.longitude);
  const accuracy = Number.isFinite(loc.accuracy) ? Math.max(0, loc.accuracy!) : 0;
  return d <= config.radiusM + Math.min(accuracy, MAX_ACCURACY_ALLOWANCE_M);
}

/** True when the address names the office's area (any keyword, matched on normalised text). */
export function addressMatchesOffice(address: string | null | undefined, keywords: string[]): boolean {
  if (!address) return false;
  const text = normaliseAddress(address);
  // Also compare with spaces removed, so "Piplya Hana" matches "piplyahana" and vice versa.
  const compact = text.replace(/ /g, "");
  return keywords.some((k) => {
    const key = normaliseAddress(k);
    return key.length > 0 && (text.includes(key) || compact.includes(key.replace(/ /g, "")));
  });
}

export type WorkModeReason = "radius" | "address" | "none";

/** Office when inside the radius, else when the address names the office's area; otherwise Remote. */
export function detectWorkMode(
  loc: { latitude: number; longitude: number; accuracy?: number },
  addressText: string | null | undefined,
  config: OfficeConfig
): { workMode: WorkMode; reason: WorkModeReason } {
  if (withinOfficeRadius(loc, config)) return { workMode: "OFFICE", reason: "radius" };
  if (addressMatchesOffice(addressText, config.keywords)) return { workMode: "OFFICE", reason: "address" };
  return { workMode: "REMOTE", reason: "none" };
}

/** The office used at check-in (hardcoded: Indore office pin, 500 m, the keywords above). */
export const OFFICE_CONFIG: OfficeConfig = {
  latitude: DEFAULT_OFFICE_PIN.latitude,
  longitude: DEFAULT_OFFICE_PIN.longitude,
  radiusM: DEFAULT_OFFICE_RADIUS_M,
  keywords: DEFAULT_OFFICE_KEYWORDS,
};
