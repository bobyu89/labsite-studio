import test from "node:test";
import assert from "node:assert/strict";
import { fakeEnv } from "./cloud-fakes.js";
import { runMaintenance, maintenanceKeys, maintenanceView } from "../cloud/src/maintenance.js";
import { getSettings } from "../cloud/src/repo.js";
import { backupAdminView } from "../cloud/src/github.js";
import worker from "../cloud/src/api.js";

test("an interrupted hourly job is visible, failures do not stop the backup and no private log is kept", async (t) => {
  const env = fakeEnv();
  const calls = [];
  const spy = t.mock.method(console, "error", () => {});
  await runMaintenance(env, true, {
    release: async () => {
      const values = await getSettings(env, maintenanceKeys);
      assert.equal(maintenanceView(values, 3_600_001).hourly.late, true);
      calls.push("release");
      throw new Error("privateToken");
    },
    platform: async () => [{site:"privateSlug",error:"privateName"}],
    backup: async () => { calls.push("backup"); return [["privateRepo","error"]]; },
  }, () => 0);
  assert.deepEqual(calls, ["release","backup"]);
  const view = (await backupAdminView(env)).maintenance;
  assert.deepEqual(view.hourly.failures, ["release","platform","backup"]);
  assert.equal(view.release,null);
  assert.doesNotMatch(JSON.stringify([spy.mock.calls,view]),/private/);
});

test("an older completion cannot replace a more recent status, and the short trigger runs independently", async () => {
  const env = fakeEnv();
  const at = Date.now();
  await runMaintenance(env, true, {
    backup: async () => {
      await runMaintenance(env, true, {backup: async () => []}, () => at + 1);
      return [["site","error"]];
    },
  }, () => at);
  let scheduled;
  worker.scheduled({cron:"*/10 * * * *"},env,{waitUntil(promise){scheduled=promise;}});
  await scheduled;
  const view = (await backupAdminView(env)).maintenance;
  assert.equal(view.hourly.startedAt,at+1);
  assert.deepEqual(view.hourly.failures,[]);
  assert.ok(view.release.finishedAt);
  assert.equal(view.release.late,false);
});
