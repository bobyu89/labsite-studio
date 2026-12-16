// Keep one lightweight heartbeat per scheduled trigger. No names, titles, secrets or provider responses.
const key = (hourly) => hourly ? "maintenance:hourly" : "maintenance:release";

async function remember(env, hourly, value) {
  try {
    await env.DB.prepare(
      "INSERT INTO settings(key,value,updated_at,updated_by) VALUES(?,?,?,?) " +
      "ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at " +
      "WHERE settings.updated_at<=excluded.updated_at",
    ).bind(key(hourly), JSON.stringify(value), value.startedAt, "排程").run();
  } catch {
    // Still do the scheduled work if D1 could not record the heartbeat.
    console.error("LabSite could not record a scheduled run");
  }
}

function failed(result) {
  return Array.isArray(result) && result.some((row) =>
    Array.isArray(row) ? row[1] === "error" : !!row?.error || row?.status === "error");
}

/** Run in order so backup sees the final draft. Keep failures independent. */
export async function runMaintenance(env, hourly, jobs, clock = Date.now) {
  const report = { startedAt: clock(), finishedAt: null, failures: [] };
  await remember(env, hourly, report);
  for (const [name, run] of Object.entries(jobs)) {
    try {
      if (failed(await run(env))) report.failures.push(name);
    } catch {
      report.failures.push(name);
      console.error("LabSite scheduled job failed", name);
    }
  }
  report.finishedAt = clock();
  await remember(env, hourly, report);
  return report;
}

export const maintenanceKeys = [key(true), key(false)];

function summary(value, now, interval) {
  if (!value) return null;
  try {
    const { startedAt, finishedAt, failures } = JSON.parse(value);
    if (!Number.isFinite(startedAt) || !Array.isArray(failures)) return null;
    return {
      startedAt, finishedAt: Number.isFinite(finishedAt) ? finishedAt : null,
      failures: failures.filter((v) => /^(release|sheets|patches|papers|platform|forms|backup)$/.test(v)),
      late: now - startedAt > (finishedAt ? 2 * interval : interval) * 60_000,
    };
  } catch {
    return null;
  }
}

export function maintenanceView(values, now = Date.now()) {
  return { hourly: summary(values[key(true)], now, 60), release: summary(values[key(false)], now, 10) };
}
