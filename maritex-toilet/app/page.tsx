'use client';

import { useEffect, useState } from 'react';
import * as Ably from 'ably';

// Kafelki w kolejności wyświetlania.
// devEui: DevEUI czujnika z Embedded LNS (wielkość liter bez znaczenia).
// Kafelek z pustym devEui dostaje odczyty z każdego czujnika, którego nie ma na liście.
const TOILETS = [
  { key: 'toaleta', label: 'Toaleta męska', devEui: '647fda0000022654' }, // Tektelic-Meska-II
  { key: 'toaleta-damska', label: 'Toaleta damska', devEui: '647fda0000025d16' },
];

// Progi napięcia baterii czujnika (orientacyjne, w woltach)
const BATTERY_LOW_V = 2.7;
const BATTERY_CRITICAL_V = 2.5;

// Czujniki jakości powietrza (Tektelic Breeze-V) – wiadomości 'air-update'.
// Etykieta kafelka; jeśli czujników będzie więcej, każdy dostanie swój kafelek
// podpisany nazwą urządzenia z Embedded LNS.
const AIR_LABEL = 'Jakość powietrza';

// Progi CO2 w ppm (typowe wartości dla pomieszczeń)
const CO2_WARN_PPM = 1000;
const CO2_BAD_PPM = 1400;

interface SensorTelemetry {
  illuminance: number;
  isOccupied: boolean;
  timestamp: string;
  sensorId?: string;
  sensorName?: string;
  batteryV?: number;
  temperature?: number;
}

function parseSensorTelemetry(raw: unknown): SensorTelemetry | null {
  let value: unknown = raw;

  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      console.error('[toilet-channel] Nie udało się sparsować danych z Ably jako JSON:', raw);
      return null;
    }
  }

  const v = value as SensorTelemetry;
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof v.illuminance !== 'number' ||
    typeof v.isOccupied !== 'boolean' ||
    typeof v.timestamp !== 'string' ||
    (v.sensorId !== undefined && typeof v.sensorId !== 'string') ||
    (v.batteryV !== undefined && v.batteryV !== null && typeof v.batteryV !== 'number') ||
    (v.temperature !== undefined && v.temperature !== null && typeof v.temperature !== 'number')
  ) {
    console.error('[toilet-channel] Otrzymano dane o nieoczekiwanym kształcie:', raw);
    return null;
  }

  return v;
}

interface AirTelemetry {
  sensorId: string;
  sensorName?: string;
  co2?: number | null;
  temperature?: number | null;
  humidity?: number | null;
  pressure?: number | null;
  motion?: boolean | null;
  batteryPct?: number | null;
  batteryV?: number | null;
  timestamp: string;
}

function parseAirTelemetry(raw: unknown): AirTelemetry | null {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      console.error('[toilet-channel] Nie udało się sparsować air-update jako JSON:', raw);
      return null;
    }
  }
  const v = value as AirTelemetry;
  if (
    typeof value !== 'object' ||
    value === null ||
    typeof v.sensorId !== 'string' ||
    typeof v.timestamp !== 'string'
  ) {
    console.error('[toilet-channel] air-update o nieoczekiwanym kształcie:', raw);
    return null;
  }
  return v;
}

// Do którego kafelka należy odczyt
function tileKeyFor(sensorId?: string): string | null {
  // Wiadomości w starym formacie (bez sensorId) trafiają do pierwszego kafelka
  if (!sensorId) return TOILETS[0].key;

  const id = sensorId.toLowerCase();
  const exact = TOILETS.find((t) => t.devEui && t.devEui.toLowerCase() === id);
  if (exact) return exact.key;

  const fallback = TOILETS.find((t) => !t.devEui);
  return fallback ? fallback.key : null;
}

function batteryInfo(v?: number): { text: string; className: string } | null {
  if (typeof v !== 'number') return null;
  const volts = `${v.toFixed(2)} V`;
  if (v < BATTERY_CRITICAL_V) {
    return { text: `Bateria czujnika: ${volts} – wymień`, className: 'text-rose-400' };
  }
  if (v < BATTERY_LOW_V) {
    return { text: `Bateria czujnika: ${volts} – niska`, className: 'text-amber-400' };
  }
  return { text: `Bateria czujnika: ${volts}`, className: 'text-zinc-500' };
}

function co2Info(ppm?: number | null): { text: string; className: string } {
  if (typeof ppm !== 'number') return { text: 'Brak odczytu', className: 'text-zinc-500' };
  if (ppm >= CO2_BAD_PPM) return { text: 'Przewietrz pomieszczenie', className: 'text-rose-400' };
  if (ppm >= CO2_WARN_PPM) return { text: 'Powietrze średnie', className: 'text-amber-400' };
  return { text: 'Powietrze dobre', className: 'text-emerald-400' };
}

function fmt(v: number | null | undefined, digits: number, unit: string): string {
  return typeof v === 'number' ? `${v.toFixed(digits)} ${unit}` : '--';
}

function AirTile({ label, data }: { label: string; data: AirTelemetry }) {
  const co2 = co2Info(data.co2);
  const battery =
    typeof data.batteryPct === 'number'
      ? `Bateria czujnika: ${data.batteryPct}%`
      : typeof data.batteryV === 'number'
      ? `Bateria czujnika: ${data.batteryV.toFixed(2)} V`
      : 'Bateria czujnika: --';
  const batteryLow = typeof data.batteryPct === 'number' && data.batteryPct < 20;

  const stats: { name: string; value: string }[] = [
    { name: 'Temperatura', value: fmt(data.temperature, 1, '°C') },
    { name: 'Wilgotność', value: fmt(data.humidity, 1, '%') },
    { name: 'Ciśnienie', value: fmt(data.pressure, 1, 'hPa') },
  ];

  return (
    <div className="w-full md:col-span-2 bg-zinc-900 border border-zinc-800 rounded-3xl p-8 shadow-2xl flex flex-col items-center text-center">
      <h2 className="text-lg font-semibold text-zinc-300 mb-6">{label}</h2>

      <p className="text-xs text-zinc-500 mb-1">CO₂</p>
      <p className="text-5xl font-extrabold font-mono tracking-tight mb-2">
        {typeof data.co2 === 'number' ? data.co2 : '--'}
        <span className="text-xl font-semibold text-zinc-400"> ppm</span>
      </p>
      <p className={`text-sm mb-8 ${co2.className}`}>{co2.text}</p>

      <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-3 pt-6 border-t border-zinc-800">
        {stats.map((s) => (
          <div key={s.name} className="bg-zinc-950/60 rounded-2xl p-4 border border-zinc-800/80">
            <span className="text-xs text-zinc-500 block mb-1">{s.name}</span>
            <span className="text-lg font-bold font-mono text-zinc-200">{s.value}</span>
          </div>
        ))}
      </div>

      <p className="mt-4 text-xs text-zinc-500">
        Ostatni odczyt: {new Date(data.timestamp).toLocaleTimeString()}
      </p>
      <p className={`mt-1 text-xs ${batteryLow ? 'text-amber-400' : 'text-zinc-500'}`}>{battery}</p>
    </div>
  );
}

function ToiletTile({ label, data }: { label: string; data?: SensorTelemetry }) {
  const isOccupied = data?.isOccupied ?? false;
  const battery = batteryInfo(data?.batteryV);

  return (
    <div className="w-full bg-zinc-900 border border-zinc-800 rounded-3xl p-8 shadow-2xl flex flex-col items-center text-center">
      <h2 className="text-lg font-semibold text-zinc-300 mb-6">{label}</h2>

      {/* Wskaźnik stanu toalety */}
      <div className="relative mb-6">
        <div
          className={`w-32 h-32 rounded-full flex items-center justify-center transition-all duration-500 ${
            !data
              ? 'bg-zinc-800 text-zinc-500'
              : isOccupied
              ? 'bg-rose-500/20 text-rose-500 shadow-[0_0_50px_rgba(244,63,94,0.35)]'
              : 'bg-emerald-500/20 text-emerald-400 shadow-[0_0_50px_rgba(52,211,153,0.35)]'
          }`}
        >
          <span className="text-5xl">{!data ? '⏳' : isOccupied ? '🔴' : '🟢'}</span>
        </div>
      </div>

      <p className="text-3xl font-extrabold tracking-tight mb-2">
        {!data ? 'Oczekiwanie...' : isOccupied ? '🚽 Zajęte :( 🚽' : '🚽 Wolne 🚽'}
      </p>
      <p className="text-sm text-zinc-400 mb-8">
        {!data
          ? 'Pobieranie ostatniego stanu...'
          : isOccupied
          ? 'Światło włączone'
          : 'Światło wyłączone'}
      </p>

      {/* Parametry czujnika */}
      <div className="w-full grid grid-cols-2 gap-3 pt-6 border-t border-zinc-800">
        <div className="bg-zinc-950/60 rounded-2xl p-4 border border-zinc-800/80">
          <span className="text-xs text-zinc-500 block mb-1">Temperatura</span>
          <span className="text-xl font-bold font-mono text-zinc-200">
            {typeof data?.temperature === 'number' ? `${data.temperature.toFixed(1)} °C` : '--'}
          </span>
        </div>

        <div className="bg-zinc-950/60 rounded-2xl p-4 border border-zinc-800/80">
          <span className="text-xs text-zinc-500 block mb-1">Ostatni odczyt</span>
          <span className="text-xs font-mono text-zinc-300 flex items-center justify-center h-[28px]">
            {data ? new Date(data.timestamp).toLocaleTimeString() : '--:--:--'}
          </span>
        </div>
      </div>

      {/* Stan baterii czujnika */}
      <p className={`mt-4 text-xs ${battery ? battery.className : 'text-zinc-600'}`}>
        {battery ? battery.text : 'Bateria czujnika: --'}
      </p>
    </div>
  );
}

export default function Home() {
  const [readings, setReadings] = useState<Record<string, SensorTelemetry>>({});
  const [airReadings, setAirReadings] = useState<Record<string, AirTelemetry>>({});
  const [isConnected, setIsConnected] = useState<boolean>(false);

  useEffect(() => {
    // Łączenie przez serverless token auth bez ujawniania klucza API w przeglądarce
    const client = new Ably.Realtime({
      authUrl: '/api/ably-token',
    });

    // rewind: '20' pobiera ostatnie wiadomości z kanału, żeby od razu
    // pokazać stan wszystkich czujników (toalety raportują co 60 s)
    const channel = client.channels.get('toilet-channel', {
      params: { rewind: '20' },
    });

    client.connection.on('connected', () => setIsConnected(true));
    client.connection.on('disconnected', () => setIsConnected(false));
    client.connection.on('failed', () => setIsConnected(false));

    channel.subscribe('light-update', (message: Ably.Message) => {
      const telemetry = parseSensorTelemetry(message.data);
      if (!telemetry) return;

      const key = tileKeyFor(telemetry.sensorId);
      if (!key) return;

      setReadings((prev) => ({
        ...prev,
        [key]: {
          ...telemetry,
          // jeśli w tej wiadomości nie ma baterii lub temperatury, zostaw ostatnią znaną wartość
          batteryV: telemetry.batteryV ?? prev[key]?.batteryV,
          temperature: telemetry.temperature ?? prev[key]?.temperature,
        },
      }));
    });

    channel.subscribe('air-update', (message: Ably.Message) => {
      const air = parseAirTelemetry(message.data);
      if (!air) return;

      setAirReadings((prev) => {
        const old = prev[air.sensorId];
        // Raporty mogą zawierać tylko część pól – brakujące bierzemy z poprzedniego odczytu
        const merged: AirTelemetry = { ...old, ...air };
        for (const k of Object.keys(air) as (keyof AirTelemetry)[]) {
          if (air[k] === null || air[k] === undefined) {
            (merged as unknown as Record<string, unknown>)[k] = old?.[k];
          }
        }
        return { ...prev, [air.sensorId]: merged };
      });
    });

    return () => {
      channel.unsubscribe();
      client.close();
    };
  }, []);

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center p-6 select-none font-sans">
      <h1 className="text-3xl font-extrabold tracking-tight mb-4">Stan łazienek</h1>

      {/* Status połączenia z brokerem */}
      <div className="flex items-center gap-2 mb-8 bg-zinc-800/60 px-3 py-1.5 rounded-full border border-zinc-700/50">
        <span
          className={`w-2.5 h-2.5 rounded-full transition-all duration-300 ${
            isConnected ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]' : 'bg-amber-500 animate-pulse'
          }`}
        />
        <span className="text-xs font-medium text-zinc-400">
          {isConnected ? 'Połączono na żywo' : 'Łączenie z brokerem...'}
        </span>
      </div>

      <div className="w-full max-w-3xl grid grid-cols-1 md:grid-cols-2 gap-6">
        {TOILETS.map((t) => (
          <ToiletTile key={t.key} label={t.label} data={readings[t.key]} />
        ))}

        {Object.values(airReadings).map((a, i, all) => (
          <AirTile
            key={a.sensorId}
            label={all.length === 1 ? AIR_LABEL : `${AIR_LABEL} – ${a.sensorName ?? a.sensorId}`}
            data={a}
          />
        ))}
      </div>
    </main>
  );
}
