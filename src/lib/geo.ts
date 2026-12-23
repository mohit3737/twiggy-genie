export const CITY_CENTERS: Record<string, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export function getCityCenter(city: string): { lat: number; lng: number } {
  const key = Object.keys(CITY_CENTERS).find(
    (k) => k.toLowerCase() === city.trim().toLowerCase()
  );
  return key ? CITY_CENTERS[key] : CITY_CENTERS["Bengaluru"];
}

export function getUserCoords(user: {
  city: string;
  lat?: number | null;
  lng?: number | null;
}): { lat: number; lng: number } {
  if (
    typeof user.lat === "number" &&
    typeof user.lng === "number" &&
    Number.isFinite(user.lat) &&
    Number.isFinite(user.lng) &&
    (user.lat !== 0 || user.lng !== 0)
  ) {
    return { lat: user.lat, lng: user.lng };
  }
  return getCityCenter(user.city);
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calculateEtaMinutes(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number
): number {
  const distKm = haversineKm(restLat, restLng, userLat, userLng);
  // ~25 km/h urban delivery speed
  const travelMinutes = Math.max(3, Math.ceil((distKm / 25) * 60));
  return prepMinutes + travelMinutes;
}
