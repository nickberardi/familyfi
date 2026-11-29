import { z } from "zod";

/**
 * A house's area: a circle a parent sets, which phones use to tell which of a family's houses they
 * are at. Each house runs its own FamilyFi, so each server holds its own area.
 */
export type HouseArea = {
  latitude: number;
  longitude: number;
  radiusMeters: number;
};

/** The smallest and largest circle a house may have, in metres. Phones see crossings only roughly, so a small circle misses them. */
export const HOUSE_RADIUS_MIN_METERS = 100;
export const HOUSE_RADIUS_MAX_METERS = 5000;

/** The area from its stored columns, or null unless all three are set. */
export function houseArea(row: { houseLatitude: number | null; houseLongitude: number | null; houseRadiusMeters: number | null }): HouseArea | null {
  if (row.houseLatitude === null || row.houseLongitude === null || row.houseRadiusMeters === null) return null;
  return { latitude: row.houseLatitude, longitude: row.houseLongitude, radiusMeters: row.houseRadiusMeters };
}

/** A house's area as a request or an export carries it. */
export const HouseAreaSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusMeters: z.number().int().min(HOUSE_RADIUS_MIN_METERS).max(HOUSE_RADIUS_MAX_METERS),
  })
  .strict();
