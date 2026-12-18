// The sample day's weather, written down once so every part of the app tells
// the same story: the stations, the forecast, the two-day history, the wind
// colours and the fog along the train route.

/** When the sample day began (this page load). Trips and the fog bank are timed from here. */
export const T0 = Date.now();

const istHour = (ms: number) => (((ms / 3_600_000 + 5.5) % 24) + 24) % 24;

/** Smoggier to the east and north of the city, as Delhi's winter usually is. */
const local = (lat: number, lon: number) => 1 + 0.6 * (lon - 77.15) + 0.5 * (lat - 28.62);

/**
 * PM2.5 (µg/m³) at a place and moment. Worst before dawn when the air is
 * still, clearing to "satisfactory" around 4 PM when it mixes, with a slow
 * day-to-day wobble so the history isn't a copy of itself.
 */
export function sampleAir(lat: number, lon: number, ms: number) {
  const daily = 1 + 0.7 * Math.cos(((istHour(ms) - 4) / 24) * 2 * Math.PI);
  const wobble = 1 + 0.08 * Math.sin((ms - T0) / 3_600_000 / 13);
  return 170 * daily * wobble * local(lat, lon);
}

/** Where 12560 meets the fog: the change station, thickest as the train gets in. */
export const FOG_BANK = { place: 'Kanpur Central', peak: T0 + 80 * 60_000, spreadH: 3 };

/**
 * Visibility (metres) at a station and moment. Night fog across the plain
 * from midnight to late morning, plus a fog bank sitting on the change
 * station around the first train's arrival, so the demo has fog to show at
 * whatever hour it's opened.
 */
export function sampleVisibility(place: string, ms: number) {
  const ist = istHour(ms);
  const night = ist <= 11 ? Math.min(1, 1.7 * Math.sin((ist / 11) * Math.PI)) : 0;
  const bank = place === FOG_BANK.place ? Math.exp(-(((ms - FOG_BANK.peak) / (FOG_BANK.spreadH * 3_600_000)) ** 2)) : 0;
  const depth = Math.max(night, bank);
  const floor = place === FOG_BANK.place ? 90 : place.length % 2 ? 650 : 1400;
  return Math.round(6000 - (6000 - floor) * depth);
}
