import { NextResponse } from "next/server";

/**
 * Weather for the *visitor's* location, from open-meteo (free, keyless).
 *
 * The location comes from, in this order:
 *   1. `?lat=&lon=` - sent only after the visitor clicks "use my location".
 *   2. Vercel's geo headers (`x-vercel-ip-latitude` / `-longitude` / `-city`).
 *
 * With neither we DON'T invent a city: we return `located: false` and the panel
 * offers the button.
 */
export const dynamic = "force-dynamic"; // per-visitor: reads geo headers

const coord = (v: string | null, max: number) => {
  if (v === null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && Math.abs(n) <= max ? n : null;
};

const cityName = (v: string | null) => {
  if (!v) return "your town";
  try { return decodeURIComponent(v); } catch { return v; }
};

export async function GET(request: Request) {
  const h = request.headers;
  const q = new URL(request.url).searchParams;

  const qLat = coord(q.get("lat"), 90);
  const qLon = coord(q.get("lon"), 180);
  const asked = qLat !== null && qLon !== null;

  const lat = asked ? qLat : coord(h.get("x-vercel-ip-latitude"), 90);
  const lon = asked ? qLon : coord(h.get("x-vercel-ip-longitude"), 180);

  // No location available - don't guess.
  if (lat === null || lon === null) {
    return NextResponse.json({ current: null, city: "your town", located: false });
  }

  const city = asked ? "your location" : cityName(h.get("x-vercel-ip-city"));

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,weather_code`;
    // Cache per-coordinate for 10 min so repeat visitors from the same city
    // don't each trigger a fresh upstream call.
    const r = await fetch(url, { next: { revalidate: 600 }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`open-meteo ${r.status}`);
    const d = await r.json();
    return NextResponse.json({ current: d.current ?? null, city, located: true });
  } catch {
    return NextResponse.json({ current: null, city, located: true });
  }
}
