// Same-account RPC. Only fixed outcomes and counters cross the binding.
// Keeping this optional allows independent deployments of the two Workers.
import { getSettings } from "./repo.js";

export async function reportSiteResult(env, siteId, source, state, counts = {}, pending = 0, expectedEmail) {
  if (!env.LAB_PLATFORM?.reportSync) return false;
  let timer;
  try {
    const key="platform:"+siteId;
    // The former teacher gets one final disconnection receipt only after the link change commits.
    const email=source==="unlinked" ? expectedEmail : (await getSettings(env,[key]))[key];
    if (!email || (expectedEmail && email!==expectedEmail)) return false;
    const receipt = {site_id:siteId,source,state,added:counts.added||0,updated:counts.updated||0,removed:counts.removed||0,pending};
    return (await Promise.race([
      env.LAB_PLATFORM.reportSync(email,receipt),
      new Promise((resolve)=>{timer=setTimeout(()=>resolve(false),2000)}),
    ]))===true;
  } catch {
    console.error("LabSite: unable to record connection status");
    return false;
  } finally {
    clearTimeout(timer);
  }
}
