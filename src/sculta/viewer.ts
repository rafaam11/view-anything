import { invoke } from "@tauri-apps/api/core";
import type { Viewer } from "../registry";
import { platform } from "../platform";
import { equalBytes, FileDocument } from "../data/document";
import { watchFile } from "../file-watch";
import { decodeText, encodeText, lineEndings, normalize } from "../text/codec";
import { highlightHtml, LIVE_HIGHLIGHT_CHARS, withinHighlightLimit } from "../text/highlight";
import { preferences } from "../settings/preferences";
import { Stage } from "../three/core/stage";
import { ThreeViewer } from "../three/viewer";
import { textButton } from "../ui/icons";
import { CONFLICT_RELOAD, DISCARD_CLOSE, DISCARD_RELOAD, SAVED, errorMessage } from "../ui/strings";
import { toast } from "../ui/toast";
import { registerUpdateGuard } from "../update/guard";
import { ParameterPanel } from "./parameter-panel";
import { loadView, saveView } from "./persistence";
import { SceneEditor, type Statistics } from "./scene-editor";
import { layout } from "./ui";
import { Preview } from "./preview";
import "../text/viewer.css";
import "./viewer.css";

const LIMIT = 1 << 20;
function checkSize(size: number) {
  if (size > LIMIT) throw new Error("Sculta 코드는 1 MiB까지 지원합니다.");
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string) {
  const el = document.createElement(tag);
  el.className = cls;
  return el;
}

function sourcePane() {
  const pane = element("div", "text-root"), stack = element("div", "text-stack");
  const editor = element("textarea", "text-source"), layer = element("pre", "text-highlight");
  editor.spellcheck = false;
  editor.setAttribute("aria-label", "Sculta 코드");
  layer.setAttribute("aria-hidden", "true");
  stack.append(layer, editor);
  pane.append(stack);
  const sync = () => { layer.scrollTop = editor.scrollTop; layer.scrollLeft = editor.scrollLeft; };
  editor.onscroll = sync;
  let timer: ReturnType<typeof setTimeout>, version = 0;
  function paint(live = false) {
    const id = ++version;
    clearTimeout(timer);
    const text = editor.value, prefs = preferences();
    editor.wrap = stack.dataset.wrap = prefs.textWrap ? "soft" : "off";
    stack.dataset.mirror = prefs.textHighlight ? "on" : "off";
    delete stack.dataset.highlight;
    if (pane.hidden || !prefs.textHighlight || !withinHighlightLimit(text) || (live && text.length > LIVE_HIGHLIGHT_CHARS)) return;
    timer = setTimeout(() => {
      void highlightHtml(text, "sculta").then(html => {
        if (version !== id) return;
        layer.innerHTML = html + (text.endsWith("\n") ? " " : "");
        stack.dataset.highlight = "on";
        sync();
      }).catch(() => {});
    }, live ? 150 : 0);
  }
  window.addEventListener("va:preferences", () => paint());
  const divider = element("div", "sculta-divider");
  divider.tabIndex = 0;
  divider.setAttribute("role", "separator");
  return { pane, editor, divider, paint };
}

const viewer: Viewer = {
  async mount(host, path) {
    const read = async () => {
      checkSize(await platform.fileSize(path));
      const bytes = new Uint8Array(await platform.readFileRaw(path));
      checkSize(bytes.length);
      return bytes;
    };
    const doc = new FileDocument({ read, write: (bytes, expected) => platform.writeFileChecked(path, expected, bytes) }, await read());
    let meta = await decodeText(doc.bytes, false);
    let editing = false, busy = false, approved = false, valid = false, installed = false;
    let note = "", conflict = false;
    const name = path.split(/[\\/]/).pop()!;
    const root = element("div", "sculta"), bar = element("div", "sculta-bar");
    const body = element("div", "sculta-body"), model = element("div", "va3d");
    const canvas = element("div", "va3d-canvas");
    const { pane, editor, divider, paint } = sourcePane();
    const status = element("span", "sculta-status");
    status.setAttribute("role", "status");
    const edit = textButton("코드 편집"), setup = element("div", "sculta-setup");
    const guide = textButton("설치 안내"), choose = textButton("CLI 지정…"), retry = textButton("다시 시도");
    setup.append("3D 미리보기에는 Sculta CLI가 필요합니다.", retry, guide, choose);
    setup.hidden = true;
    bar.append(edit, status);
    model.append(canvas);
    const toolbar=element("div","sc-workbench");
    toolbar.append(bar);
    const panels = layout(body,toolbar,model,pane,divider);
    root.append(toolbar, setup, body);
    host.replaceChildren(root);
    editor.value = normalize(meta.text);
    const dirty = () => editor.value !== normalize(meta.text);
    let params: ParameterPanel | undefined;
    function refresh() {
      const mixed = lineEndings(meta.text).mixed;
      pane.hidden = divider.hidden = !editing && setup.hidden;
      const readOnly = busy || mixed || !editing;
      if (readOnly !== editor.readOnly) { editor.readOnly = readOnly; params?.paint(); }
      edit.disabled = busy || (mixed && !setup.hidden);
      edit.textContent = mixed ? (editing ? "코드 닫기" : "코드 보기") : (editing ? "편집 끝내기" : "코드 편집");
      status.dataset.error=String(conflict || (!valid && !!note && !note.includes("생성 중") && !note.includes("확인 중")));
      status.textContent = (conflict ? "외부 변경 감지 · 편집 내용 유지 중 · " : "") + (mixed ? "혼합 줄바꿈 · 읽기 전용 · " : "") + note;
      void platform.setWindowTitle((dirty() ? "● " : "") + name).catch(() => {});
    }
    const report = (e: unknown) => { note = errorMessage(e); refresh(); };
    function exclusive(fn: () => Promise<void>) {
      return () => {
        if (busy) return;
        busy = true; refresh();
        void fn().catch(e => platform.alert(errorMessage(e))).finally(() => { busy = false; refresh(); });
      };
    }
    async function adopt(bytes: Uint8Array) {
      const decoded = await decodeText(bytes, false);
      doc.reset(bytes);
      meta = decoded;
      conflict = false;
      editor.value = normalize(meta.text);
      params?.reset(); codeHistory.length = redoHistory.length = 0; lastCode = editor.value;
      paint(); schedule();
    }
    const reload = exclusive(async () => {
      if (dirty() && !await platform.confirmDiscard(DISCARD_RELOAD)) return;
      await adopt(await read());
    });
    const save = exclusive(async () => {
      if (!editing || !dirty()) return;
      const bytes = await encodeText(meta, editor.value);
      checkSize(bytes.length);
      doc.edit(bytes);
      if (await doc.save() === "conflict") {
        conflict = true;
        await platform.notice(CONFLICT_RELOAD, "warning");
      } else {
        meta = await decodeText(bytes, false);
        conflict = false;
        toast(SAVED); paint();
      }
    });
    const copy = exclusive(async () => {
      const bytes = dirty() ? await encodeText(meta, editor.value) : doc.bytes;
      checkSize(bytes.length);
      const target = await platform.saveDialog({ defaultPath: path, filters: [{ name: "Sculta", extensions: ["sculta"] }] });
      if (target) { await platform.writeFileNew(target, bytes); toast("복사본을 저장했습니다"); }
    });
    edit.onclick = exclusive(async () => {
      if (editing && (dirty() || conflict)) {
        if (dirty() && !await platform.confirmDiscard(DISCARD_RELOAD)) return;
        await adopt(await read());
      }
      editing = !editing;
      refresh(); paint();
      if (editing) requestAnimationFrame(() => editor.focus());
    });
    const ready = () => {
      if (valid && !busy) return true;
      void platform.notice("현재 코드의 미리보기가 완료되면 내보낼 수 있습니다.", "warning");
      return false;
    };
    const mesh = (format: string) => exclusive(async () => {
      if (!valid) return;
      const target = await platform.saveDialog({ title: format.toUpperCase() + " 내보내기 (Sculta 코드 기준)",
        defaultPath: path.replace(/\.sculta$/i, "." + format), filters: [{ name: format.toUpperCase(), extensions: [format] }] });
      if (!target) return;
      const data = await invoke<ArrayBuffer>("sculta_export", { code: editor.value, format });
      await platform.writeFileNew(target, new Uint8Array(data));
      toast(format.toUpperCase() + "로 내보냈습니다");
    });
    const useCli = (version: string) => {
      installed = true;
      setup.hidden = true;
      status.title = version;
      schedule();
      paint();
    };
    const select = exclusive(async () => {
      const version = await invoke<string | null>("sculta_detect", { pick: true, retry: false });
      if (version) useCli(version);
    });
    async function prepare(force: boolean) {
      if (installed || retry.disabled) return;
      retry.disabled = true;
      note = "Sculta CLI 확인 중 · 필요한 경우 자동 설치합니다";
      refresh();
      try {
        const version = await invoke<string>("sculta_detect", { pick: false, retry: force });
        if (!installed) useCli(version);
      } catch (e) {
        if (!installed) {
          setup.hidden = false;
          report(e);
          paint();
        }
      } finally { retry.disabled = false; }
    }
    retry.onclick = () => void prepare(true);
    choose.onclick = select;
    guide.onclick = exclusive(() => platform.openExternal("https://github.com/wrong-nebula/sculta/releases/tag/v0.4.7"));
    refresh();
    let stage: Stage;
    try { stage = new Stage(canvas); }
    catch {
      const text = await import("../text/viewer");
      await text.default.mount(host, path);
      await platform.notice("WebGL2를 사용할 수 없어 Sculta 코드를 텍스트로 열었습니다.", "warning");
      return;
    }
    const stored = loadView(path).catch(()=>{ note="저장된 뷰어 상태를 읽지 못했습니다."; refresh(); return undefined; });
    const three: ThreeViewer = new ThreeViewer(stage, model, {
      ready,
      actions: [
        { label: "저장", shortcut: "Ctrl+S", run: save, disabled: () => busy || !dirty() },
        { label: "다른 이름으로 저장…", run: copy },
        { label: "다시 읽기", run: reload },
        { label: "모델 다시 생성", shortcut: "F5", run: () => regenerate() },
        { label: "뷰어 상태 저장", run: exclusive(()=>saveView(path,scene.snapshot())), disabled:()=>!three.model.files.length||busy },
        { label: "저장한 뷰어 상태 삭제…", run: exclusive(()=>saveView(path)) },
        { label: "Sculta CLI 지정…", run: select },
        { separator: true },
        ...["glb", "stl", "step"].map(format => ({
          label: format.toUpperCase() + "로 내보내기…", run: mesh(format), disabled: () => busy || !valid,
        })),
      ],
    });
    three.hierarchy = panels;
    const scene = new SceneEditor(three, panels.left, panels.right, model, editor);
    scene.showCode=(start,length)=>{
      if (!editing) edit.click();
      requestAnimationFrame(()=>{
        editor.focus();editor.setSelectionRange(start,start+length);
        const line=editor.value.slice(0,start).split("\n").length;
        editor.scrollTop=Math.max(0,(line-3)*parseFloat(getComputedStyle(editor).lineHeight));
      });
    };
    const codeHistory: string[] = [], redoHistory: string[] = [];
    let lastCode = editor.value, lastTime = 0, lastSource = "";
    function changed(source:string) {
      const now = performance.now();
      if (source !== lastSource || now - lastTime > 500) {
        codeHistory.push(lastCode);
        if (codeHistory.length > 50) codeHistory.shift();
      }
      lastCode = editor.value; lastTime = now; lastSource = source; redoHistory.length = 0;
      if (source === "code") params?.paint();
      paint(true); schedule(source === "code" ? 500 : 300);
    }
    params = new ParameterPanel(editor,name=>changed("parameter:"+name),()=>edit.click());
    panels.right.append(params.root);
    const parameters = params;
    const tabs = panels.right.querySelector(".sc-tabs")!;
    const details = panels.right.querySelector<HTMLElement>(".sc-details")!;
    const switchTab = (show:boolean) => {
      details.hidden=show; parameters.root.hidden=!show;
      tabs.children[0].setAttribute("aria-pressed",String(!show));
      tabs.children[1].setAttribute("aria-pressed",String(show));
    };
    const paramTab = textButton("Parameters","ghost");
    paramTab.onclick=()=>switchTab(true);
    tabs.children[0].addEventListener("click",()=>switchTab(false));
    tabs.children[0].after(paramTab);
    switchTab(false);
    for (const host of [editor,params.root]) host.addEventListener("keydown",e=>{
      if (!(e instanceof KeyboardEvent) || !e.ctrlKey || e.isComposing || editor.readOnly || !["KeyZ","KeyY"].includes(e.code)) return;
      const redo=e.code==="KeyY";
      const code=(redo?redoHistory:codeHistory).pop();
      e.preventDefault();
      if (code==null) return;
      (redo?codeHistory:redoHistory).push(editor.value);
      lastSource=""; editor.value=lastCode=code;
      paint(); params?.paint(); schedule(300);
    });
    const reports=new WeakMap<ArrayBuffer, Statistics>();
    const preview = new Preview({
      cancel: revision => { void invoke("sculta_cancel", { revision }).catch(() => {}); },
      generate: async (code, revision) => {
        checkSize(new TextEncoder().encode(code).length);
        const bytes=await invoke<ArrayBuffer>("sculta_preview", { code, revision });
        const stats=await invoke<Statistics|null>("sculta_statistics",{revision}).catch(()=>null);
        if (stats) reports.set(bytes,stats);
        return bytes;
      },
      replace: async (bytes, signal) => {
        const saved=three.model.files.length ? undefined : await stored;
        signal.throwIfAborted();
        await three.replaceGenerated(path, bytes, signal);
        scene.adopt(reports.get(bytes),saved);
      },
      complete: error => {
        valid = error === undefined;
        note = valid ? "생성 완료" : (three.model.files.length ? "이전 모델 표시 중 · " : "") + errorMessage(error);
        refresh();
      },
    });
    function schedule(delay = 0) {
      valid = false;
      if (installed) note = "모델 생성 중…";
      refresh();
      if (installed) preview.schedule(editor.value, delay);
    }
    function regenerate() {
      if (busy) return;
      if (installed) schedule();
      else void prepare(true);
    }
    editor.oninput = () => changed("code");
    window.addEventListener("keydown", e => {
      if (e.isComposing || e.defaultPrevented) return;
      if (e.key === "F5" || (e.ctrlKey && e.key.toLowerCase() === "r")) {
        e.preventDefault(); if (!e.repeat) regenerate();
      } else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault(); if (!e.repeat) save();
      } else if (editing && (e.key.startsWith("Browser") || (e.altKey && ["ArrowLeft", "ArrowRight"].includes(e.key)))) e.preventDefault();
    }, true);
    window.addEventListener("beforeunload", e => { if (!approved && (dirty() || busy)) e.preventDefault(); });
    registerUpdateGuard(() => busy || dirty(), value => { approved = value; });
    await platform.onCloseRequested(async () => !busy && (approved || !dirty() || await platform.confirmDiscard(DISCARD_CLOSE, "닫기")));
    void prepare(false);
    let checking = false;
    const check = async () => {
      checking = true;
      try {
        const bytes = await read();
        if (busy) { watcher.retry(); return; }
        if (equalBytes(bytes, doc.bytes) && !doc.dirty) {
          if (conflict) { conflict = false; refresh(); }
          return;
        }
        if (dirty()) { conflict = true; refresh(); return; }
        busy = true; refresh();
        try { await adopt(bytes); } finally { busy = false; refresh(); }
      } catch (e) { report(e); watcher.retry(); }
      finally { checking = false; }
    };
    const watcher = watchFile({
      stat: () => platform.fileStat(path), changed: () => void check(),
      paused: () => busy || checking, alive: () => root.isConnected,
    });
    window.addEventListener("focus", watcher.kick);
  },
};
export default viewer;
