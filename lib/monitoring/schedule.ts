export interface MonitorScheduleConfigLike {
  checkIntervalMinutes?: number;
  baselineInterval?: number;
  telegramEnabled?: boolean;
  useBlackboxProbe?: boolean;
}

export type MonitoringMode = 'baseline';

export interface MonitoringModeResult {
  mode: MonitoringMode;
  intervalMs: number;
}

export function getMonitoringMode(
  config: MonitorScheduleConfigLike | null | undefined
): MonitoringModeResult {
  const minutes = Math.min(60, Math.max(1, config?.checkIntervalMinutes || config?.baselineInterval || 5));
  return {
    mode: 'baseline',
    intervalMs: minutes * 60 * 1000,
  };
}

export function isActionAllowedToday(
  config: MonitorScheduleConfigLike | null | undefined
): { allowed: boolean; reason: string; modeResult: MonitoringModeResult } {
  const modeResult = getMonitoringMode(config);
  return {
    allowed: config?.telegramEnabled ?? true,
    reason: (config?.telegramEnabled ?? true) ? '24/7 alerting enabled' : 'Alerts paused by monitor settings',
    modeResult,
  };
}
