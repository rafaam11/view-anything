import { Quaternion, Vector3 } from "three";
import type { ViewTools } from "../three/core/view-tools";
import { DISPLAY_MODES, DISPLAY_MODE_LABELS } from "../three/core/display-modes";
import type { Stage } from "../three/core/stage";
import { iconButton } from "../ui/icons";
import { button, el } from "./ui";

export function sceneNavigation(stage: Stage, model: HTMLElement, tools: ViewTools) {
  const { canvas, camera, controls } = stage;
  const menu = el("div", "sc-nav");
  const nav = el("select");
  nav.setAttribute("aria-label", "카메라 조작");
  nav.title = "Alt + 드래그 회전 · 가운데 버튼 이동 · 오른쪽 버튼 + WASD 비행";
  for (const mode of ["Unity", "Arcball", "Fly"]) nav.add(new Option(mode));
  const grid = button("격자", () => {
    const on = grid.getAttribute("aria-pressed") !== "true";
    grid.setAttribute("aria-pressed", String(on));
    stage.setGridVisible(on);
  });
  grid.setAttribute("aria-pressed", "true");
  const shading = el("select");
  shading.setAttribute("aria-label", "표시 모드");
  for (const mode of DISPLAY_MODES) shading.add(new Option(DISPLAY_MODE_LABELS[mode], mode));
  shading.onchange = () => {
    tools.setMode(DISPLAY_MODES[shading.selectedIndex]);
    canvas.focus();
  };
  menu.append(
    shading,
    grid,
    button("맞춤", () => stage.fitAll(), "전체 맞춤"),
    nav,
  );
  const widget = el("div", "sc-axis");
  const parallel = button(
    "Persp",
    () => {
      stage.setParallel(stage.viewCamera === camera);
    },
    "원근 / 직교 전환",
  );
  const cube = iconButton("원근 / 직교 전환", "viewCube");
  cube.onclick = () => parallel.click();
  widget.append(cube, parallel);
  parallel.className += " sc-projection";
  const axes = ["X", "Y", "Z", "−X", "−Y", "−Z"].map((label, i) => {
    const axis = new Vector3().setComponent(i % 3, i < 3 ? 1 : -1).transformDirection(stage.displayToWorld);
    const node = button(label, () => {
      const target = controls.target.clone(),
        distance = camera.position.distanceTo(target);
      stage.setView((["right", "back", "top", "left", "front", "bottom"] as const)[i]);
      camera.position.sub(controls.target).normalize().multiplyScalar(distance).add(target);
      controls.target.copy(target);
      controls.update();
      stage.cameraMoved();
    });
    node.dataset.axis = String(i % 3);
    const stem = el("span", "sc-axis-line");
    stem.dataset.axis = String(i % 3);
    widget.append(stem, node);
    return { node, axis, stem };
  });
  model.append(menu, widget);
  type Gesture = "orbit" | "pan" | "zoom" | "look";
  let drag: { id: number; x: number; y: number; mode: Gesture } | undefined;
  let frame = 0,
    last = 0;
  const keys = new Set<string>();
  const clear = () => {
    drag = undefined;
    keys.clear();
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const update = () => {
    clear();
    controls.setMode(nav.value === "Fly" ? "fly" : "arcball");
    controls.enabled = nav.value !== "Unity";
  };
  nav.onchange = () => {
    update();
    canvas.focus();
  };
  update();
  const distance = () => Math.max(0.0001, camera.position.distanceTo(controls.target));
  function zoom(amount: number) {
    const d = Math.min(1e10, Math.max(0.0001, distance() * Math.exp(amount)));
    camera.position.copy(controls.target).addScaledVector(camera.getWorldDirection(new Vector3()), -d);
    stage.cameraMoved();
  }
  function rotate(dx: number, dy: number, look: boolean) {
    const d = distance();
    const yaw = new Quaternion().setFromAxisAngle(camera.up, -dx * 0.006);
    camera.quaternion.premultiply(yaw);
    camera.rotateX(-dy * 0.006);
    const forward = camera.getWorldDirection(new Vector3());
    if (look) controls.target.copy(camera.position).addScaledVector(forward, d);
    else camera.position.copy(controls.target).addScaledVector(forward, -d);
    stage.cameraMoved();
  }
  const start = (e: PointerEvent, mode: Gesture) => {
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, mode };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.stopImmediatePropagation();
    e.preventDefault();
  };
  canvas.addEventListener(
    "pointerdown",
    (e) => {
      canvas.focus({ preventScroll: true });
      if (nav.value !== "Unity") return;
      if (e.button === 1) start(e, "pan");
      else if (e.button === 2) start(e, e.altKey ? "zoom" : "look");
      else if (e.altKey) start(e, "orbit");
    },
    true,
  );
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (nav.value !== "Unity") return;
      e.preventDefault();
      zoom(Math.sign(e.deltaY) * 0.12);
    },
    { passive: false },
  );
  canvas.oncontextmenu = (e) => e.preventDefault();
  widget.onpointerdown = (e) => {
    if (e.target === widget) start(e, "orbit");
  };
  window.addEventListener(
    "pointermove",
    (e) => {
      if (!drag || e.pointerId !== drag.id) return;
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (drag.mode === "pan") {
        const v = new Vector3(-dx, dy, 0)
          .applyQuaternion(camera.quaternion)
          .multiplyScalar((distance() * 2 * Math.tan((camera.fov * Math.PI) / 360)) / canvas.clientHeight);
        camera.position.add(v);
        controls.target.add(v);
        stage.cameraMoved();
      } else if (drag.mode === "zoom") zoom((dy - dx) * 0.008);
      else rotate(dx, dy, drag.mode === "look");
    },
    true,
  );
  for (const event of ["pointerup", "pointercancel", "blur"]) window.addEventListener(event, clear, event !== "blur");
  function fly(now: number) {
    frame = 0;
    if (drag?.mode !== "look" || !keys.size || document.activeElement !== canvas) return;
    const down = (code: string) => Number(keys.has("Key" + code));
    const v = new Vector3(down("D") - down("A"), down("E") - down("Q"), down("S") - down("W"));
    v.normalize()
      .applyQuaternion(camera.quaternion)
      .multiplyScalar(
        distance() * Math.min(0.05, (now - last) / 1000) * (keys.has("ShiftLeft") || keys.has("ShiftRight") ? 4 : 1),
      );
    last = now;
    camera.position.add(v);
    controls.target.add(v);
    stage.cameraMoved();
    frame = requestAnimationFrame(fly);
  }
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        drag?.mode !== "look" ||
        e.target !== canvas ||
        e.isComposing ||
        e.ctrlKey ||
        !/^(Key[WASDQE]|ShiftLeft|ShiftRight)$/.test(e.code)
      )
        return;
      e.preventDefault();
      e.stopImmediatePropagation();
      keys.add(e.code);
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(fly);
      }
    },
    true,
  );
  window.addEventListener("keyup", (e) => keys.delete(e.code));
  return {
    paint() {
      shading.value = tools.displayMode;
      const inverse = camera.quaternion.clone().invert();
      for (const { node, axis, stem } of axes) {
        const p = axis.clone().applyQuaternion(inverse);
        node.style.transform = "translate(" + Math.round(p.x * 34) + "px," + Math.round(-p.y * 34) + "px)";
        stem.style.width = Math.max(0, 34 * Math.hypot(p.x, p.y) - 10) + "px";
        stem.style.transform = "rotate(" + Math.atan2(-p.y, p.x) + "rad)";
        stem.style.opacity = p.z < 0 ? ".35" : ".85";
        node.style.zIndex = String(Math.round(5 + p.z * 4));
        node.style.opacity = p.z < -0.95 ? "0" : p.z < 0 ? ".65" : "1";
        node.style.pointerEvents = Math.abs(p.z) > 0.98 ? "none" : "auto";
      }
      parallel.textContent = stage.viewCamera === camera ? "Persp" : "Ortho";
    },
  };
}
