// Path resolution for the LED Wall setup app (native Windows paths).
// Env test overrides mirror the old bash installer:
//   LED_OBS_APPDATA, LED_USERPROFILE, LED_DESKTOP, LED_REPO,
//   LED_SKIP_SHORTCUTS=1, LED_ASSUME_OBS_CLOSED=1, LED_SKIP_NOVA_CHECK=1
import { join } from "node:path";

export const PROFILE_NAME = "LED_Wall_2304x512";
export const COLL_NAME = "LED_18x2_2304x512_RGB_v3_Master";
export const LED_REPO_DEFAULT = "beznet22/led-l2-protocols";

export interface SetupPaths {
  root: string;
  userProfile: string;
  obsAppdata: string;
  localAppdata: string;
  desktop: string;
  payload: string;
  backups: string;
  obsBasic: string;
  profileDir: string;
  collFile: string;
  repo: string;
}

export function resolvePaths(root: string, env: NodeJS.ProcessEnv = process.env): SetupPaths {
  const userProfile = env.LED_USERPROFILE ?? env.USERPROFILE ?? env.HOME ?? "";
  const obsAppdata =
    env.LED_OBS_APPDATA ?? (env.APPDATA ? join(env.APPDATA, "obs-studio") : join(userProfile, "AppData", "Roaming", "obs-studio"));
  const localAppdata = env.LOCALAPPDATA ?? join(userProfile, "AppData", "Local");
  const obsBasic = join(obsAppdata, "basic");
  return {
    root,
    userProfile,
    obsAppdata,
    localAppdata,
    desktop: env.LED_DESKTOP ?? join(userProfile, "Desktop"),
    payload: join(localAppdata, "LEDWall"),
    backups: join(userProfile, "led-obs-backups"),
    obsBasic,
    profileDir: join(obsBasic, "profiles", PROFILE_NAME),
    collFile: join(obsBasic, "scenes", `${COLL_NAME}.json`),
    repo: env.LED_REPO ?? LED_REPO_DEFAULT,
  };
}
