// The app's extension of the studio. It is bundled into the studio (alias `@va-studio-ext` in
// vite.studio.config.ts) and runs inside the studio iframe, never in the app: app code must not
// import this file. It may import only from this folder and src/ui/strings.ts, and reaches the
// studio only through the deps it is given.
import { VA_EXT_MARKER, type VaDeps } from "./contract";

/** Called once by the studio's main.ts at startup (vendor patch 03). */
export function installVa(_deps: VaDeps): void {
  document.documentElement.dataset.vaExt = VA_EXT_MARKER;
}
