import "./viewer.css";
import { platform } from "../platform";
import { registerUpdateGuard } from "../update/guard";
import type { Viewer } from "../registry";
import { equalBytes } from "../data/document";
import { documentBar } from "../ui/chrome";
import { iconButton, menuButton, textButton } from "../ui/icons";
import { toast } from "../ui/toast";
import { DISCARD, DISCARD_CLOSE, errorMessage } from "../ui/strings";
import { isFullscreen, toggleFullscreen } from "../fullscreen";
import { dragRect, fitRect, hitTest, toImagePoint, type CropDrag, type Handle, type Point, type Rect } from "./crop";
import { ImageHistory, transformImage, type ImageState } from "./history";
import { describeImage, imageFormat } from "./info";
import { compareNames } from "./order";
import { Preloader } from "./preload";

const MAX_BYTES = 100 * 1024 * 1024, MAX_PIXELS = 50_000_000;
/** Neighbours are read ahead only up to this size, so a folder of huge scans never fills memory. */
const PRELOAD_BYTES = 20 * 1024 * 1024;
/** A file read and decoded, ready to show. */
interface Loaded { path: string; url: string; image: HTMLImageElement; bytes: Uint8Array<ArrayBuffer> }
const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];
/** On-screen grab distance around crop edges, and the movement below which a press is only a click. */
const GRAB_PX = 6, DRAG_PX = 3;
/** Sharp pixels from this zoom up; photos look broken if nearest-neighbour starts at 200-300%. */
const PIXEL_SCALE = 4;
const CROP_CURSOR: Record<CropDrag, string> = { new:"crosshair", move:"move", n:"ns-resize", s:"ns-resize", e:"ew-resize", w:"ew-resize", ne:"nesw-resize", sw:"nesw-resize", nw:"nwse-resize", se:"nwse-resize" };
/** Set once the click hint has been shown on this PC. */
const HINT_KEY = "va.image.hint.v1";
const nameOf = (p: string) => p.split(/[\\/]/).pop() ?? p;
const pathKey = (p: string) => { const normalized = p.replace(/\\/g, "/"); return /^(?:[a-z]:|\/\/)/i.test(normalized) ? normalized.toLowerCase() : normalized; };

const viewer: Viewer = {
  async mount(el, initial) {
    let path = initial, files: string[] = [], available: string[] = [], listed = false, url = "", dirty = false, edited = false, approved = false, busy = true, scale = 1, editing = false, fitted = true;
    let original: HTMLImageElement | null = null, known = new Uint8Array();
    let history: ImageHistory | null = null;
    const root = document.createElement("div"); root.className = "image-root va-viewer";
    const bar = document.createElement("header"); bar.className = "image-bar";
    const title = document.createElement("strong"); title.className = "image-name";
    const status = document.createElement("span"); status.setAttribute("role", "status");
    const prev = iconButton("이전 이미지", "previous", "ArrowLeft"), next = iconButton("다음 이미지", "next", "ArrowRight");
    const zoomOut = iconButton("축소", "minus"), zoomIn = iconButton("확대", "plus"), fit = iconButton("화면에 맞춤", "fit", "Ctrl+0");
    const rotate = iconButton("오른쪽으로 회전", "rotate"), rotateLeft = iconButton("왼쪽으로 회전", "rotate-left"), flip = iconButton("좌우 반전", "flip"), flipVertical = iconButton("상하 반전", "flip-vertical"), cropToggle = iconButton("자르기", "crop");
    const copy = iconButton("이미지 복사", "copy", "Ctrl+C"), toggle = iconButton("이미지 편집", "edit"), save = menuButton("PNG로 저장…", "Ctrl+S"), crop = textButton("자르기 적용", "primary");
    const undo = iconButton("실행 취소", "undo", "Ctrl+Z"), redo = iconButton("다시 실행", "redo", "Ctrl+Y");
    const position = document.createElement("span"); position.className = "image-position";
    // Drag to any image of the folder; the number follows while dragging and the image opens on release.
    const seek = document.createElement("input"); seek.type = "range"; seek.className = "image-seek"; seek.min = "1"; seek.setAttribute("aria-label", "이미지 위치");
    let seeking = false, opening = false;
    const seekDone = () => { seeking = opening = false; refresh(); };
    seek.oninput = () => { seeking = true; position.textContent = `${seek.value} / ${available.length}`; };
    seek.onchange = () => { opening = true; void navigate(available[Number(seek.value) - 1] ?? path).catch(report).finally(seekDone); };
    // Dropped back where it started: no change event follows, so the release itself ends the drag.
    window.addEventListener("pointerup", () => { if (seeking) setTimeout(() => { if (seeking && !opening) seekDone(); }); });
    const zoomLabel = document.createElement("span"); zoomLabel.className = "image-zoom";
    const coords = document.createElement("div"); coords.className = "image-coords va-search"; coords.hidden = true;
    const inputs = ["X", "Y", "너비", "높이"].map(label => {
      const wrap = document.createElement("label"); wrap.textContent = label + " ";
      const input = document.createElement("input"); input.type = "number"; input.min = "0"; input.value = "0";
      wrap.append(input); coords.append(wrap); return input;
    });
    const cancelCrop = textButton("취소"); cancelCrop.onclick = () => setCropping(false); coords.append(crop, cancelCrop);
    const area = document.createElement("div"); area.className = "image-area";
    const image = document.createElement("img"); image.alt = "이미지";
    let canvas = document.createElement("canvas"); canvas.hidden = true;
    // The frame shrinks to the shown image, so the percent-positioned crop overlay needs no zoom math.
    const cropLayer = document.createElement("div"); cropLayer.className = "image-crop"; cropLayer.hidden = true;
    const cropShade = document.createElement("div"); cropShade.className = "image-crop-shade";
    const cropBox = document.createElement("div"); cropBox.className = "image-crop-box";
    for (const handle of HANDLES) { const s = document.createElement("span"); s.className = handle; cropBox.append(s); }
    cropLayer.append(cropShade, cropBox);
    const frame = document.createElement("div"); frame.className = "image-frame"; frame.append(image, canvas, cropLayer);
    const surface = document.createElement("div"); surface.className = "image-surface"; surface.append(frame); area.append(surface);
    const thumbs = document.createElement("nav"); thumbs.className = "image-thumbs"; thumbs.setAttribute("aria-label", "같은 폴더 이미지");
    thumbs.hidden = true; status.className = "va-status";
    const info = document.createElement("span"); info.className = "va-status image-info";
    const meta = document.createElement("span"); meta.className = "image-meta"; meta.append(title, info);
    // Idle views show the image alone; one click on it slides the controls in over the bottom edge (docked while editing).
    const controls = document.createElement("div"); controls.className = "image-controls va-osd"; controls.append(thumbs, coords, status, bar);
    const seekRow = document.createElement("div"); seekRow.className = "image-seek-row"; seekRow.append(seek, position);
    const tools = document.createElement("div"); tools.className = "image-tools"; tools.append(zoomOut, zoomLabel, zoomIn, fit, copy, undo, redo, rotateLeft, rotate, flip, flipVertical, cropToggle, toggle, meta);
    const center = document.createElement("div"); center.className = "image-center"; center.append(seekRow, tools);
    prev.classList.add("image-nav"); next.classList.add("image-nav");
    let shown = false, lastNote = "";
    const setControls = (on: boolean) => {
      shown = on; root.classList.toggle("controls-shown", on);
      if (!on) { menus.close(); if (controls.contains(document.activeElement)) (document.activeElement as HTMLElement).blur(); }
    };
    const note = (text: string) => { status.textContent = text; if (text && text !== lastNote) setControls(true); lastNote = text; };
    const actual = textButton("원본 크기 (100%)"); actual.onclick = () => setZoom(1);
    const copyPathItem = menuButton("파일 경로 복사", "Ctrl+Shift+C"); copyPathItem.onclick = () => { menus.close(); copyPath(); };
    const menus = documentBar(bar, { files:[save, copyPathItem], controls:[center, prev, next], view:[
      { label:"화면에 맞춤", shortcut:"Ctrl+0", run:() => fit.click() }, { label:"원본 크기 (100%)", run:() => actual.click() },
      { label:"썸네일", checked:() => !thumbs.hidden, run:() => { thumbs.hidden = !thumbs.hidden; renderThumbs(); applyScale(); } },
      { label:"전체 화면", shortcut:"F11", checked:isFullscreen, run:() => { void toggleFullscreen().catch(report); } },
      { label:"목록 새로고침", shortcut:"F5", run:() => { void refreshSources(true); }, disabled:() => busy },
    ] });
    root.append(area, controls); el.replaceChildren(root);
    const report = (e: unknown) => { void platform.alert(errorMessage(e)).catch(() => {}); };
    const copyPath = () => { void platform.copyText(path).then(() => { toast("파일 경로를 복사했습니다"); }).catch(report); };
    // The number inputs are the single source of the crop rectangle; drags write into them.
    let cropDrag: { kind:CropDrag; start:Point; rect:Rect; x:number; y:number; moved:boolean } | null = null;
    const cropSize = () => ({ width: history?.state.width ?? 1, height: history?.state.height ?? 1 });
    const readCrop = (): Rect => { const [x, y, width, height] = inputs.map(i => Number(i.value)); return { x, y, width, height }; };
    const paintCrop = () => {
      const { width, height } = cropSize(), r = fitRect(readCrop(), { width, height });
      const pct = (value: number, of: number) => `${value / of * 100}%`;
      const left = pct(r.x, width), top = pct(r.y, height), right = pct(r.x + r.width, width), bottom = pct(r.y + r.height, height);
      cropBox.style.left = left; cropBox.style.top = top; cropBox.style.width = pct(r.width, width); cropBox.style.height = pct(r.height, height);
      cropShade.style.clipPath = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left} ${top}, ${right} ${top}, ${right} ${bottom}, ${left} ${bottom}, ${left} ${top})`;
    };
    const setCropRect = (rect: Rect) => {
      const { x, y, width, height } = fitRect(rect, cropSize());
      [x, y, width, height].forEach((value, i) => { inputs[i].value = String(value); }); paintCrop();
    };
    const setCropping = (on: boolean) => {
      coords.hidden = !on; cropLayer.hidden = !on; cropDrag = null; area.style.cursor = "";
      if (on) setCropRect({ x:0, y:0, ...cropSize() });
    };
    for (const input of inputs) { input.oninput = paintCrop; input.onchange = () => setCropRect(readCrop()); }
    /** What a pointer position means for the crop; null outside the image or when not cropping. */
    const cropHit = (e: MouseEvent) => {
      if (coords.hidden) return null;
      const box = (edited ? canvas : image).getBoundingClientRect(), size = cropSize();
      if (e.clientX < box.left - GRAB_PX || e.clientX > box.right + GRAB_PX || e.clientY < box.top - GRAB_PX || e.clientY > box.bottom + GRAB_PX) return null;
      const point = toImagePoint({ x:e.clientX, y:e.clientY }, box, size), rect = fitRect(readCrop(), size);
      return { point, rect, kind: hitTest(point, rect, size, GRAB_PX * size.width / (box.width || 1)) };
    };
    const refresh = () => {
      title.textContent = (dirty ? "● " : "") + nameOf(path); void platform.setWindowTitle(title.textContent).catch(() => {});
      const slot = available.findIndex(f => pathKey(f) === pathKey(path));
      // A refresh that lands during a drag must not pull the slider from under the pointer.
      if (!seeking) {
        position.textContent = listed ? `${slot < 0 ? "–" : slot + 1} / ${available.length}` : "";
        seek.max = String(Math.max(1, available.length)); seek.value = String(slot + 1); seek.disabled = available.length < 2; seek.setAttribute("aria-valuetext", position.textContent);
      }
      const index = files.findIndex(f => pathKey(f) === pathKey(path)); prev.disabled = busy || index <= 0; next.disabled = busy || index < 0 || index + 1 >= files.length;
      undo.hidden = redo.hidden = rotate.hidden = rotateLeft.hidden = flip.hidden = flipVertical.hidden = cropToggle.hidden = save.hidden = !editing;
      for (const b of [copy, rotate, rotateLeft, flip, flipVertical, cropToggle, toggle]) b.disabled = busy;
      undo.disabled = busy || !history?.previous; redo.disabled = busy || !history?.next;
      save.disabled = busy || !dirty;
      toggle.setAttribute("aria-pressed", String(editing)); root.classList.toggle("editing", editing); controls.classList.toggle("va-osd", !editing);
      info.textContent = history ? describeImage({ width:history.state.width, height:history.state.height, path, bytes:known.byteLength, edited }) : "";
      for (const b of thumbs.querySelectorAll<HTMLButtonElement>("button")) {
        b.disabled = busy; b.setAttribute("aria-current", String(pathKey(b.dataset.path!) === pathKey(path)));
      }
    };
    const applyScale = () => {
      const target = edited ? canvas : image, w = edited ? canvas.width : original?.naturalWidth ?? 0, h = edited ? canvas.height : original?.naturalHeight ?? 0;
      if (fitted && w && h) scale = Math.max(.01, Math.min(1, (area.clientWidth - 32) / w, (area.clientHeight - 32) / h));
      target.style.width = `${w * scale}px`;
      frame.classList.toggle("image-pixelated", scale >= PIXEL_SCALE && (edited || imageFormat(path) !== "SVG"));
      surface.style.width = `${Math.max(area.clientWidth, w * scale + 32)}px`; surface.style.height = `${Math.max(area.clientHeight, h * scale + 32)}px`;
      zoomLabel.textContent = `${Math.round(scale * 100)}%`;
    };
    const setZoom = (value: number, point?: { x:number; y:number }) => {
      const target = edited ? canvas : image, before = target.getBoundingClientRect(), rect = area.getBoundingClientRect();
      const x = point?.x ?? rect.left + area.clientWidth / 2, y = point?.y ?? rect.top + area.clientHeight / 2;
      const u = before.width ? Math.max(0, Math.min(1, (x-before.left)/before.width)) : .5;
      const v = before.height ? Math.max(0, Math.min(1, (y-before.top)/before.height)) : .5;
      fitted = false; scale = Math.max(.01, Math.min(16, value)); applyScale();
      const after = target.getBoundingClientRect(); area.scrollLeft += after.left + u*after.width - x; area.scrollTop += after.top + v*after.height - y;
    };
    const confirmLeave = async () => !busy && (approved || !dirty || await platform.confirmDiscard(DISCARD_CLOSE, "닫기"));
    const discard = async () => approved || !dirty || await platform.confirmDiscard(DISCARD);
    const readImage = async (target: string): Promise<Loaded> => {
      if (await platform.fileSize(target) > MAX_BYTES) throw new Error("이미지가 100 MiB를 초과합니다.");
      const bytes = await platform.readFileRaw(target);
      if (bytes.byteLength > MAX_BYTES) throw new Error("이미지가 100 MiB를 초과합니다.");
      const ext = target.split(".").pop()?.toLowerCase();
      const mime = ext === "svg" ? "image/svg+xml" : ext === "jpg" || ext === "jpeg" ? "image/jpeg" : `image/${ext}`;
      const nextUrl = URL.createObjectURL(new Blob([bytes], { type: mime }));
      const candidate = new Image(); candidate.src = nextUrl;
      try { await candidate.decode(); } catch (e) { URL.revokeObjectURL(nextUrl); throw e; }
      if (candidate.naturalWidth * candidate.naturalHeight > MAX_PIXELS) { URL.revokeObjectURL(nextUrl); throw new Error("이미지가 5천만 픽셀을 초과합니다."); }
      return { path: target, url: nextUrl, image: candidate, bytes: new Uint8Array(bytes) };
    };
    const preloader = new Preloader<Loaded>({
      read: async target => {
        const stamp = await platform.fileStat(target);
        if (stamp.len > PRELOAD_BYTES) throw new Error("too large to preload");
        return { value: await readImage(target), stamp };
      },
      stat: target => platform.fileStat(target), release: loaded => URL.revokeObjectURL(loaded.url), key: pathKey,
    });
    /** Read the neighbours ahead (next first); only once the folder list is known and the shown image is settled. */
    const preload = () => {
      const i = files.findIndex(f => pathKey(f) === pathKey(path)), near = i < 0 || !listed ? [] : [files[i + 1], files[i - 1]];
      preloader.want(near.filter(f => f && pathKey(f) !== pathKey(path) && available.some(a => pathKey(a) === pathKey(f))));
    };
    const load = async (target: string) => {
      // Reloading the shown file must see the disk, never a copy read earlier.
      const next = (pathKey(target) === pathKey(path) ? null : await preloader.take(target)) ?? await readImage(target), candidate = next.image, nextUrl = next.url;
      if (url) URL.revokeObjectURL(url);
      path = target; url = nextUrl; original = candidate; known = next.bytes; image.src = url; dirty = false; edited = false; scale = 1; note("");
      history = new ImageHistory(candidate.naturalWidth, candidate.naturalHeight); canvas.width = canvas.height = 0;
      fitted = true; setCropping(false); editing = false;
      canvas.hidden = true; image.hidden = false;
      syncNavigation(); refresh(); applyScale(); preload();
    };
    const navigate = async (target: string) => {
      if (busy || pathKey(target) === pathKey(path)) return; busy = true;
      refresh(); try { if (await discard()) await load(target); } finally { busy = false; refresh(); }
    };
    const renderState = (state: ImageState) => {
      const tmp = document.createElement("canvas"); tmp.width = state.width; tmp.height = state.height;
      const ctx = tmp.getContext("2d"); if (!ctx) throw new Error("이미지 편집 화면을 만들 수 없습니다.");
      ctx.setTransform(...state.matrix); ctx.drawImage(original!, 0, 0);
      frame.replaceChild(tmp, canvas); canvas.width = canvas.height = 0; canvas = tmp;
    };
    const showState = () => {
      dirty = history!.dirty; edited = !history!.original;
      image.hidden = edited; canvas.hidden = !edited; setCropping(false); note("");
      refresh(); applyScale();
    };
    const draw = (transform: "rotate" | "rotate-left" | "flip" | "flip-vertical" | "crop") => {
      if (!original || !history || busy || !editing) return;
      const [x, y, width, height] = inputs.map(i => Number(i.value));
      const state = transformImage(history.state, transform === "crop" ? { kind: "crop", x, y, width, height } : { kind: transform });
      renderState(state); history.commit(state); showState();
    };
    const stepHistory = (back: boolean) => {
      if (!history || !editing || busy) return;
      const state = back ? history.previous : history.next; if (!state) return;
      try { renderState(state); if (back) history.undo(); else history.redo(); showState(); } catch (e) { report(e); }
    };
    undo.onclick = () => stepHistory(true); redo.onclick = () => stepHistory(false);
    for (const [b, transform] of [[rotate, "rotate"], [rotateLeft, "rotate-left"], [flip, "flip"], [flipVertical, "flip-vertical"], [crop, "crop"]] as const) {
      b.onclick = () => { try { draw(transform); } catch (e) { report(e); } };
    }
    zoomIn.onclick = () => setZoom(scale * 1.25);
    zoomOut.onclick = () => setZoom(scale / 1.25);
    fit.onclick = () => { fitted = true; applyScale(); };
    cropToggle.onclick = () => { if (editing && !busy) setCropping(!!coords.hidden); };
    toggle.onclick = () => { void (async () => {
      if (busy) return;
      busy = true; refresh();
      try {
        if (editing && dirty) { if (!await discard()) return; await load(path); }
        else editing = !editing;
        setCropping(false);
      } finally { busy = false; refresh(); }
    })().catch(report); };
    area.addEventListener("wheel", e => {
      if (!e.ctrlKey || !e.deltaY) return; e.preventDefault();
      setZoom(scale * Math.exp(-Math.max(-300, Math.min(300, e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? area.clientHeight : 1))) * .002), {x:e.clientX, y:e.clientY});
    }, { passive:false });
    let pan: { x:number; y:number; left:number; top:number } | null = null;
    // A click toggles the controls unless the press dragged or only closed an open menu (that closing runs after this handler).
    let press = { x:0, y:0, moved:false, menu:false };
    area.onpointerdown = e => {
      press = { x:e.clientX, y:e.clientY, moved:false, menu:menus.isOpen };
      if (e.button !== 0) return; e.preventDefault(); area.setPointerCapture(e.pointerId);
      const hit = cropHit(e);
      if (hit) { cropDrag = { kind:hit.kind, start:hit.point, rect:hit.rect, x:e.clientX, y:e.clientY, moved:false }; return; }
      pan = {x:e.clientX,y:e.clientY,left:area.scrollLeft,top:area.scrollTop}; area.classList.add("panning");
    };
    area.onpointermove = e => {
      if (!press.moved && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= DRAG_PX) press.moved = true;
      if (cropDrag) {
        if (!cropDrag.moved && Math.hypot(e.clientX - cropDrag.x, e.clientY - cropDrag.y) < DRAG_PX) return;
        cropDrag.moved = true;
        const size = cropSize(), point = toImagePoint({ x:e.clientX, y:e.clientY }, (edited ? canvas : image).getBoundingClientRect(), size);
        setCropRect(dragRect(cropDrag.kind, cropDrag.start, point, cropDrag.rect, size));
      } else if (pan) { area.scrollLeft = pan.left + pan.x - e.clientX; area.scrollTop = pan.top + pan.y - e.clientY; }
      else if (!coords.hidden) { const hit = cropHit(e); area.style.cursor = hit ? CROP_CURSOR[hit.kind] : ""; }
    };
    const endPan = () => { pan = null; cropDrag = null; area.classList.remove("panning"); }; area.onpointerup = endPan; area.onpointercancel = endPan; area.onlostpointercapture = endPan;
    area.onclick = () => { if (!press.moved && !press.menu && !editing) setControls(!shown); };
    area.ondblclick = e => { if (cropHit(e)) return; if (fitted) setZoom(1); else fit.click(); };
    copy.onclick = () => { void (async () => {
      if (!original || busy) return; busy = true; refresh();
      try {
        const snapshot = document.createElement("canvas"); snapshot.width = edited ? canvas.width : original.naturalWidth; snapshot.height = edited ? canvas.height : original.naturalHeight;
        snapshot.getContext("2d")!.drawImage(edited ? canvas : original, 0, 0);
        const blob = await new Promise<Blob>((resolve,reject) => snapshot.toBlob(b => b ? resolve(b) : reject(Error("이미지 복사 실패")), "image/png"));
        await platform.copyImage(new Uint8Array(await blob.arrayBuffer())); toast("이미지를 복사했습니다");
      } finally { busy = false; refresh(); }
    })().catch(report); };
    // Capture: Esc and Enter also work from the number inputs, and an open menu keeps its own Esc.
    window.addEventListener("keydown", e => {
      if (menus.isOpen || document.querySelector("dialog[open]")) return;
      const handled = () => { e.preventDefault(); e.stopPropagation(); };
      const hidden = !shown && !editing, plain = !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (e.key === "Escape" && !coords.hidden) { handled(); setCropping(false); }
      else if (e.key === "Escape" && isFullscreen()) { handled(); void toggleFullscreen().catch(report); }
      else if (e.key === "Escape" && shown && !editing) { handled(); setControls(false); }
      // Hidden controls are unreachable by Tab, so Tab brings them in; Alt+F / Alt+V open their menu once visible (documentBar handles that key).
      else if (e.key === "Tab" && hidden && !e.altKey && plain) { handled(); setControls(true); bar.querySelector<HTMLElement>("button:not(:disabled)")?.focus(); }
      else if (hidden && e.altKey && plain && (e.code === "KeyF" || e.code === "KeyV")) setControls(true);
      // The toggle keeps focus after opening the crop, and Esc already closes it, so Enter applies there too.
      else if (e.key === "Enter" && !coords.hidden && (e.target === cropToggle || !(e.target as HTMLElement)?.closest?.("button,a,select,summary"))) { handled(); if (!e.repeat) crop.click(); }
    }, true);
    window.addEventListener("keydown", e => {
      if (e.key === "F5") { e.preventDefault(); if (!document.querySelector("dialog[open]") && !e.repeat) void refreshSources(true); return; }
      if (document.querySelector("dialog[open]") || (e.target as HTMLElement)?.closest?.("input:not([type=range]),textarea,[contenteditable=true]")) return;
      const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
      if (e.ctrlKey && e.key.toLowerCase() === "c") { e.preventDefault(); if (e.repeat) return; if (e.shiftKey) copyPath(); else copy.click(); }
      else if (e.ctrlKey && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo.click(); else undo.click(); }
      else if (e.ctrlKey && e.key.toLowerCase() === "y") { e.preventDefault(); redo.click(); }
      else if (e.ctrlKey && e.key === "0") { e.preventDefault(); fit.click(); }
      else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomIn.click(); }
      else if (e.key === "-") { e.preventDefault(); zoomOut.click(); }
      // An open menu owns the arrows and Home/End for its own items.
      else if (menus.isOpen && /^(?:Arrow(?:Left|Right)|Home|End)$/.test(e.key)) return;
      else if (e.key === "Home" && plain) { e.preventDefault(); go(0); }
      else if (e.key === "End" && plain) { e.preventDefault(); go(files.length - 1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); prev.click(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); next.click(); }
      else if (e.ctrlKey && e.key.toLowerCase() === "s") { e.preventDefault(); save.click(); }
    });
    // The title bar rewrites the attribute with the same value on every resize, so only the off-to-on change hides the controls.
    let wasFullscreen = isFullscreen();
    const fullscreenWatch = new MutationObserver(() => { const now = isFullscreen(); if (now && !wasFullscreen) setControls(false); wasFullscreen = now; });
    fullscreenWatch.observe(document.documentElement, { attributes:true, attributeFilter:["data-fullscreen"] });
    let resizeFrame = 0;
    const resize = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame); resizeFrame = requestAnimationFrame(() => { resizeFrame = 0; applyScale(); });
    }); resize.observe(area);
    const go = (i: number) => { const target = files[i]; if (target) void navigate(target).catch(report); };
    const move = (n: number) => { const i = files.findIndex(f => pathKey(f) === pathKey(path)); if (i >= 0) go(i + n); };
    prev.onclick = () => move(-1); next.onclick = () => move(1);
    save.onclick = () => { void (async () => {
      if (!dirty || busy) return; busy = true; refresh();
      try {
        const target = await platform.saveDialog({ defaultPath: path.replace(/\.[^.]+$/, "-edited.png"), filters: [{ name: "PNG", extensions: ["png"] }] });
        if (!target) return;
        const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("PNG 변환 실패")), "image/png"));
        await platform.writeImageCopy(target, path, new Uint8Array(await blob.arrayBuffer()));
        history!.markSaved(); dirty = false; refresh(); toast("편집 이미지를 저장했습니다");
        await refreshFolder().catch(() => { note("이미지는 저장했지만 폴더 목록을 갱신할 수 없습니다."); });
      } finally { busy = false; refresh(); }
    })().catch(report); };
    const syncNavigation = () => {
      files = available.slice();
      // Keep a virtual position for a deleted source so either neighbor is still reachable.
      if (!files.some(f => pathKey(f) === pathKey(path))) {
        const i = files.findIndex(f => compareNames(nameOf(f), nameOf(path)) > 0);
        files.splice(i < 0 ? files.length : i, 0, path);
      }
    };
    let thumbRevision = 0;
    const renderThumbs = () => {
      thumbs.replaceChildren();
      if (thumbs.hidden) return;
      for (const file of available.slice(0, 1000)) {
        const b = textButton("", "ghost"); b.title = nameOf(file); b.setAttribute("aria-label", nameOf(file)); b.dataset.path = file;
        const thumb = document.createElement("img"); thumb.loading = "lazy";
        const asset = platform.assetUrl(file); thumb.src = `${asset}${asset.includes("?") ? "&" : "?"}va-refresh=${thumbRevision}`; thumb.alt = ""; b.append(thumb);
        b.onclick = () => { void navigate(file).catch(report); }; thumbs.append(b);
      }
      refresh();
    };
    const refreshFolder = async () => {
      available = (await platform.siblingImages(path)).sort((a, b) => compareNames(nameOf(a), nameOf(b))); listed = true; syncNavigation(); thumbRevision++; renderThumbs(); refresh(); preload();
    };
    const refreshSources = async (manual = false) => {
      if (busy) return; busy = true; refresh();
      const notes: string[] = [];
      try {
        try { await refreshFolder(); } catch { notes.push("폴더 목록을 갱신할 수 없습니다. 이전 목록을 유지합니다."); }
        try {
          if (await platform.fileSize(path) > MAX_BYTES) throw new Error("변경된 이미지가 100 MiB를 초과합니다.");
          const disk = new Uint8Array(await platform.readFileRaw(path));
          if (disk.byteLength > MAX_BYTES) throw new Error("변경된 이미지가 100 MiB를 초과합니다.");
          if (!equalBytes(known, disk)) {
            if (dirty) notes.push("원본이 외부에서 변경됨 · 편집 내용 유지");
            else await load(path);
          }
        } catch { notes.push("원본을 다시 읽을 수 없습니다. 표시 중인 이미지와 편집 내용은 유지합니다."); }
        note(notes.join(" · ")); if (manual && !notes.length) toast("이미지 목록을 갱신했습니다");
      } finally { busy = false; refresh(); }
    };
    registerUpdateGuard(() => dirty || busy, value => { approved = value; });
    await platform.onCloseRequested(confirmLeave);
    window.addEventListener("focus", () => { void refreshSources(); });
    window.addEventListener("beforeunload", e => { if (!approved && (dirty || busy)) e.preventDefault(); });
    window.addEventListener("unload", () => { preloader.clear(); fullscreenWatch.disconnect(); resize.disconnect(); cancelAnimationFrame(resizeFrame); if (url) URL.revokeObjectURL(url); });
    try {
      await load(initial);
      await refreshFolder().catch(() => { note("폴더 목록을 읽을 수 없습니다. 현재 이미지는 열었습니다."); });
      try { if (!localStorage.getItem(HINT_KEY)) { localStorage.setItem(HINT_KEY, "1"); toast("화면을 클릭하면 도구가 나타납니다"); } } catch { /* no storage: no hint */ }
    } finally { busy = false; refresh(); }
  },
};
export default viewer;
