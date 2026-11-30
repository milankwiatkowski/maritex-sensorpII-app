'use client';

import { useEffect, useState } from 'react';
import * as Ably from 'ably';

// Kafelki w kolejności wyświetlania.
// devEui: DevEUI czujnika z Embedded LNS (wielkość liter bez znaczenia).
// Kafelek z pustym devEui dostaje odczyty z każdego czujnika, którego nie ma na liście.
const TOILETS = [
  { key: 'toaleta', label: 'Toaleta', devEui: '647fda0000022646' },
  { key: 'toaleta-damska', label: 'Toaleta damska', devEui: '' },
];

// Progi napięcia baterii czujnika (orientacyjne, w woltach)
const BATTERY_LOW_V = 2.7;
const BATTERY_CRITICAL_V = 2.5;

interface SensorTelemetry {
  illuminance: number;
  isOccupied: boolean;
  timestamp: string;
  sensorId?: string;
  sensorName?: string;
  batteryV?: number;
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
    (v.batteryV !== undefined && v.batteryV !== null && typeof v.batteryV !== 'number')
  ) {
    console.error('[toilet-channel] Otrzymano dane o nieoczekiwanym kształcie:', raw);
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
          <span className="text-xs text-zinc-500 block mb-1">Natężenie światła</span>
          <span className="text-xl font-bold font-mono text-zinc-200">
            {data ? `${data.illuminance} lx` : '--'}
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
  const [isConnected, setIsConnected] = useState<boolean>(false);

  useEffect(() => {
    // Łączenie przez serverless token auth bez ujawniania klucza API w przeglądarce
    const client = new Ably.Realtime({
      authUrl: '/api/ably-token',
    });

    // rewind: '10' pobiera ostatnie wiadomości z kanału, żeby od razu
    // pokazać stan obu toalet (każdy czujnik raportuje co 60 s)
    const channel = client.channels.get('toilet-channel', {
      params: { rewind: '10' },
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
          // jeśli w tej wiadomości nie ma baterii, zostaw ostatnią znaną wartość
          batteryV: telemetry.batteryV ?? prev[key]?.batteryV,
        },
      }));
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
      </div>
    </main>
  );
}
