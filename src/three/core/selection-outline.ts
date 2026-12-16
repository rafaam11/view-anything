import {
  Color,
  DoubleSide,
  Mesh,
  MeshBasicMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type Plane,
} from "three";
import type { Stage } from "./stage";

/** Render only selected silhouettes. Proxies share geometry, never materials or visibility. */
export class SelectionOutline {
  private mask = new WebGLRenderTarget(1, 1);
  private scene = new Scene();
  private camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private white = new MeshBasicMaterial({ side: DoubleSide });
  private sources: Mesh[] = [];
  private quad = new Mesh(
    new PlaneGeometry(2, 2),
    new ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        mask: { value: this.mask.texture },
        delta: { value: new Vector2() },
        tint: {
          value: new Color(getComputedStyle(document.documentElement).getPropertyValue("--scene-selection").trim()),
        },
      },
      vertexShader: "varying vec2 v; void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}",
      fragmentShader: `
      uniform sampler2D mask;
      uniform vec2 delta;
      uniform vec3 tint;
      varying vec2 v;
      void main(){
        float c=texture2D(mask,v).r;
        float edge=0.;
        for(int i=0;i<12;i++){
          float a=float(i)*0.5235988;
          vec2 d=vec2(cos(a),sin(a))*delta;
          edge=max(edge,abs(texture2D(mask,v+d).r-c));
        }
        gl_FragColor=vec4(tint,edge);
        #include <colorspace_fragment>
      }`,
    }),
  );

  constructor(planes: Plane[]) {
    this.white.clippingPlanes = planes;
    this.scene.background = new Color(0);
    this.quad.frustumCulled = false;
  }

  select(meshes: Mesh[]) {
    this.sources = meshes;
    this.scene.clear();
    for (const mesh of meshes) {
      const proxy = new Mesh(mesh.geometry, this.white);
      proxy.matrixAutoUpdate = false;
      this.scene.add(proxy);
    }
  }

  draw(stage: Stage) {
    if (!this.sources.length) return;
    this.sources.forEach((mesh, i) => this.scene.children[i].matrix.copy(mesh.matrixWorld));
    const { renderer, canvas } = stage;
    this.mask.setSize(canvas.width, canvas.height);
    this.quad.material.uniforms.delta.value.set(1.35 / canvas.clientWidth, 1.35 / canvas.clientHeight);
    const clear = renderer.autoClear;
    const target = renderer.getRenderTarget();
    try {
      renderer.setRenderTarget(this.mask);
      renderer.render(this.scene, stage.viewCamera);
      renderer.setRenderTarget(target);
      renderer.autoClear = false;
      renderer.render(this.quad, this.camera);
    } finally {
      renderer.setRenderTarget(target);
      renderer.autoClear = clear;
    }
  }

  dispose() {
    this.select([]);
    this.white.dispose();
    this.quad.geometry.dispose();
    this.quad.material.dispose();
    this.mask.dispose();
  }
}
