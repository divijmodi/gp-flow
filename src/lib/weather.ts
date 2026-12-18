// Weather from Open-Meteo (free, no key, no account). Only the city name and its coordinates are sent,
// and only to these two hosts.
const GEO = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST = 'https://api.open-meteo.com/v1/forecast';

const WMO: Record<number, string> = {
  0: 'clear sky', 1: 'mostly clear', 2: 'partly cloudy', 3: 'overcast', 45: 'fog', 48: 'freezing fog',
  51: 'light drizzle', 53: 'drizzle', 55: 'heavy drizzle', 56: 'freezing drizzle', 57: 'freezing drizzle',
  61: 'light rain', 63: 'rain', 65: 'heavy rain', 66: 'freezing rain', 67: 'freezing rain',
  71: 'light snow', 73: 'snow', 75: 'heavy snow', 77: 'snow grains', 80: 'light showers', 81: 'showers', 82: 'heavy showers',
  85: 'snow showers', 86: 'heavy snow showers', 95: 'thunderstorm', 96: 'thunderstorm with hail', 99: 'thunderstorm with heavy hail',
};

export type Weather = { place: string; country?: string; now: { temp: number; feels: number; desc: string; wind: number; humidity: number };
  today: { high: number; low: number; rainChance: number; desc: string }; text: string };

const cache = new Map<string, { at: number; w: Weather }>();

export async function getWeather(city: string, signal?: AbortSignal): Promise<Weather> {
  const name = city.trim();
  if (!name) throw new Error('Which city? Say it, or set "city" in your variable set (Flows toolbar → Edit variable sets…).');
  if (name.length > 80) throw new Error('City name is too long');
  const key = name.toLowerCase(); const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.w; // at most one lookup per city every 15 minutes
  let g: any;
  try { g = await (await fetch(`${GEO}?name=${encodeURIComponent(name)}&count=1&language=en&format=json`, { signal })).json(); }
  catch (e: any) { if (e?.name === 'AbortError') throw e; throw new Error('Could not reach the weather service (Open-Meteo). Are you online?'); }
  const p = g?.results?.[0];
  if (!p) throw new Error(`No place called "${name}" was found.`);
  const qs = new URLSearchParams({
    latitude: String(p.latitude), longitude: String(p.longitude), timezone: 'auto', forecast_days: '1',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m',
    daily: 'temperature_2m_max,temperature_2m_min,precipitation_probability_max,weather_code',
  });
  const f = await (await fetch(`${FORECAST}?${qs}`, { signal })).json();
  if (!f?.current) throw new Error('The weather service gave no forecast.');
  const c = f.current, d = f.daily;
  const w: Weather = {
    place: p.name, country: p.country,
    now: { temp: Math.round(c.temperature_2m), feels: Math.round(c.apparent_temperature), desc: WMO[c.weather_code] ?? 'unknown', wind: Math.round(c.wind_speed_10m), humidity: Math.round(c.relative_humidity_2m) },
    today: { high: Math.round(d.temperature_2m_max[0]), low: Math.round(d.temperature_2m_min[0]), rainChance: Math.round(d.precipitation_probability_max?.[0] ?? 0), desc: WMO[d.weather_code[0]] ?? 'unknown' },
    text: '',
  };
  w.text = `Weather in ${w.place}${w.country ? ', ' + w.country : ''}: now ${w.now.temp}°C and ${w.now.desc} (feels like ${w.now.feels}°C, wind ${w.now.wind} km/h, humidity ${w.now.humidity}%). ` +
    `Today ${w.today.desc}, high ${w.today.high}°C, low ${w.today.low}°C, ${w.today.rainChance}% chance of rain.`;
  cache.set(key, { at: Date.now(), w });
  return w;
}
