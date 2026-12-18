// Station and town names to coordinates, via the Open-Meteo geocoder (no key).
// Shared by the backend (fog forecasts) and the app (drawing routes).

const geoCache = new Map<string, { lat: number; lon: number } | null>();

// "Kanpur Central", "Agra Cantt", "Howrah Jn" -> the town the geocoder knows.
const STATION_WORDS = /\b(railway station|station|central|junction|jn|jct|cantt|cantonment|city|terminus|terminal|rs)\b\.?/gi;

/** Coordinates for an Indian place or station name, or null if not found. */
export async function geocodeIndia(name: string): Promise<{ lat: number; lon: number } | null> {
  const key = name.trim().toLowerCase();
  if (geoCache.has(key)) return geoCache.get(key)!;

  const tries = [name.trim(), name.replace(STATION_WORDS, '').replace(/\s+/g, ' ').trim()].filter(
    (v, i, a) => v && a.indexOf(v) === i,
  );
  let found: { lat: number; lon: number } | null = null;
  for (const q of tries) {
    const res = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&countryCode=IN`,
      { signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) continue;
    const r = ((await res.json()) as { results?: { latitude: number; longitude: number }[] }).results?.[0];
    if (r) {
      found = { lat: r.latitude, lon: r.longitude };
      break;
    }
  }
  geoCache.set(key, found);
  return found;
}
