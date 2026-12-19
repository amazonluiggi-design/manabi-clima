// Robot de pronóstico de Manabí Ayuda: corre cada hora en GitHub Actions, consulta Open-Meteo
// para 12 zonas, calcula alertas y escribe clima.json (lo lee la web; 0 llamadas por visitante).
import { writeFileSync } from "node:fs";

const CIUDADES = [["Manta", -0.95, -80.72], ["Portoviejo", -1.05, -80.45], ["Chone", -0.7, -80.09], ["San Vicente", -0.59, -80.41],
  ["Bahía de Caráquez", -0.6, -80.42], ["Montecristi", -1.05, -80.66], ["Rocafuerte", -0.92, -80.45], ["Tosagua", -0.79, -80.23],
  ["Jipijapa", -1.35, -80.58], ["El Carmen", -0.27, -79.46], ["Pedernales", 0.07, -80.05], ["Puerto López", -1.56, -80.81]];

// Umbrales (mm de lluvia acumulada). Peligro ≈ lluvia muy fuerte que suele desbordar ríos/quebradas en la costa.
export const UMBRAL = { peligro24: 40, peligroDia: 60, precaucion24: 15, precaucionDia: 30 };

export function evaluar(h, d) {
  const mm24 = h.precipitation.reduce((a, b) => a + b, 0);
  const prob24 = Math.max(0, ...h.precipitation_probability);
  const diaMax = d.precipitation_sum[1] ?? 0;                  // mañana completo (hoy ya va en las próximas 24 h)
  const tormenta = h.weather_code.some((c, i) => c >= 95 && h.precipitation_probability[i] >= 60);
  const nivel = mm24 >= UMBRAL.peligro24 || diaMax >= UMBRAL.peligroDia || tormenta ? "peligro"
    : mm24 >= UMBRAL.precaucion24 || diaMax >= UMBRAL.precaucionDia ? "precaucion" : "normal";
  return { mm24: +mm24.toFixed(1), prob24, diaMax: +diaMax.toFixed(1), tormenta, nivel };
}

async function main() {
  const u = new URL("https://api.open-meteo.com/v1/forecast");
  u.search = new URLSearchParams({ latitude: CIUDADES.map((c) => c[1]).join(), longitude: CIUDADES.map((c) => c[2]).join(),
    current: "temperature_2m,weather_code", hourly: "precipitation_probability,precipitation,weather_code",
    daily: "weather_code,precipitation_sum,precipitation_probability_max,temperature_2m_max,temperature_2m_min",
    timezone: "America/Guayaquil", forecast_days: 3, forecast_hours: 24 });
  const r = await fetch(u); if (!r.ok) throw new Error("Open-Meteo " + r.status);
  const datos = await r.json();
  const ciudades = datos.map((z, i) => ({
    nombre: CIUDADES[i][0], lat: CIUDADES[i][1], lng: CIUDADES[i][2],
    actual: { temp: Math.round(z.current.temperature_2m), code: z.current.weather_code },
    horas: z.hourly.time.map((t, k) => ({ h: t.slice(11, 16), p: z.hourly.precipitation_probability[k], mm: z.hourly.precipitation[k] })),
    dias: z.daily.time.map((t, k) => ({ fecha: t, code: z.daily.weather_code[k], mm: Math.round(z.daily.precipitation_sum[k]),
      p: z.daily.precipitation_probability_max[k], min: Math.round(z.daily.temperature_2m_min[k]), max: Math.round(z.daily.temperature_2m_max[k]) })),
    ...evaluar(z.hourly, z.daily),
  })).sort((a, b) => b.mm24 - a.mm24);
  const enRiesgo = ciudades.filter((c) => c.nivel !== "normal");
  const nivel = enRiesgo.some((c) => c.nivel === "peligro") ? "peligro" : enRiesgo.length ? "precaucion" : "normal";
  const salida = { actualizado: new Date().toISOString(), fuente: "Open-Meteo", umbrales: UMBRAL,
    alerta: { nivel, zonas: enRiesgo.map((c) => ({ nombre: c.nombre, nivel: c.nivel, mm24: c.mm24, diaMax: c.diaMax, tormenta: c.tormenta })) },
    ciudades };
  writeFileSync("clima.json", JSON.stringify(salida));
  console.log(`alerta=${nivel}`, enRiesgo.map((c) => `${c.nombre}:${c.mm24}mm`).join(" "));
}

if (process.argv[2] === "--prueba") {
  // auto-chequeo de umbrales
  const h = (mm, code = 61, p = 90) => ({ precipitation: Array(24).fill(mm / 24), precipitation_probability: Array(24).fill(p), weather_code: Array(24).fill(code) });
  const d = (a, b = 0) => ({ precipitation_sum: [a, b] });
  const ok = (c, m) => { if (!c) { console.error("FALLA:", m); process.exit(1); } };
  ok(evaluar(h(2), d(2)).nivel === "normal", "lluvia leve = normal");
  ok(evaluar(h(20), d(20)).nivel === "precaucion", "20 mm/24h = precaución");
  ok(evaluar(h(45), d(45)).nivel === "peligro", "45 mm/24h = peligro");
  ok(evaluar(h(5), d(5, 70)).nivel === "peligro", "mañana 70 mm = peligro");
  ok(evaluar(h(1, 95, 80), d(1)).nivel === "peligro", "tormenta probable = peligro");
  ok(evaluar(h(1, 95, 30), d(1)).nivel === "normal", "tormenta improbable = normal");
  console.log("umbrales OK");
} else await main();
