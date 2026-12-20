// Weerbericht via Open-Meteo (gratis, zonder sleutel): dal en top van het skigebied, 16 dagen vooruit.
// Bewaard op het toestel (ook offline), elk uur ververst.

const API = 'https://api.open-meteo.com/v1/forecast';
const HOURLY = 'temperature_2m,wind_speed_10m,wind_gusts_10m,visibility,snowfall,cloud_cover,weather_code';
const DAILY = 'weather_code,temperature_2m_max,temperature_2m_min,snowfall_sum,wind_gusts_10m_max,sunshine_duration';

// WMO-weercodes → [pictogram, omschrijving]
export function wxLabel(c) {
  if (c == null) return ['·', 'onbekend'];
  if (c === 0) return ['☀️', 'zonnig'];
  if (c === 1) return ['🌤️', 'vrij zonnig'];
  if (c === 2) return ['⛅', 'half bewolkt'];
  if (c === 3) return ['☁️', 'bewolkt'];
  if (c === 45 || c === 48) return ['🌫️', 'mist'];
  if (c >= 51 && c <= 57) return ['🌦️', 'motregen'];
  if (c >= 61 && c <= 67) return ['🌧️', 'regen'];
  if (c >= 71 && c <= 77) return ['🌨️', 'sneeuw'];
  if (c >= 80 && c <= 82) return ['🌦️', 'buien'];
  if (c === 85 || c === 86) return ['🌨️', 'sneeuwbuien'];
  if (c >= 95) return ['⛈️', 'onweer'];
  return ['·', ''];
}

/** points: [{ lat, lon, ele }] (dal, top). Geeft [dal, top] als Open-Meteo-antwoorden. */
export async function fetchWeather(points) {
  const q = new URLSearchParams({
    latitude: points.map(p => p.lat.toFixed(4)).join(','), longitude: points.map(p => p.lon.toFixed(4)).join(','),
    elevation: points.map(p => Math.round(p.ele)).join(','), hourly: HOURLY, daily: DAILY,
    timezone: 'Europe/Vienna', forecast_days: '16', wind_speed_unit: 'kmh',
  });
  const r = await fetch(`${API}?${q}`);
  if (!r.ok) throw new Error('weer: ' + r.status);
  const j = await r.json();
  return Array.isArray(j) ? j : [j];
}

// samenvatting van één dag (YYYY-MM-DD) tijdens de skiuren 9–16
export function daySummary([dal, top], date) {
  const hrs = (w, from = 9, to = 16) => w.hourly.time.map((t, i) => [t, i]).filter(([t]) => t.startsWith(date) && +t.slice(11, 13) >= from && +t.slice(11, 13) <= to).map(([, i]) => i);
  const H = hrs(top), Hd = hrs(dal);
  if (!H.length) return null;
  const v = (w, k, idx) => idx.map(i => w.hourly[k][i]).filter(x => x != null);
  const di = top.daily.time.indexOf(date);
  // verse sneeuw: de 24 uur vóór 9:00 op de top
  const i9 = top.hourly.time.indexOf(date + 'T09:00');
  const fresh = i9 > 0 ? top.hourly.snowfall.slice(Math.max(0, i9 - 24), i9).reduce((a, b) => a + (b || 0), 0) : 0;
  const gusts = v(top, 'wind_gusts_10m', H), vis = v(top, 'visibility', H);
  const foggyHours = vis.filter(x => x < 1000).length;
  const s = {
    date, code: top.daily.weather_code[di] ?? dal.daily.weather_code[di],
    top: { tMin: Math.round(Math.min(...v(top, 'temperature_2m', H))), tMax: Math.round(Math.max(...v(top, 'temperature_2m', H))),
           wind: Math.round(Math.max(...v(top, 'wind_speed_10m', H))), gust: Math.round(Math.max(...gusts)), visMin: Math.round(Math.min(...vis)) },
    dal: { tMin: Math.round(Math.min(...v(dal, 'temperature_2m', Hd))), tMax: Math.round(Math.max(...v(dal, 'temperature_2m', Hd))) },
    snow: Math.round((top.daily.snowfall_sum[di] || 0) * 10) / 10, fresh: Math.round(fresh * 10) / 10,
    sun: Math.round((top.daily.sunshine_duration[di] || 0) / 360) / 10,
    foggyHours,
    cloud: Math.round(v(top, 'cloud_cover', H).reduce((x, y) => x + y, 0) / Math.max(1, v(top, 'cloud_cover', H).length)),   // gem. bewolking 9–16 u (%)
  };
  s.windy = s.top.gust >= 60;                 // vanaf ±60 km/u rukwinden sluiten hoge (stoel)liften vaak
  s.foggy = foggyHours >= 3;                  // minstens 3 uur minder dan 1 km zicht boven
  s.overcast = s.cloud >= 80 || s.foggy;      // grijze dag: zon opzoeken heeft geen zin
  return s;
}
export function days([dal, top]) { return top.daily.time.map(d => daySummary([dal, top], d)).filter(Boolean); }

// bewolking (%) boven op een uur ('HH') van een dag, of null
export function cloudAt([, top], date, hour) {
  const i = top.hourly.time.indexOf(`${date}T${String(hour).padStart(2, '0')}:00`);
  return i >= 0 && top.hourly.cloud_cover?.[i] != null ? Math.round(top.hourly.cloud_cover[i]) : null;
}
