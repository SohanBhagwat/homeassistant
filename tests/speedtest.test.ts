import { describe, expect, test } from 'bun:test';
import { speedtestReading } from '../src/speedtest';

describe('speedtestReading', () => {
  test('a normal ping is shown in whole ms', () => {
    expect(speedtestReading('ping', '24.6')).toBe('25');
  });
  test("Speedtest's failed-ping value is not shown as a reading", () => {
    expect(speedtestReading('ping', '1800000')).toBe('–');
  });
  test('any ping of a minute or more is not a real reading', () => {
    expect(speedtestReading('ping', '60000')).toBe('–');
    expect(speedtestReading('ping', '1362')).toBe('1362');
  });
  test('speeds keep one decimal under 100 and none above', () => {
    expect(speedtestReading('download', '35.35')).toBe('35.4');
    expect(speedtestReading('download', '108.04')).toBe('108');
  });
  test('unknown and unavailable show a dash', () => {
    expect(speedtestReading('upload', 'unknown')).toBe('–');
    expect(speedtestReading('ping', undefined)).toBe('–');
  });
});
