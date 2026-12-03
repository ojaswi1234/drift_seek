/* eslint-disable @typescript-eslint/no-explicit-any */
import { NextResponse } from 'next/server';
import dbConnect from '@/lib/db_connect';
import WebServer from '@/lib/models/WebServer';
import SurgeConfig from '@/lib/models/SurgeConfig';
import MonitorMetric from '@/lib/models/MonitorMetric';
import redis from '@/lib/redis';
import { sendTelegramAlert } from '@/lib/mailer';
import { safeTimingEqual } from '@/lib/auth/session';
import { isActionAllowedToday } from '@/lib/monitoring/schedule';
import { probeTargetUnified } from '@/lib/monitoring/probe';

export const dynamic = 'force-dynamic';

async function shouldCheck(monitorId: string, intervalMs: number): Promise<boolean> {
  try {
    const lastCheck = await redis.get(`monitor:lastcheck:${monitorId}`);
    if (!lastCheck) return true;
    const lastCheckTime = new Date(lastCheck).getTime();
    if (Number.isNaN(lastCheckTime)) return true;
    // Allow 15s cron jitter tolerance on >=1m intervals so 5m GitHub cron arriving at 4m50s isn't skipped
    const jitterGraceMs = intervalMs >= 60_000 ? 15_000 : 0;
    return Date.now() - lastCheckTime >= Math.max(0, intervalMs - jitterGraceMs);
  } catch {
    return true;
  }
}

async function updateLastCheck(monitorId: string): Promise<void> {
  try {
    await redis.set(`monitor:lastcheck:${monitorId}`, new Date().toISOString(), 'EX', 86400);
  } catch (err) {
    console.warn(`Failed to update lastcheck for ${monitorId}:`, err);
  }
}

export async function GET(req: Request) {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (!cronSecret) {
    console.error('CRON_SECRET environment variable is not configured');
    return NextResponse.json({ error: 'Server configuration error' }, { status: 500 });
  }

  const authHeader = req.headers.get('authorization') || '';
  if (!authHeader.startsWith('Bearer ') || !safeTimingEqual(authHeader.slice(7).trim(), cronSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let lockAcquired = false;
  const lockKey = 'watchtower:cron:lock';
  try {
    const lockRes = await redis.set(lockKey, '1', 'EX', 50, 'NX');
    if (lockRes !== 'OK') {
      return NextResponse.json({ success: true, skipped: true, reason: 'Watchtower run already in progress' });
    }
    lockAcquired = true;
  } catch (lockErr) {
    console.warn('Watchtower Redis lock skipped:', lockErr);
  }

  try {
    await dbConnect();

    const [servers, surgeConfigs] = await Promise.all([
      WebServer.find({}).lean(),
      SurgeConfig.find({}).lean(),
    ]);

    const configMap = new Map<string, any>();
    for (const config of surgeConfigs) {
      configMap.set(config.monitorId.toString(), config);
    }

    let checkedCount = 0;
    let skippedCount = 0;
    const results: any[] = [];
    const now = new Date();

    const processServer = async (server: any) => {
      const monitorId = server._id.toString();
      const surgeConfig = configMap.get(monitorId);
      const { allowed: actionAllowed, reason: actionReason, modeResult } =
        isActionAllowedToday(surgeConfig);
      const { mode, intervalMs } = modeResult;

      const shouldRun = await shouldCheck(monitorId, intervalMs);
      if (!shouldRun) {
        skippedCount++;
        return {
          id: monitorId,
          name: server.name,
          url: server.url,
          mode,
          skipped: true,
          nextCheckIn: Math.round(intervalMs / 1000),
        };
      }

      const preferBlackbox = surgeConfig?.useBlackboxProbe ?? true;
      const probe = await probeTargetUnified(server.url, { preferBlackbox });
      await updateLastCheck(monitorId);

      const nowIso = new Date().toISOString();

      await MonitorMetric.create({
        monitorId: server._id,
        url: server.url,
        ownerEmail: server.ownerEmail,
        status: probe.status,
        latencyMs: probe.latencyMs,
        ttfbMs: probe.ttfbMs,
        connectMs: probe.connectMs,
        tlsMs: probe.tlsMs,
        resolveMs: probe.resolveMs,
        transferMs: probe.transferMs,
        httpStatusCode: probe.httpStatusCode,
        httpVersion: probe.httpVersion,
        compressed: probe.compressed,
        cacheStatus: probe.cacheStatus,
        cdnProvider: probe.cdnProvider,
        mode,
        source: probe.source,
        reason: probe.reason,
        timestamp: now,
      }).catch((err) => console.warn(`MonitorMetric insert failed for ${monitorId}:`, err));

      const statsKey = `monitor:stats:${monitorId}`;
      try {
        await redis.hset(statsKey, {
          status: probe.status,
          latency: String(probe.latencyMs),
          ttfbMs: String(probe.ttfbMs),
          cacheStatus: probe.cacheStatus,
          source: probe.source,
          reason: probe.reason,
          lastChecked: nowIso,
          mode,
          headers: JSON.stringify(probe.headers),
        });
        await redis.expire(statsKey, 3600);
      } catch (redisErr) {
        console.warn(`Redis hset failed for ${monitorId}:`, redisErr);
      }

      const metricPayload = {
        id: monitorId,
        url: server.url,
        status: probe.status,
        latency: probe.latencyMs,
        ttfbMs: probe.ttfbMs,
        cacheStatus: probe.cacheStatus,
        reason: probe.reason,
        lastChecked: nowIso,
        mode,
      };

      try {
        await redis.publish('system_metrics', JSON.stringify(metricPayload));
      } catch (publishError) {
        console.error('Failed to publish system_metrics update:', publishError);
      }

      const telegramEnabled = surgeConfig?.telegramEnabled ?? true;
      const alertKey = `alert_sent:${monitorId}`;
      const latencyAlertKey = `latency_alert_sent:${monitorId}`;
      const sslAlertKey = `ssl_alert_sent:${monitorId}`;

      // 1. Outage Alert
      if (probe.status === 'down' && telegramEnabled && actionAllowed) {
        try {
          const alreadyAlerted = await redis.get(alertKey);
          if (!alreadyAlerted) {
            await sendTelegramAlert({
              url: server.url,
              reason: probe.reason || 'Service Unreachable',
              ownerEmail: server.ownerEmail,
              status: 'down',
              latencyMs: probe.latencyMs,
              chatId: surgeConfig?.telegramChatId,
            });
            await redis.set(alertKey, 'true', 'EX', 7200);
          }
        } catch (alertErr) {
          console.error(`Alert delivery failed for ${server.url}:`, alertErr);
        }
      } else if (probe.status === 'up') {
        await redis.del(alertKey).catch(() => {});
      }

      // 2. High Latency Threshold Alert (real SRE degradation detection)
      const alertOnHighLatency = surgeConfig?.alertOnHighLatency ?? true;
      const latencyThresholdMs = Number(surgeConfig?.latencyThresholdMs || 1500);
      let latencyAlertDispatched = false;
      if (
        probe.status === 'up' &&
        telegramEnabled &&
        actionAllowed &&
        alertOnHighLatency &&
        probe.latencyMs > latencyThresholdMs
      ) {
        try {
          const alreadySent = await redis.get(latencyAlertKey);
          if (!alreadySent) {
            await sendTelegramAlert({
              url: server.url,
              status: 'info',
              ownerEmail: server.ownerEmail,
              latencyMs: probe.latencyMs,
              title: `⚠️ <b>HIGH LATENCY ALERT (${server.name})</b>`,
              reason: `Response latency ${probe.latencyMs}ms exceeded threshold ${latencyThresholdMs}ms (TTFB: ${probe.ttfbMs}ms)`,
              chatId: surgeConfig?.telegramChatId,
            });
            await redis.set(latencyAlertKey, 'true', 'EX', 7200);
            latencyAlertDispatched = true;
          }
        } catch (latErr) {
          console.warn(`High latency alert failed for ${monitorId}:`, latErr);
        }
      } else if (probe.status === 'up' && probe.latencyMs <= latencyThresholdMs) {
        await redis.del(latencyAlertKey).catch(() => {});
      }

      // 3. SSL Expiry Alert (zero extra network overhead using Blackbox TLS metric)
      const alertOnSslExpiry = surgeConfig?.alertOnSslExpiry ?? true;
      const sslThresholdDays = Number(surgeConfig?.sslExpiryAlertDays || 14);
      const sslExpiryEpoch = probe.blackboxRawMetrics?.probe_ssl_earliest_cert_expiry;
      let sslAlertDispatched = false;
      if (
        telegramEnabled &&
        actionAllowed &&
        alertOnSslExpiry &&
        typeof sslExpiryEpoch === 'number' &&
        sslExpiryEpoch > 0
      ) {
        const daysRemaining = Math.floor((sslExpiryEpoch * 1000 - Date.now()) / 86_400_000);
        if (daysRemaining <= sslThresholdDays) {
          try {
            const alreadySent = await redis.get(sslAlertKey);
            if (!alreadySent) {
              await sendTelegramAlert({
                url: server.url,
                status: daysRemaining <= 0 ? 'down' : 'info',
                ownerEmail: server.ownerEmail,
                title: `🔒 <b>SSL CERTIFICATE EXPIRING (${server.name})</b>`,
                reason:
                  daysRemaining <= 0
                    ? 'TLS certificate has expired!'
                    : `TLS certificate expires in ${daysRemaining} day(s) (threshold: ${sslThresholdDays}d). Renew immediately.`,
                chatId: surgeConfig?.telegramChatId,
              });
              await redis.set(sslAlertKey, 'true', 'EX', 86400);
              sslAlertDispatched = true;
            }
          } catch (sslErr) {
            console.warn(`SSL expiry alert failed for ${monitorId}:`, sslErr);
          }
        }
      }

      checkedCount++;
      return {
        id: monitorId,
        name: server.name,
        url: server.url,
        status: probe.status,
        latency: probe.latencyMs,
        ttfbMs: probe.ttfbMs,
        source: probe.source,
        mode,
        actionAllowed,
        actionReason,
        latencyAlertDispatched,
        sslAlertDispatched,
        checked: true,
      };
    };

    const BATCH_SIZE = 5;
    for (let i = 0; i < servers.length; i += BATCH_SIZE) {
      const batch = servers.slice(i, i + BATCH_SIZE);
      const settled = await Promise.allSettled(batch.map(processServer));
      for (const item of settled) {
        if (item.status === 'fulfilled') {
          results.push(item.value);
        } else {
          console.error('Monitor check error:', item.reason);
        }
      }
    }

    return NextResponse.json({
      success: true,
      targetsChecked: checkedCount,
      targetsSkipped: skippedCount,
      results,
    });
  } catch (error) {
    console.error('Watchtower Error:', error);
    return NextResponse.json({ error: 'Watchtower execution failed' }, { status: 500 });
  } finally {
    if (lockAcquired) {
      await redis.del(lockKey).catch(() => {});
    }
  }
}
