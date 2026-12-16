import { invoke } from "@tauri-apps/api/core";
import { platform } from "../platform";
import { toast } from "../ui/toast";
import type { Values } from "./scene-state";

export interface Snapshot {
  version: 1;
  values: Values;
  selected: string[];
  expanded: string[];
  scroll: number;
  position: number[];
  quaternion: number[];
  target: number[];
  parallel: boolean;
}

async function request(path: string, action: string, data?: string) {
  const canonical = await platform.canonicalPath(path);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  const key = Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("");
  return invoke<string | null>("sculta_view_state", { key, action, data });
}

export async function loadView(path: string): Promise<Snapshot | undefined> {
  const text = await request(path, "load");
  if (!text) return;
  const v = JSON.parse(text) as Snapshot;
  const numeric = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
  if (
    v.version !== 1 ||
    !numeric(v.position, 3) ||
    !numeric(v.target, 3) ||
    !numeric(v.quaternion, 4) ||
    !Array.isArray(v.selected) ||
    !Array.isArray(v.expanded) ||
    !Number.isFinite(v.scroll) ||
    !v.values ||
    typeof v.values !== "object"
  )
    return;
  for (const x of Object.values(v.values)) {
    if (
      !x ||
      typeof x !== "object" ||
      (x.transform && !numeric(x.transform, 16)) ||
      (x.color != null && !/^#[0-9a-f]{6}$/i.test(x.color)) ||
      [x.opacity, x.roughness, x.metalness].some((n) => n != null && (!Number.isFinite(n) || n < 0 || n > 1))
    )
      return;
  }
  return v;
}

export async function saveView(path: string, view?: Snapshot) {
  if (!view && !(await platform.confirmDanger("이 파일에 저장된 뷰어 상태를 삭제할까요?", "삭제"))) return;
  await request(path, view ? "save" : "delete", JSON.stringify(view));
  toast(view ? "뷰어 상태를 저장했습니다" : "저장한 뷰어 상태를 삭제했습니다");
}
