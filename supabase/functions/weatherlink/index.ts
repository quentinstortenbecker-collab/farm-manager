// Supabase Edge Function: weatherlink
// Relays WeatherLink v2 data to the Farm Profit Manager so the API secret
// never reaches the browser (the website is public).
//
// Secrets to set in Supabase (Edge Functions → Secrets):
//   WEATHERLINK_API_KEY     your WeatherLink v2 API key
//   WEATHERLINK_API_SECRET  your WeatherLink v2 API secret
//   WEATHERLINK_STATION_ID  (optional) station id — if not set, the first station on the account is used
//
// Only signed-in users of the app can call it.
//
// Request body (POST JSON):
//   { action: "stations" }                         → list stations on the account
//   { action: "current" }                          → current conditions (simplified)
//   { action: "daily", days: [{date, start, end}] } → one summary per day; start/end are unix
//                                                     seconds for that local day (max 31 days)
//   { action: "sample" }                           → raw field names from the last hour (setup/debug)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const API = "https://api.weatherlink.com/v2";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const KEY = Deno.env.get("WEATHERLINK_API_KEY") ?? "";
const SECRET = Deno.env.get("WEATHERLINK_API_SECRET") ?? "";

async function wl(path: string, params: Record<string, string | number> = {}) {
  const q = new URLSearchParams({ "api-key": KEY, ...Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])) });
  const r = await fetch(`${API}${path}?${q}`, { headers: { "X-Api-Secret": SECRET } });
  const text = await r.text();
  if (!r.ok) throw new Error(`WeatherLink ${r.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

let cachedStation = "";
async function stationId(): Promise<string> {
  const fixed = Deno.env.get("WEATHERLINK_STATION_ID");
  if (fixed) return fixed;
  if (cachedStation) return cachedStation;
  const s = await wl("/stations");
  const id = s?.stations?.[0]?.station_id;
  if (!id) throw new Error("No stations found on this WeatherLink account");
  cachedStation = String(id);
  return cachedStation;
}

// Field names differ between WeatherLink devices, so check the common spellings.
const num = (v: unknown) => (typeof v === "number" && isFinite(v) ? v : null);
const first = (rec: Record<string, unknown>, keys: string[]) => {
  for (const k of keys) { const v = num(rec[k]); if (v !== null) return v; }
  return null;
};
const HI = ["temp_hi", "temp_out_hi", "hi_temp", "temp_max"];
const LO = ["temp_lo", "temp_out_lo", "low_temp", "temp_min"];
const AVG = ["temp_avg", "temp_out", "temp_last", "temp"];
const RAIN_IN = ["rainfall_in", "rain_in"];
const RAIN_MM = ["rainfall_mm", "rain_mm"];
const WIND_HI = ["wind_speed_hi", "wind_speed_hi_last_10_min", "wind_gust", "wind_speed_max"];
const WIND_AVG = ["wind_speed_avg", "wind_speed_avg_last_10_min", "wind_speed", "wind_speed_last"];
const HUM = ["hum_last", "hum_out", "hum", "hum_avg"];

// Summarize archive records (one per interval) for one day
function summarize(sensors: any[]) {
  let hi: number | null = null, lo: number | null = null, rain = 0, rainSeen = false;
  let windMax: number | null = null, humSum = 0, humN = 0, n = 0;
  for (const s of sensors ?? []) {
    for (const rec of s?.data ?? []) {
      // skip indoor readings
      if ("temp_in" in rec && !("temp_out" in rec) && !("temp_hi" in rec) && !("temp" in rec)) continue;
      const h = first(rec, HI) ?? first(rec, AVG);
      const l = first(rec, LO) ?? first(rec, AVG);
      if (h !== null) { hi = hi === null ? h : Math.max(hi, h); n++; }
      if (l !== null) lo = lo === null ? l : Math.min(lo, l);
      const ri = first(rec, RAIN_IN), rm = first(rec, RAIN_MM);
      if (ri !== null) { rain += ri; rainSeen = true; } else if (rm !== null) { rain += rm / 25.4; rainSeen = true; }
      const w = first(rec, WIND_HI) ?? first(rec, WIND_AVG);
      if (w !== null) windMax = windMax === null ? w : Math.max(windMax, w);
      const hu = first(rec, HUM);
      if (hu !== null) { humSum += hu; humN++; }
    }
  }
  return {
    hi: hi === null ? null : Math.round(hi * 10) / 10,
    lo: lo === null ? null : Math.round(lo * 10) / 10,
    rain: rainSeen ? Math.round(rain * 100) / 100 : null,
    windMax: windMax === null ? null : Math.round(windMax),
    humidity: humN ? Math.round(humSum / humN) : null,
    records: n,
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    // Signed-in app users only
    const auth = req.headers.get("Authorization") ?? "";
    const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: auth } },
    });
    const { data: u } = await sb.auth.getUser();
    if (!u?.user) return json({ error: "Sign in to the app first." }, 401);
    if (!KEY || !SECRET) return json({ error: "WEATHERLINK_API_KEY / WEATHERLINK_API_SECRET not set in Supabase secrets." }, 500);

    const body = await req.json().catch(() => ({}));
    const action = body?.action ?? "current";

    if (action === "stations") {
      const s = await wl("/stations");
      return json({
        stations: (s?.stations ?? []).map((x: any) => ({
          station_id: x.station_id, name: x.station_name, lat: x.latitude, lon: x.longitude,
          time_zone: x.time_zone, subscription: x.subscription_type, recording_interval: x.recording_interval,
        })),
      });
    }

    const id = await stationId();

    if (action === "current") {
      const c = await wl(`/current/${id}`);
      let out: Record<string, number | null> = { temp: null, hum: null, wind: null, windGust: null, rainToday: null };
      for (const s of c?.sensors ?? []) for (const rec of s?.data ?? []) {
        out.temp ??= first(rec, ["temp", "temp_out"]);
        out.hum ??= first(rec, ["hum", "hum_out"]);
        out.wind ??= first(rec, ["wind_speed_last", "wind_speed", "wind_speed_avg_last_10_min"]);
        out.windGust ??= first(rec, ["wind_speed_hi_last_10_min", "wind_gust_10_min"]);
        out.rainToday ??= first(rec, ["rainfall_daily_in", "rain_day_in"]);
      }
      return json({ station_id: id, ts: Math.floor(Date.now() / 1000), ...out });
    }

    if (action === "daily") {
      const days = Array.isArray(body?.days) ? body.days.slice(0, 31) : [];
      const out = [];
      for (const d of days) {
        // WeatherLink allows at most 24 hours per historic request
        const start = Math.floor(+d.start), end = Math.min(Math.floor(+d.end), start + 86400);
        if (!(end > start)) continue;
        try {
          const h = await wl(`/historic/${id}`, { "start-timestamp": start, "end-timestamp": end });
          out.push({ date: d.date, ...summarize(h?.sensors) });
        } catch (e) {
          out.push({ date: d.date, error: String((e as Error).message ?? e) });
        }
      }
      return json({ station_id: id, days: out });
    }

    if (action === "sample") {
      const end = Math.floor(Date.now() / 1000), start = end - 3600;
      const h = await wl(`/historic/${id}`, { "start-timestamp": start, "end-timestamp": end });
      return json({
        station_id: id,
        sensors: (h?.sensors ?? []).map((s: any) => ({
          sensor_type: s.sensor_type, data_structure_type: s.data_structure_type,
          fields: Object.keys(s?.data?.[0] ?? {}), example: s?.data?.[0] ?? null,
        })),
      });
    }

    return json({ error: `Unknown action: ${action}` }, 400);
  } catch (e) {
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
