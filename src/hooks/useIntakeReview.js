import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { taipeiDate } from "../site/admissions.js";
import { intakeReminder, shiftDay } from "../site/intakeReview.js";

// Share one clock between all cards on the dashboard. Check the calendar
// again when a suspended phone or a tab restored from history wakes up.
const listeners = new Set();
let timer;
function tick() {
  clearTimeout(timer);
  const midnight = Date.parse(shiftDay(taipeiDate(), 1) + "T00:00:00+08:00");
  timer = setTimeout(tick, Math.max(1000, midnight - Date.now() + 20));
  for (const update of listeners) update();
}

function subscribe(update) {
  listeners.add(update);
  if (listeners.size === 1) {
    tick();
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
  }
  return () => {
    listeners.delete(update);
    if (listeners.size) return;
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", tick);
    window.removeEventListener("pageshow", tick);
  };
}

export function useTaipeiDate() {
  return useSyncExternalStore(subscribe, taipeiDate, taipeiDate);
}

// The result is scoped to the site and the saved public version, never to the
// current editor page. A response from a previously open site is discarded.
export function useIntakeReview(api, site, pauseRefresh = false) {
  const today = useTaipeiDate();
  const [attempt, retry] = useState(0);
  const [state, set] = useState(null);
  const reload = useCallback(() => retry((v) => v + 1), []);
  const id = site?.id;
  const key = site?.published && JSON.stringify([id, site.published, site.role, attempt]);
  useEffect(() => {
    if (!key) return;
    let open = true;
    api.intakeStatus(id)
      .then((data) => { if (open) set({ key, data }); })
      .catch((e) => { if (open) set({ key, error: e.message }); });
    return () => { open = false; };
  }, [api, id, key]);

  // Another teacher may have acted while this tab was away. Keep an open
  // form intact, though. Its pinned version is checked again on submission.
  useEffect(() => {
    if (!key || pauseRefresh) return;
    const refresh = () => { if (document.visibilityState === "visible") reload(); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [key, pauseRefresh, reload]);

  if (!id) return null;
  if (!key) return { today, data: { published: null }, reload };
  const current = state?.key === key ? state : null;
  const data = current?.data;
  const confirm = async (input) => {
    const { review } = await api.confirmIntake(id, { ...input, published: data.published, previous: data.review?.id ?? null });
    set((s) => s?.key === key ? { key, data: { ...s.data, review } } : s);
    return review;
  };
  return { data, today, siteUrl: site.url, error: current?.error, reload, loading: !current,
    save: site.role === "editor" ? confirm : null, notice: intakeReminder(data?.live, data?.review, today) };
}
