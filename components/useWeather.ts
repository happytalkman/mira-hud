"use client";

/**
 * Weather for the overview panel.
 *
 * On Vercel the API route already knows the visitor's city. Anywhere else (localhost,
 * self-hosted) the panel offers a button: only after that click do we ask the browser for
 * the location. It is rounded to about 1 km before it leaves the page, and only the choice
 * to use it (never the coordinates) is remembered in this browser.
 */

import { useCallback, useEffect, useRef, useState } from "react";

export type Weather = { temp: number | null; code: number | null; city: string; located: boolean };
export type LocateStatus = "idle" | "asking" | "failed";

const KEY = "weather-use-location";
const remembered = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };
const remember = (on: boolean) => { try { if (on) localStorage.setItem(KEY, "1"); else localStorage.removeItem(KEY); } catch { /* storage blocked */ } };

const position = () =>
  new Promise<GeolocationPosition>((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("no geolocation"));
    navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 10000, maximumAge: 600000 });
  });

export function useWeather() {
  const [wx, setWx] = useState<Weather | null>(null);
  const [status, setStatus] = useState<LocateStatus>("idle");
  const query = useRef("");
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/weather${query.current}`);
      const d = await r.json();
      if (alive.current) setWx({ temp: d.current?.temperature_2m ?? null, code: d.current?.weather_code ?? null, city: d.city || "your town", located: Boolean(d.located) });
    } catch { /* keep the last reading */ }
  }, []);

  const locate = useCallback(async () => {
    setStatus("asking");
    try {
      const { coords } = await position();
      query.current = `?lat=${coords.latitude.toFixed(2)}&lon=${coords.longitude.toFixed(2)}`;
      remember(true);
      await load();
      if (alive.current) setStatus("idle");
    } catch {
      remember(false);
      if (alive.current) setStatus("failed");
      load();
    }
  }, [load]);

  useEffect(() => {
    alive.current = true;
    const first = setTimeout(() => { if (remembered()) locate(); else load(); }, 0);
    const id = setInterval(load, 1200000);
    return () => { alive.current = false; clearTimeout(first); clearInterval(id); };
  }, [load, locate]);

  return { wx, status, locate };
}
