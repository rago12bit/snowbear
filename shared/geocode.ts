// Station and town names to coordinates, via the Open-Meteo geocoder (no key).
// Shared by the backend (fog forecasts) and the app (drawing routes).

const geoCache = new Map<string, { lat: number; lon: number } | null>();

// "Kanpur Central", "Agra Cantt", "Howrah Jn" -> the town the geocoder knows.
const STATION_WORDS = /\b(railway station|station|central|junction|jn|jct|cantt|cantonment|city|terminus|terminal|term|rs|bg|mg|ng)\b\.?/gi;

/** Coordinates for an Indian place or station name, or null if not found. */
export async function geocodeIndia(name: string): Promise<{ lat: number; lon: number } | null> {
  const key = name.trim().toLowerCase();
  if (geoCache.has(key)) return geoCache.get(key)!;

  // Timetable names like "Indore Jn Bg" or "H Nizamuddin": try the name, then without
  // railway words, then its longest single word.
  const bare = name.replace(STATION_WORDS, '').replace(/\s+/g, ' ').trim();
  const longest = bare.split(' ').sort((a, b) => b.length - a.length)[0] ?? '';
  const tries = [name.trim(), bare, longest].filter((v, i, a) => v && v.length > 2 && a.indexOf(v) === i);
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
