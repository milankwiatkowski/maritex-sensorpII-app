'use client';

import { useEffect, useState } from 'react';
import * as Ably from 'ably';

interface SensorTelemetry {
  illuminance: number;
  isOccupied: boolean;
  timestamp: string;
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

  if (
    typeof value !== 'object' ||
    value === null ||
    typeof (value as SensorTelemetry).illuminance !== 'number' ||
    typeof (value as SensorTelemetry).isOccupied !== 'boolean' ||
    typeof (value as SensorTelemetry).timestamp !== 'string'
  ) {
    console.error('[toilet-channel] Otrzymano dane o nieoczekiwanym kształcie:', raw);
    return null;
  }

  return value as SensorTelemetry;
}

export default function Home() {
  const [data, setData] = useState<SensorTelemetry | null>(null);
  const [isConnected, setIsConnected] = useState<boolean>(false);

  useEffect(() => {
    // Łączenie przez serverless token auth bez ujawniania klucza API w przeglądarce
    const client = new Ably.Realtime({
      authUrl: '/api/ably-token',
    });

    // rewind: '1' natychmiast pobiera ostatnią wiadomość zapisaną na kanale
    const channel = client.channels.get('toilet-channel', {
      params: { rewind: '1' },
    });

    client.connection.on('connected', () => setIsConnected(true));
    client.connection.on('disconnected', () => setIsConnected(false));
    client.connection.on('failed', () => setIsConnected(false));

    channel.subscribe('light-update', (message: Ably.Message) => {
      const telemetry = parseSensorTelemetry(message.data);
      if (telemetry) {
        setData(telemetry);
      }
    });

    return () => {
      channel.unsubscribe();
      client.close();
    };
  }, []);

  const isOccupied = data?.isOccupied ?? false;

  useEffect(() => {
    document.title = !data
      ? 'Łazienka - łączenie...'
      : isOccupied
      ? 'Łazienka zajęta'
      : 'Łazienka wolna';
  }, [data, isOccupied]);

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col items-center justify-center p-6 select-none font-sans">
      <div className="w-full max-w-md bg-zinc-900 border border-zinc-800 rounded-3xl p-8 shadow-2xl flex flex-col items-center text-center">
        
        {/* Status połączenia z brokerem */}
        <div className="flex items-center gap-2 mb-8 bg-zinc-800/60 px-3 py-1.5 rounded-full border border-zinc-700/50">
          <span
            className={`w-2.5 h-2.5 rounded-full transition-all duration-300 ${
              isConnected
                ? 'bg-emerald-500 shadow-[0_0_8px_#10b981]'
                : 'bg-amber-500 animate-pulse'
            }`}
          />
          <span className="text-xs font-medium text-zinc-400">
            {isConnected ? 'Połączono na żywo' : 'Łączenie z brokerem...'}
          </span>
        </div>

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
            <span className="text-5xl">
              {!data ? '⏳' : isOccupied ? '🔴' : '🟢'}
            </span>
          </div>
        </div>

        <h1 className="text-3xl font-extrabold tracking-tight mb-2">
          {!data ? 'Oczekiwanie...' : isOccupied ? '🚽 Zajęte :( 🚽' : '🚽 Wolne 🚽'}
        </h1>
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

      </div>
    </main>
  );
}