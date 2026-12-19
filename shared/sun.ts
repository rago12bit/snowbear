// Sunrise and sunset, from NOAA's solar equations (good to a minute or two away from the poles).

const RAD = Math.PI / 180;
const DAY = 86_400_000;

/** Sunrise and sunset (ms since epoch) for the UTC day containing `ms`, at a place. */
export function sunTimes(ms: number, lat: number, lon: number): { rise: number; set: number } {
  const midnight = Math.floor(ms / DAY) * DAY;
  // Julian century at noon of that day.
  const jd = midnight / DAY + 2440587.5 + 0.5;
  const T = (jd - 2451545) / 36525;
  const L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360;
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * RAD) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * RAD) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * RAD) * 0.000289;
  const omega = 125.04 - 1934.136 * T;
  const lambda = L0 + C - 0.00569 - 0.00478 * Math.sin(omega * RAD);
  const eps0 = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60;
  const eps = eps0 + 0.00256 * Math.cos(omega * RAD);
  const decl = Math.asin(Math.sin(eps * RAD) * Math.sin(lambda * RAD));
  const y = Math.tan((eps / 2) * RAD) ** 2;
  // Equation of time, in minutes.
  const eot =
    4 / RAD *
    (y * Math.sin(2 * L0 * RAD) - 2 * e * Math.sin(M * RAD) + 4 * e * y * Math.sin(M * RAD) * Math.cos(2 * L0 * RAD) - 0.5 * y * y * Math.sin(4 * L0 * RAD) - 1.25 * e * e * Math.sin(2 * M * RAD));
  // Hour angle when the sun's centre is 0.833° below the horizon (refraction and its radius).
  const cosH = (Math.cos(90.833 * RAD) - Math.sin(lat * RAD) * Math.sin(decl)) / (Math.cos(lat * RAD) * Math.cos(decl));
  const H = Math.acos(Math.max(-1, Math.min(1, cosH))) / RAD;
  const noonMin = 720 - 4 * lon - eot;
  return { rise: midnight + (noonMin - 4 * H) * 60_000, set: midnight + (noonMin + 4 * H) * 60_000 };
}

/** Whether it's dark out at a moment and place: before that local day's sunrise or after its sunset. */
export function isNight(ms: number, lat: number, lon: number): boolean {
  // The place's own calendar day (by sun time), not the UTC one.
  const localDay = Math.floor((ms + (lon / 15) * 3_600_000) / DAY) * DAY;
  const { rise, set } = sunTimes(localDay, lat, lon);
  return ms < rise || ms > set;
}
