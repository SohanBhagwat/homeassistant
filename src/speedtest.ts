/**
 * Speedtest.net readings as the Network card shows them. When every latency probe to the chosen
 * server fails, the Speedtest library still reports a ping: its timeouts averaged, 1,800,000 ms.
 * No real ping is a minute long, so anything from 60,000 ms up is shown as "–".
 */
const MAX_PING_MS = 60000;

export function speedtestReading(key: 'download' | 'upload' | 'ping', state: string | undefined): string {
  const v = Number(state);
  if (state === undefined || state === '' || !Number.isFinite(v)) return '–';
  if (key === 'ping') return v >= MAX_PING_MS ? '–' : String(Math.round(v));
  return v >= 100 ? String(Math.round(v)) : v.toFixed(1);
}
