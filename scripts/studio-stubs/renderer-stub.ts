// Stands in for the studio's CanvasKit renderer (src/view/canvaskit-renderer.ts) in the app's studio
// build (vite.studio.config.ts): CanvasKit and its wasm are not shipped. The studio only loads the
// renderer when asked for the CanvasKit backend; it then gets this error and keeps its default one.
const UNAVAILABLE = "renderer is not available in this build";

export class CanvasKitLayerRenderer {
  static create(..._args: unknown[]): Promise<CanvasKitLayerRenderer> {
    throw new Error(UNAVAILABLE);
  }

  constructor() {
    throw new Error(UNAVAILABLE);
  }
}
