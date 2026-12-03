// 研究室檔案 (src/site/labProfile.js): the lab in its own words, read by
// every AI request about a site.
import { getSettings } from "./repo.js";
import { cleanProfile, profileText } from "../../src/site/labProfile.js";
import { packById } from "../../src/site/stylePacks.js";

export const labProfile = async (env, siteId) => {
  const raw = (await getSettings(env, ["lab:" + siteId]))["lab:" + siteId];
  try {
    return cleanProfile(JSON.parse(raw || "{}"));
  } catch {
    return {};
  }
};
export const labText = async (env, site) => {
  const profile = await labProfile(env, site.id);
  return profileText(profile, { name: site.name, packName: packById(profile.pack)?.name });
};
