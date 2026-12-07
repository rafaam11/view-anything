# 한글(hwp/hwpx) 편집 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 한글 뷰어에 "편집" 모드를 더한다. 사용자는 HWP/HWPX를 고치고, 확인을 거쳐 원본에 저장하고, 자동 저장본을 복구하고, 한글 2024식 메뉴·단축키를 쓴다(v0.20.0).

**Architecture:** upstream rhwp-studio v0.9.1(MIT, commit `981ce66b`)을 `vendor/rhwp/`에 두고 `vite.studio.config.ts`로 `/hwp-studio/`에 빌드한다. 앱은 같은 출처 iframe을 띄우고 embed RPC(MessagePort)와 `window.rhwpStudio.host` 훅으로 다룬다. 우리 확장 코드는 두 곳에 둔다. `src/office/hwp/studio-ext/`는 iframe 안 studio 번들에, `src/office/hwp/edit/`는 앱 쪽 lazy 청크에 들어간다.

**Tech Stack:** Tauri 2(Rust 1.99.0), Vite 8, TypeScript 6, Vitest 5(happy-dom), Biome 2.6.5, `@rhwp/core` 0.9.1(정확 고정).

**Spec:** `docs/superpowers/specs/2026-12-02-hwp-editing-design.md`

## Global Constraints
- wasm은 앱 전체에 `rhwp_bg*.wasm` 한 벌만 둔다. studio 빌드 출력의 `.wasm`은 지운다.
- `studio-ext/`가 import할 수 있는 것은 같은 폴더 파일과 `src/ui/strings.ts`(import가 없는 상수 파일)뿐이다. studio 코드는 `installVa(deps)`의 `deps`로만 받는다. 앱 코드는 `studio-ext/contract.ts`를 `import type`으로만 쓴다. 이 경계를 지키는지는 마커 `va-studio-ext:1`로 번들에서 검사한다.
- vendor 트리는 `tsc`·Biome·Vitest 대상에서 뺀다. vendor 수정은 `vendor/rhwp/patches/NN-*.patch`로 만들고 `vendor/rhwp/PATCH.md`에 기록한다.
- CSP(csp·devCsp 둘 다): `connect-src`에 `'self'`를 더하고, `font-src`는 `'self' data: blob:`, `frame-src`는 `'self'`로 둔다. 외부 출처는 더하지 않는다.
- iframe: sandbox는 정확히 `allow-scripts allow-same-origin allow-modals`, title은 `한글 편집`, URL은 `/hwp-studio/index.html?chrome=embed&lang=ko&wasm=<encodeURIComponent(wasmUrl)>`.
- 키는 `e.code`로 판별한다. 실행 전에 `automation.isEnabled(id)`를 확인하고 `automation.execute(id, params, { allowDialog: true })`로 실행한다.
- 새 문구는 `src/ui/strings.ts`에 `HWP_` 접두로 둔다. 버튼은 `textButton`·`menuButton`·`iconButton`으로 만들고, 대화상자는 `platform.confirm*`·`notice`·`alert`·`showDialog`를 쓴다.
- 테스트 환경은 happy-dom(`// @vitest-environment happy-dom`)이고, 빌드 스크립트 테스트만 `node`다. spec의 "jsdom"은 happy-dom으로 읽는다.
- Rust 명령은 `cargo +1.99.0 …`로 돌린다. 새 크레이트는 더하지 않는다(백업은 std만 쓴다). 예외는 T10의 `webview2-com` 조건부 승인 하나다.
- 커밋 직전 검증: 모든 Task에서 `npm test`·`npx tsc --noEmit`·`npm run lint`. Rust를 고친 Task는 `cargo +1.99.0 clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`와 `cargo +1.99.0 test --manifest-path src-tauri/Cargo.toml`도 돌린다. 빌드 설정이나 번들 구성을 바꾼 Task(T3·T4·T7)는 `npm run build && npm run check:bundle`도 돌린다.
- 커밋은 사용자가 실행을 승인한 뒤 Task마다 main에 한다. 메시지는 `type: lowercase imperative`이고, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`를 붙인다. push·`--amend`는 하지 않는다.
- 저장 시험은 저장소 픽스처를 scratchpad에 복사해서만 한다. G: 업무 문서는 열기만 한다. 업데이트 칩의 "재시작"은 누르지 않는다. cua는 백그라운드 UIA 조작만 쓴다.
- DtHwpEditor 코드는 복사하지 않는다. 공개 문서에는 한컴 공개 도움말 기준의 동작만 적는다.
- 파일은 Write/Edit 도구로 만든다. 패치 파일만 `git diff --output=<경로>`로 만든다. 셸 리다이렉트·heredoc으로 파일을 만들지 않는다.

## Review Focus
1. 한글 조합 중(`isComposing` 또는 `keyCode` 229)에 Ctrl+S를 누르면 조합이 확정된 뒤 한 번만 저장된다. 테스트는 T10, 실제 IME 동작은 사용자가 직접 확인한다.
2. 같은 파일을 두 창에서 편집해도, 한 창의 저장·버리기는 그 창의 초안만 지운다. 테스트는 T9.
3. 이름이 같고 경로가 다른 두 문서의 백업 폴더 키가 다르다. 테스트는 T8.
4. 핸드셰이크 시간 초과나 iframe 로드 실패가 나면 `alert` 뒤 원본 바이트로 읽기 화면에 돌아간다. 테스트는 T7.
5. 손실 보고의 모양이 예상과 다르면(`schemaVersion` 불일치, `count`와 길이 불일치) `alert`하고 쓰지 않는다. 테스트는 T8.

## 빌더 결정 (spec "빌더에게 남긴 것")
- **embed 연결**: studio `src/embed/runtime.ts` 기준으로 MessagePort를 쓴다. 앱은 `{type:'rhwp-connect', version:1, sessionId, capabilities}`와 `port2`를 target origin `location.origin`으로 보낸다. 그다음 `port1`에서 `rhwp-connected`(runtime.ts:110~113) 또는 `rhwp-connect-error`(127~144)를 기다린다. 재시도할 때마다 새 `MessageChannel`을 만든다. binding이 생긴 뒤에는 legacy window 경로가 동작하지 않는다.
- **draftId**: `host.currentDraftId()`는 `autosaveManager.getCurrentDraftId()`를 돌려준다.
- **초안 읽기·삭제**: 앱이 같은 출처 IndexedDB `rhwpStudioAutosave`(v1)의 `drafts`를 직접 읽고 지운다. 스키마를 아는 코드는 `src/office/hwp/edit/recovery.ts` 한 파일뿐이다.
- **시간 값**: heartbeat 5초, 만료 15초, 핸드셰이크 재시도 200ms, 시간 초과 10초, Alt+V 대기 650ms.
- **백업**: 폴더 키는 원본 경로 문자열의 SHA-256 hex 앞 16자다. 이름은 `<stem>.<yyyyMMdd-HHmmss>.<ext>`이고 JS가 로컬 시각으로 만든다. Rust `hwp_backup`(raw IPC, 헤더 `x-va-backup-key`·`x-va-backup-name`)이 이 값을 검증하고 `app_data_dir/hwp-backups/<key>/`에만 쓰며, 최근 5개를 남긴다. setup에서 30일 정리를 백그라운드로 돌린다. "백업 폴더 열기"는 Rust `hwp_backup_dir(key)`로 경로를 받아 기존 `platform.openWithDefaultApp`으로 연다. spec의 `open_hwp_backups`는 만들지 않는다.
- **WebView2 키**: tauri 2.12.5와 tauri-runtime-wry 2.12.3은 wry 0.57.1의 `with_browser_accelerator_keys`를 노출하지 않는다. 그래서 T10 첫 단계에서 키를 실측한다. 새는 키가 있을 때만 사용자에게 `webview2-com = "=0.39.1"`(lock에 이미 있음) 직접 의존성 승인을 받는다. 승인되면 `create_window_mode`(`src-tauri/src/lib.rs:352-356`)에 `with_webview` → `ICoreWebView2Settings3::SetAreBrowserAcceleratorKeysEnabled(false)`를 Windows 한정으로 넣는다. 거절되면 그 키를 빼고 릴리스 노트에 적는다.
- **`run("open")`**: `window.dispatchEvent(new CustomEvent(OPEN_EVENT))`(`src/open-route.ts:22`, main.ts:205)를 쓴다. 문서가 열린 창에서는 routeOpen이 새 창을 열므로 편집 내용은 그대로다.
- **openInWorker**: `src/office/hwp/viewer.ts:39-67`(export 아님)과 `failureMessage`(28행)를 `src/office/hwp/open-worker.ts`로 옮겨 export한다. 호출하는 쪽이 바이트를 복사해서 넘긴다.
- **studio DOM**: 선택자는 `.menu-item[data-menu]`, `.menu-title`, `.menu-dropdown`, `.md-item[data-cmd]`, `.md-sub`, `.md-sub-panel`, `.md-sep`, `.modal-overlay`, `#menu-bar`, `#icon-toolbar`, `#style-bar`. 편집 textarea는 `aria-label="문서 편집 입력"`(input-handler.ts:643). 상태 이벤트는 `command-state-changed`, `picture-object-selection-changed`, `table-object-selection-changed`, `cursor-cell-changed`. `installVa`는 main.ts:451(embed 정리) 바로 뒤, `new MenuBar`(836)보다 먼저 돈다.
- **문구**: ux-copy 기준으로 쓰고, 기존 strings.ts 어조를 따른다.

## 파일 구조 지도
| 경로 | 책임 | Task |
|---|---|---|
| `scripts/vendor-rhwp-studio.mjs` | upstream clone·가지치기·패치 적용·탈출 import 검사 | 2 |
| `vendor/rhwp/{rhwp-studio,rhwp-shared,assets,LICENSE,UPSTREAM,PATCH.md,patches/}` | vendoring한 studio와 우리 패치 | 2, 14, 15 |
| `vite.studio.config.ts`, `scripts/studio-stubs/{renderer-stub,empty-stub}.ts` | studio 빌드(`build/hwp-studio`) | 3 |
| `scripts/studio-files.mjs` | dev 서빙 경로 해석·MIME(경로 탈출 방지) | 3 |
| `src/office/hwp/studio-ext/contract.ts` | iframe↔앱 공용 타입과 마커(앱은 `import type`만) | 3, 6 |
| `src/office/hwp/studio-ext/index.ts` | `installVa(deps)`: 아래 모듈을 차례로 설치 | 3, 6, 10~13, 16 |
| `src/office/hwp/studio-ext/{host,links,keys,menus,menu-keys,menu-state,toolbox}.ts`, `studio-ext.css` | host 훅·링크·키·메뉴·도구 상자 | 6, 10~13, 16 |
| `src/office/hwp/open-worker.ts` | `openInWorker`, `failureMessage` | 7 |
| `src/office/hwp/edit/studio-host.ts` | URL, 테마 시드, iframe, 핸드셰이크, RPC | 6 |
| `src/office/hwp/edit/edit-mode.ts` | 편집 세션(lazy 청크) | 7, 8, 9 |
| `src/office/hwp/edit/{save,loss,backup,hash}.ts` | 확인 저장·손실 보고·백업 이름·해시 | 8 |
| `src/office/hwp/edit/recovery.ts` | 초안 색인·heartbeat·IndexedDB 읽기(뷰어가 정적 import) | 9 |
| `src-tauri/src/hwp_backup.rs` | 백업 쓰기·정리·폴더 경로 | 8 |
| 고칠 파일 | `src/office/hwp/viewer.ts`, `src/platform.ts`, `src/ui/strings.ts`, `src-tauri/tauri.conf.json`, `src-tauri/src/lib.rs`, `scripts/check-bundle.mjs`, `vite.config.ts`, `package.json`, `scripts/desktop/{common,windows,linux}.mjs`, `AGENTS.md`, 설계 문서 2개 | |

---

### Task 1: 설계 문서 확정

**Files:**
- Modify: `docs/superpowers/specs/2026-12-02-hwp-editing-design.md:184,198,211,212,488`(vendor 경로) 외 해당 절

- [ ] **Step 1: spec 고치기.** vendor 경로를 `vendor/rhwp/`(아래 `rhwp-studio/`, `rhwp-shared/`, `assets/`)로 바꾼다. define 이름은 `__APP_VERSION__`, `__RHWP_DISABLE_EXTERNAL_WEBFONTS__`, `__RHWP_HWPCTRL__`, `__RHWP_AI__`로 바꾸고 `RHWP_WITHOUT_*`는 지운다. `open_hwp_backups`는 `hwp_backup_dir(key)` + `platform.openWithDefaultApp`으로 바꾼다. `jsdelivr` 금지 문장은 허용 호스트 목록 `STUDIO_HOSTS = ["cdn.jsdelivr.net", "www.w3.org", "example.com"]`로 바꾸고, "jsdom"은 "happy-dom"으로 바꾼다.
- [ ] **Step 2: 확인.** `rg -n "vendor/rhwp-studio|RHWP_WITHOUT|open_hwp_backups|jsdom" docs/superpowers/specs/2026-12-02-hwp-editing-design.md` → 출력 없음.
- [ ] **Step 3: Commit**
```bash
git add docs/superpowers/specs/2026-12-02-hwp-editing-design.md docs/superpowers/plans/2026-12-02-hwp-editing.md
git commit -m "docs: add hwp editing design"
```

### Task 2: rhwp-studio vendoring

**Files:**
- Create: `scripts/vendor-rhwp-studio.mjs`, `vendor/rhwp/**`(스크립트 출력), `vendor/rhwp/PATCH.md`, `vendor/rhwp/patches/01-same-origin-parent.patch`, `02-wasm-url.patch`, `03-install-va.patch`
- Modify: `vite.config.ts`(Vitest 제외)
- Test: `tests/vendor-rhwp.test.ts`(`@vitest-environment node`)

**Interfaces:**
- Produces: `isKept(rel: string): boolean`, `escapingImports(files: Record<string, string>): string[]`(`"<file> -> <spec>"` 목록). import하면 아무것도 실행하지 않는다(`process.argv[1]` 비교로 main을 가드).

- [ ] **Step 1: 실패 테스트 작성**
```ts
expect(isKept("rhwp-studio/src/main.ts")).toBe(true);
expect(isKept("rhwp-shared/pdf/import-worker.js")).toBe(true);
expect(isKept("assets/fonts/enclosed-pua-metrics.json")).toBe(true);
for (const p of ["rhwp-studio/e2e/a.ts", "rhwp-studio/tests/a.ts", "rhwp-studio/public/samples/a.hwp",
  "rhwp-studio/public/rhwp_bg.wasm", "rhwp-studio/vite.config.ts", "rhwp-studio/package.json"]) expect(isKept(p), p).toBe(false);
expect(escapingImports({ "rhwp-studio/src/a.ts": "import x from '../../../outside/x';" })).toEqual(["rhwp-studio/src/a.ts -> ../../../outside/x"]);
expect(escapingImports({ "rhwp-shared/pdf/import-worker.js": "import init from '../../pkg/rhwp.js';" })).toEqual([]);
// 저장소 상태
expect(readFileSync("vendor/rhwp/UPSTREAM", "utf8")).toMatch(/^981ce66b[0-9a-f]{32}\s*$/);
expect(readFileSync("vendor/rhwp/PATCH.md", "utf8")).toMatch(/01-same-origin-parent[\s\S]*02-wasm-url[\s\S]*03-install-va/);
```
- [ ] **Step 2:** `npx vitest run tests/vendor-rhwp.test.ts` → FAIL(모듈 없음).
- [ ] **Step 3: 스크립트 구현.** OS 임시 폴더에 `git clone https://github.com/edwardkim/rhwp` → `git checkout 981ce66b` → 전체 SHA를 `UPSTREAM`에 쓴다. 다시 만드는 것은 `rhwp-studio/`, `rhwp-shared/`, `assets/`, `LICENSE`, `UPSTREAM`뿐이고, `PATCH.md`·`patches/`는 건드리지 않는다. 가지치기 대상은 `e2e/`, `tests/`, `public/samples`, `public/rhwp*`, upstream vite·package·tsconfig 설정이다. 그 뒤 `vendor/rhwp/patches/*.patch`를 이름순으로 `git apply`하고, `escapingImports`가 비어 있지 않으면 exit 1로 끝낸다(예외는 `pkg/rhwp.js` 하나).
- [ ] **Step 4: 실행.** `node scripts/vendor-rhwp-studio.mjs` → 성공. `vendor/rhwp/rhwp-studio/public`의 글꼴이 69개다. `git add vendor/rhwp`로 원본 상태를 스테이징한다.
- [ ] **Step 5: 패치 1~3을 Edit로 적용하고 패치 파일 만들기**
  1. `rhwp-studio/src/embed/protocol.ts` `isUsableParentOrigin`(111행) 첫 줄에 `if (origin === location.origin) return true;`
  2. `rhwp-studio/src/core/wasm-bridge.ts`(456~458행): `?wasm=` 값이 같은 출처 URL이면 `init({ module_or_path })`, 아니면 기존 `init()`.
  3. `rhwp-studio/src/main.ts`: `import { installVa } from '@va-studio-ext'`, `import { setThemeMode } from './core/theme'`. 451행 `if (chromeMode === 'embed') pruneEmbedChrome();` 다음에 `installVa({ automation, eventBus, dirty: documentState, wasm, autosave: autosaveManager, setThemeMode });`
  - 각각 `git diff --output=vendor/rhwp/patches/0N-<name>.patch -- <파일>`로 만든다. `PATCH.md`에 번호·파일·이유·upstream 제안 여부를 적는다.
- [ ] **Step 6: 재현 확인.** 패치 결과를 스테이징한 뒤 스크립트를 다시 돌리면 `git diff --stat vendor/rhwp`가 비어 있다.
- [ ] **Step 7: Vitest 제외.** `vite.config.ts`에 `/// <reference types="vitest/config" />`, `import { configDefaults } from "vitest/config"`, `test: { exclude: [...configDefaults.exclude, "vendor/**"] }`를 넣는다(tsconfig는 이미 `src`만 보고, biome는 이미 `!vendor/**`).
- [ ] **Step 8:** `npx vitest run tests/vendor-rhwp.test.ts` → PASS. 이어서 `npm test` → vendor 테스트를 집계하지 않는다.
- [ ] **Step 9: Commit**
```bash
git add scripts/vendor-rhwp-studio.mjs vendor/rhwp vite.config.ts tests/vendor-rhwp.test.ts
git commit -m "chore: vendor rhwp-studio 0.9.1"
```

### Task 3: studio 빌드를 앱에 넣기

**Files:**
- Create: `vite.studio.config.ts`, `scripts/studio-stubs/renderer-stub.ts`, `scripts/studio-stubs/empty-stub.ts`, `scripts/studio-files.mjs`, `src/office/hwp/studio-ext/contract.ts`, `src/office/hwp/studio-ext/index.ts`, `public/licenses/rhwp-studio/*`
- Modify: `vite.config.ts`(플러그인), `package.json:8,10`(스크립트), devDependency
- Test: `tests/studio-files.test.ts`(node), `tests/hwp-notices.test.ts`(확장)

**Interfaces:**
- Produces: `resolveStudioFile(root: string, urlPath: string): string | null`, `studioMime(file: string): string`. `contract.ts`의 `VA_EXT_MARKER = "va-studio-ext:1"`, `type StudioThemeMode = "system" | "light" | "dark"`, `VaDeps { automation: AutomationLike; eventBus: EventBusLike; dirty: { isDirty(): boolean }; wasm: WasmLike; autosave: { getCurrentDraftId(): string | null }; setThemeMode(mode: StudioThemeMode): void }`, 그리고 각 `*Like`(아래 정의). `index.ts`의 `installVa(deps: VaDeps): void`(이 Task에서는 마커만 설정).
```ts
interface EditorContextLike { hasDocument: boolean; inTable: boolean; inCellSelectionMode: boolean; inTableObjectSelection: boolean; inPictureObjectSelection: boolean; isFormMode: boolean }
interface ExtCommandLike { id: `ext:${string}`; label: string; shortcutLabel?: string; canExecute?(ctx: EditorContextLike): boolean; execute(services: unknown, params?: unknown): void }
interface AutomationLike { isEnabled(id: string): boolean; execute(id: string, params?: unknown, o?: { allowDialog?: boolean }): { ok: boolean; reason?: string };
  getContext(): EditorContextLike; listCommands(): { id: string }[]; registerCommand(def: ExtCommandLike): void;
  addMenuItem(o: { menuId: string; commandId: string; position?: "top" | "bottom" }): void }
interface EventBusLike { on(event: string, handler: (payload: any) => void): () => void }
interface ExportReport { bytes: Uint8Array; contentLoss: unknown }
interface WasmLike { exportHwpWithReport(): ExportReport; exportHwpxWithReport(): ExportReport; getSourceFormat(): string; readonly pageCount: number }
```

- [ ] **Step 1: 실패 테스트 작성**
```ts
expect(resolveStudioFile("/r", "/hwp-studio/index.html")).toBe(join("/r", "index.html"));
expect(resolveStudioFile("/r", "/hwp-studio/assets/a.js?v=1")).toBe(join("/r", "assets", "a.js"));
expect(resolveStudioFile("/r", "/hwp-studio/../../etc/passwd")).toBeNull();
expect(resolveStudioFile("/r", "/hwp-studio/%2e%2e/x")).toBeNull();
expect(resolveStudioFile("/r", "/other/index.html")).toBeNull();
expect(studioMime("a.js")).toBe("text/javascript"); expect(studioMime("f.woff2")).toBe("font/woff2");
// hwp-notices: public/licenses/rhwp-studio/ 의 MIT·글꼴(Cafe24·Happiness Sans PDF)·@noble/hashes 라이선스가 원본과 바이트 동일
```
- [ ] **Step 2:** `npx vitest run tests/studio-files.test.ts tests/hwp-notices.test.ts` → FAIL.
- [ ] **Step 3: 구현**
  - `vite.studio.config.ts`: `root: vendor/rhwp/rhwp-studio`, `base: "/hwp-studio/"`, `build.outDir: build/hwp-studio`, `emptyOutDir`, `target: "es2022"`, `chunkSizeWarningLimit: 4000`, `rolldownOptions.input.index = <root>/index.html`, `publicDir: <root>/public`, `worker: { format: "es", plugins: () => [stubs()] }`. VitePWA는 쓰지 않는다. define: `__APP_VERSION__: JSON.stringify("0.9.1")`, `__RHWP_DISABLE_EXTERNAL_WEBFONTS__: "true"`, `__RHWP_HWPCTRL__: "false"`, `__RHWP_AI__: "false"`.
  - alias: `/^@\//` → studio `src/`, `@wasm/rhwp.js` → `@rhwp/core/rhwp.js`, `/^@wasm\//` → `@rhwp/core/`, `@va-studio-ext` → `src/office/hwp/studio-ext/index.ts`, `/^(\.\.\/)+pkg\/rhwp\.js$/` → `@rhwp/core/rhwp.js`.
  - `stubs()` 플러그인(`enforce: "pre"`, resolveId): `/(^|\/)canvaskit-renderer(\.ts)?$/` → `renderer-stub.ts`, `@rhwp/hwpctrl/studio-plugin`·`/^@anthropic-ai\//` → `empty-stub.ts`. renderer-stub의 `CanvasKitLayerRenderer`는 `static create()`와 생성자에서 `Error("renderer is not available in this build")`를 던진다. empty-stub은 `export const hwpctrlStudioPlugin = undefined; export default undefined;`.
  - `closeBundle`에서 출력의 `*.wasm`을 지운다.
  - `vite.config.ts` 플러그인 `hwpStudio()`: dev에서는 `/hwp-studio/` 요청을 `resolveStudioFile(build/hwp-studio, url)`로 서빙한다(null이면 404, `Content-Type`은 `studioMime`). 빌드에서는 `closeBundle`에서 `build/hwp-studio`를 `dist/hwp-studio`로 복사한다.
  - `package.json`: `"build:studio": "vite build -c vite.studio.config.ts"`. 8행은 `"predev": "npm run build:runtime && npm run build:studio"`, 10행은 `"build": "npm run build:runtime && npm run build:studio && tsc && vite build"`. devDependency는 `"@noble/hashes": "2.4.0"`.
  - `index.ts`의 `installVa`는 `document.documentElement.dataset.vaExt = VA_EXT_MARKER`만 한다(마커는 이 파일에서만 설정한다).
  - studio `src/ai`를 빼도 빌드되면 vendor 스크립트 가지치기에 넣는다. 안 되면 그대로 두고 define과 T4 번들 검사로 막는다.
- [ ] **Step 4:** `npx vitest run tests/studio-files.test.ts tests/hwp-notices.test.ts` → PASS.
- [ ] **Step 5: 빌드 확인.** `npm run build:studio` → `build/hwp-studio/index.html`이 있고 `.wasm`이 0개다. `npm run build && npm run check:bundle` → 성공, `dist/hwp-studio/index.html`이 있다. `npx vite --port 1430`에서 `/hwp-studio/index.html?chrome=embed&lang=ko`가 200이고 콘솔 오류가 없다(wasm 없이 열면 나는 초기화 오류는 예상된 것이다).
- [ ] **Step 6: Commit**
```bash
git add vite.studio.config.ts vite.config.ts scripts/studio-stubs scripts/studio-files.mjs src/office/hwp/studio-ext package.json package-lock.json public/licenses/rhwp-studio tests/studio-files.test.ts tests/hwp-notices.test.ts
git commit -m "build: build hwp studio into the app"
```

### Task 4: studio 번들·wasm 수 검사

**Files:**
- Modify: `scripts/check-bundle.mjs`(상수 13~38행 근처, `main` 145~166행, 성공 로그 165행)
- Test: `tests/check-bundle.test.ts`

**Interfaces:**
- Produces: `checkStudio(names: string[], read: (rel: string) => string | null): string[]`, `checkAppMarker(names: string[], read: (rel: string) => string | null): string[]`, `STUDIO_HOSTS = ["cdn.jsdelivr.net", "www.w3.org", "example.com"]`, `FORBIDDEN_STUDIO = /canvaskit\.wasm|["']canvaskit-wasm["']|@anthropic-ai\//`.

- [ ] **Step 1: 실패 테스트 작성**(`read`는 이름→코드 맵)
```ts
const ok = { "index.html": "<html>", "assets/main-1.js": `x="va-studio-ext:1";u="https://cdn.jsdelivr.net/a"` };
expect(checkStudio(Object.keys(ok), (n) => ok[n] ?? null)).toEqual([]);
expect(checkStudio(["assets/rhwp_bg-1.wasm", ...Object.keys(ok)], r).join()).toMatch(/wasm/);
expect(checkStudio(["sw.js", ...], r).join()).toMatch(/sw\.js/);
expect(checkStudio(["manifest.webmanifest", ...], r).join()).toMatch(/webmanifest/);
expect(checkStudio(names, read with "https://evil.example.net/x").join()).toMatch(/evil\.example\.net/);
expect(checkStudio(names, read with "canvaskit.wasm").join()).toMatch(/canvaskit/);
expect(checkStudio(names, read without marker).join()).toMatch(/va-studio-ext:1/);
expect(checkAppMarker(["index-1.js"], () => "va-studio-ext:1").join()).toMatch(/studio-ext/);
expect(checkAppMarker(["index-1.js"], () => "plain")).toEqual([]);
```
- [ ] **Step 2:** `npx vitest run tests/check-bundle.test.ts` → FAIL(export 없음).
- [ ] **Step 3: 구현.** 호스트는 `/https?:\/\/([a-z0-9.-]+)/gi`로 뽑고 `STUDIO_HOSTS` 밖이면 오류로 둔다. 모르는 호스트가 실제 빌드에서 나오면 목록에 더하지 말고 멈춰서 보고한다. `main`은 `dist/hwp-studio` 전체(하위 폴더 포함)에 `checkStudio`를, `dist/assets`에 `checkAppMarker`를 돌린다. 성공 로그에 "studio has no wasm or foreign hosts"를 덧붙인다.
- [ ] **Step 4:** `npx vitest run tests/check-bundle.test.ts` → PASS. `npm run build && npm run check:bundle` → 성공.
- [ ] **Step 5: Commit**
```bash
git add scripts/check-bundle.mjs tests/check-bundle.test.ts
git commit -m "build: check the studio bundle and wasm count"
```

### Task 5: CSP에 같은 출처 frame·fetch 허용

**Files:**
- Modify: `src-tauri/tauri.conf.json:16`(csp), `:25`(devCsp)
- Test: `tests/tauri-config.test.ts:19,25`

- [ ] **Step 1: 테스트 고치기.** 25행 font-src 기대값을 `"'self' data: blob:"`로 바꾼다. `expect(connect).toContain("'self'")`(19행 `connect` 사용)와 `expect(csp["frame-src"]).toBe("'self'")`를 더하고, devCsp에도 같은 단언을 둔다. devCsp의 ws 단언(30~32행)은 그대로 둔다.
- [ ] **Step 2:** `npx vitest run tests/tauri-config.test.ts` → FAIL.
- [ ] **Step 3:** 두 CSP에 `connect-src`의 `'self'`, `font-src 'self' data: blob:`, `frame-src 'self'`를 넣는다. 외부 출처는 넣지 않는다.
- [ ] **Step 4:** `npx vitest run tests/tauri-config.test.ts` → PASS.
- [ ] **Step 5: Commit**
```bash
git add src-tauri/tauri.conf.json tests/tauri-config.test.ts
git commit -m "feat: allow same-origin frames and fetch in csp"
```

### Task 6: studio embed 클라이언트

**Files:**
- Create: `src/office/hwp/studio-ext/host.ts`, `src/office/hwp/studio-ext/links.ts`, `src/office/hwp/edit/studio-host.ts`, `tests/studio-fakes.ts`(`fakeAutomation(ctx?)`, `fakeEventBus()`, `fakeWasm()`, `fakeDeps()`)
- Modify: `src/office/hwp/studio-ext/contract.ts`, `src/office/hwp/studio-ext/index.ts`, `src/ui/strings.ts`
- Test: `tests/hwp-studio-ext-host.test.ts`, `tests/hwp-studio-host.test.ts`

**Interfaces:**
- Consumes: T3 `VaDeps`·`*Like`·`installVa`.
- Produces(contract.ts):
```ts
type VaFileCommand = "save" | "save-as" | "open" | "open-backups" | "finish";
function fileCommandOf(id: string): VaFileCommand | null;   // "ext:va-save-as" → "save-as", 그 밖(ext:va-print·ext:va-caption 등) → null
interface VaKeyInit { code: string; key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }
interface VaHostHandler { run(c: VaFileCommand): void; appKey(init: VaKeyInit): void; openExternal(href: string): void; disabledReason(c: VaFileCommand): string | null }
interface VaHost { isDirty(): boolean; onDirtyChanged(l: (dirty: boolean) => void): () => void; sourceFormat(): "hwp" | "hwpx" | null;
  pageCount(): number; exportWithReport(format: "hwp" | "hwpx"): ExportReport; setThemeMode(m: StudioThemeMode): void;
  currentDraftId(): string | null; setHostHandler(h: VaHostHandler | null): void; handler(): VaHostHandler | null }
```
- Produces(iframe 안): `installHost(deps: VaDeps): VaHost`(`window.rhwpStudio.host`에 얼려 둔다), `installLinkShim(win: Window, open: (href: string) => void): () => void`.
- Produces(앱 쪽 studio-host.ts): `studioUrl(wasmUrl: string): string`, `seedStudioTheme(storage: Storage, mode: ThemeMode): void`, `createStudioFrame(url: string): HTMLIFrameElement`, `handshake(target: Window, o: { sessionId: string; retryMs: number; timeoutMs: number; origin: string }): Promise<MessagePort>`, `class RpcClient { constructor(port: MessagePort, sessionId: string); call<T>(method: string, params?: unknown, transfer?: Transferable[]): Promise<T>; onEvent(l: (event: string, payload: unknown) => void): () => void; close(): void }`, `class RpcError extends Error { code: string }`, `class StudioConnectError extends Error { reason: "timeout" | "load" | "rejected" | "no-host" }`, `interface StudioConnection { frame: HTMLIFrameElement; rpc: RpcClient; host: VaHost; dispose(): void }`, `connectStudio(container: HTMLElement, o: { wasmUrl: string; handler: VaHostHandler; timeoutMs?: number; retryMs?: number }): Promise<StudioConnection>`, `watchTheme(root: HTMLElement, host: Pick<VaHost, "setThemeMode">, mode: () => ThemeMode): () => void`.
- RPC 메서드: `ready`, `loadFile{ data, fileName, skipUnsavedGuard: true, suppressDialogs: true }` → `{ pageCount }`, `notifySaved{ fileName? }` → `{ ok, wasDirty }`, `automation.execute{ id, params?, allowDialog? }`. 요청 형식은 `rhwp-request{version:1, sessionId, id, method, params}`, 응답 형식은 `rhwp-response{id, result?, error?:{code, message}}`, 이벤트는 `rhwp-event{event, payload}`. `chrome.set`은 부르지 않는다. embed 기본값이 메뉴·도구 상자·상태줄 모두 보임이고 spec 화면도 그대로 보이기 때문이다(capability `chrome-v1`만 협상한다).
- 테스트 도우미(`tests/studio-fakes.ts`): `fakeAutomation(ctx?: Partial<EditorContextLike>)`는 `AutomationLike`에 `enabled: Record<string, boolean>`(등록되지 않은 id의 `isEnabled` 값, 기본 true), `calls: [id, params, opts][]`, `menuOrder(menuId): string[]`(`position: "top"`이면 앞에 넣는다), `shortcut(id)`, `label(id)`를 더한다. 등록된 `ext:*`의 `isEnabled`는 `canExecute(getContext())`이고, `execute`는 기록한 뒤 그 명령을 실행한다. `fakeEventBus()`는 `emit(event, payload)`를 더한다. `fakeWasm()`의 export 함수는 `vi.fn`이다. `fakeDeps()`는 이 셋과 `dirty`·`autosave`·`setThemeMode`(`vi.fn`)를 묶어 돌려준다.

- [ ] **Step 1: iframe 쪽 실패 테스트**(`hwp-studio-ext-host.test.ts`)
```ts
const host = installHost(fakeDeps());
expect(Object.isFrozen(window.rhwpStudio.host)).toBe(true);
bus.emit("document-dirty-changed", { dirty: true }); expect(listener).toHaveBeenCalledWith(true); off(); /* 다시 emit해도 호출 없음 */
host.exportWithReport("hwpx"); expect(wasm.exportHwpxWithReport).toHaveBeenCalled();
expect(automation.isEnabled("ext:va-save")).toBe(false);              // handler 전
host.setHostHandler(handler);  expect(automation.isEnabled("ext:va-save")).toBe(true);
handler.disabledReason = () => "저장하는 중입니다"; expect(automation.isEnabled("ext:va-save")).toBe(false);
automation.execute("ext:va-finish"); expect(handler.run).toHaveBeenCalledWith("finish");
expect(menuOrder("file").slice(0, 5)).toEqual(["ext:va-open", "ext:va-save", "ext:va-save-as", "ext:va-open-backups", "ext:va-finish"]);
expect(shortcut("ext:va-open")).toBe("Alt+O"); /* Alt+S, Alt+V */
expect(fileCommandOf("ext:va-save-as")).toBe("save-as"); expect(fileCommandOf("ext:va-print")).toBeNull();
// links
const w = window.open("about:blank"); w.location.replace("https://a.example/"); expect(open).toHaveBeenCalledWith("https://a.example/");
window.open("https://b.example/"); expect(original).toHaveBeenCalledWith("https://b.example/");
```
- [ ] **Step 2: 앱 쪽 실패 테스트**(`hwp-studio-host.test.ts`)
```ts
expect(studioUrl("/assets/rhwp_bg-1.wasm")).toBe("/hwp-studio/index.html?chrome=embed&lang=ko&wasm=%2Fassets%2Frhwp_bg-1.wasm");
seedStudioTheme(empty, "dark"); expect(JSON.parse(empty.getItem("rhwp-settings")!)).toEqual({ version: 1, theme: { mode: "dark", skin: "default", skinChosen: false } });
// 기존 {version:1, theme:{mode:"light", skin:"x", skinChosen:true}, other:1} → mode만 "dark", 나머지 그대로. "{"(깨진 값) → 새 값.
expect(createStudioFrame(u).getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-modals");
expect(createStudioFrame(u).title).toBe("한글 편집");
// handshake: 가짜 target이 두 번째 시도에만 port로 {type:"rhwp-connected", version:1, sessionId} 응답 → resolve, 받은 port는 시도마다 다름
expect(sent[0]).toEqual([{ type: "rhwp-connect", version: 1, sessionId: "s", capabilities: ["transferable-array-buffer", "notify-saved-v1", "automation-v1", "chrome-v1", "document-change-events-v1", "command-error-v1"] }, location.origin]);
// vi.useFakeTimers: 응답 없음 10s → StudioConnectError reason "timeout"; rhwp-connect-error → "rejected"
// RpcClient: result 반환, error → RpcError(code,message), id 증가, 다른 sessionId 응답 무시, rhwp-event → onEvent("documentChanged", p)
// connectStudio: iframe "error" 이벤트 → "load" 그리고 container에 iframe 없음; 연결됐지만 contentWindow.rhwpStudio 없음 → "no-host"
// watchTheme: root의 data-theme을 바꾸면 setThemeMode(mode()) 호출
```
- [ ] **Step 3:** `npx vitest run tests/hwp-studio-ext-host.test.ts tests/hwp-studio-host.test.ts` → FAIL.
- [ ] **Step 4: 구현.** 스파이크 `va-host.ts`를 참고한다. `onDirtyChanged`는 `eventBus.on("document-dirty-changed", c => l(c.dirty))`이고, `currentDraftId`는 `deps.autosave.getCurrentDraftId()`다. `ext:va-*`의 `canExecute`는 handler가 있고 `handler.disabledReason(cmd) === null`일 때 참이다. 파일 메뉴는 `addMenuItem({ menuId: "file", position: "top" })`로 역순으로 등록한다. 링크 shim에서 `about:blank`이면 가짜 창을 돌려주고, 그 창의 `location.replace`·`location.href` 대입은 `open(href)`를 부른다. 링크의 scheme 검사는 앱 쪽(T7 `openExternalLink`)이 맡는다. `connectStudio`가 실패하면 iframe을 지우고 reject한다. `index.ts`의 `installVa`는 `installHost`와 `installLinkShim(window, href => host.handler()?.openExternal(href))`를 부른다. 파일 메뉴 문구(열기…, 저장, 다른 이름으로 저장…, 백업 폴더 열기, 편집 끝내기)는 strings.ts에 둔다.
- [ ] **Step 5:** 두 테스트 → PASS.
- [ ] **Step 6: Commit**
```bash
git add src/office/hwp/studio-ext src/office/hwp/edit/studio-host.ts src/ui/strings.ts tests/studio-fakes.ts tests/hwp-studio-ext-host.test.ts tests/hwp-studio-host.test.ts
git commit -m "feat: add hwp studio embed client"
```

### Task 7: 편집 모드

**Files:**
- Create: `src/office/hwp/open-worker.ts`, `src/office/hwp/edit/edit-mode.ts`
- Modify: `src/office/hwp/viewer.ts:28-67`(이동), `:70-94`(mount·편집 버튼), `:201-250`(리스너 → `readView`), `src/office/links.ts:19-23`(`openExternalLink`로 추출), `src/ui/strings.ts`, `scripts/check-bundle.mjs`(상수와 `checkManifest` 79~102행)
- Test: `tests/hwp-edit-mode.test.ts`, `tests/hwp-viewer.test.ts`, `tests/check-bundle.test.ts`, `tests/office-links.test.ts`

**Interfaces:**
- Consumes: T6 `connectStudio`, `seedStudioTheme`, `watchTheme`, `VaHostHandler`, `StudioConnectError`.
- Produces:
```ts
// open-worker.ts
export function openInWorker(bytes: ArrayBuffer): Promise<{ worker: Worker; sizes: PageSize[] }>;
export function failureMessage(code: FailureCode): string;
// viewer.ts
export function readView(root: HTMLElement, bytes: ArrayBuffer, sizes: PageSize[], worker: Worker): { dispose(): void };
// links.ts: followLink의 URL 해석·scheme 검사·열기·실패 alert를 옮긴다. followLink는 이 함수를 부른다.
export function openExternalLink(href: string): void;
// edit-mode.ts (HwpContainer = "hwpx" | "hwp" | "hwp3", src/office/hwp/guard.ts:3)
export interface EditOptions { path: string; name: string; bytes: Uint8Array; format: HwpContainer;
  onExit(next: { path: string; name: string; bytes: Uint8Array }): void }
export interface EditSession { readonly dirty: boolean; leave(): Promise<boolean>; dispose(): void }
export function enterEdit(root: HTMLElement, o: EditOptions): Promise<EditSession>;
export const EDIT_MAX_BYTES = 100 * 1024 * 1024;
```
- strings: `HWP_EDIT = "편집"`, `HWP_EDIT_TITLE = "편집 모드"`, `HWP_EDIT_FAILED = "편집 화면을 열지 못했습니다."`, `HWP_HWP3_SAVE_AS = "이전 형식(HWP 3) 문서는 다른 이름으로 저장만 할 수 있습니다."`.

- [ ] **Step 1: 실패 테스트**(`hwp-edit-mode.test.ts`: `vi.mock` platform, studio-host)
```ts
// 편집 버튼: textButton("편집", "secondary", { title: "편집 모드" }), documentBar toggle 자리
// 암호·DRM·열기 실패·EDIT_MAX_BYTES 초과 → 버튼 disabled
// 진입: loadFile 호출 params = { data: <원본 복사본>, fileName: name, skipUnsavedGuard: true, suppressDialogs: true }; documentBar 숨김
// RF4: connectStudio가 StudioConnectError("timeout") reject → alert(HWP_EDIT_FAILED + 상세), container에 iframe 없음,
//      openInWorker가 원본과 같은 바이트로 다시 호출, 읽기 화면 .hwp-pages 존재. "load"도 같은 결과
// 제목: host dirty true → setWindowTitle("● sample.hwpx"), false → "sample.hwpx"
// 가드: lockUpdateInput(true) 뒤 iframe.closest("[inert]") !== null
// 닫기: dirty일 때 onCloseRequested 콜백 → confirmDiscard(DISCARD_CLOSE, "닫기"); 승인 → iframe부터 제거
// beforeunload: dirty이고 승인 전이면 preventDefault
// HWP3: warning 배너 HWP_HWP3_SAVE_AS
// 링크: handler.openExternal("https://a.example/") → platform.openExternal 호출
```
`office-links.test.ts`: `openExternalLink`는 `https:`·`http:`·`mailto:`만 `platform.openExternal`로 넘긴다. `javascript:alert(1)`, `file:///C:/x`, URL이 아닌 값은 아무것도 하지 않는다. `openExternal`이 reject하면 `alert(errorMessage(err))`를 부른다.
`hwp-viewer.test.ts`에 추가: `readView(...).dispose()` 뒤 window Ctrl+A keydown이 선택을 바꾸지 않고, `worker.terminate`가 호출되며, 예약된 애니메이션 프레임이 취소된다.
`check-bundle.test.ts`에 추가: 한글 뷰어 청크가 `src/office/hwp/edit/edit-mode.ts`를 정적 `imports`로 가지면 오류, 매니페스트에 편집 청크가 없으면 오류.
- [ ] **Step 2:** 세 테스트 파일 → FAIL.
- [ ] **Step 3: 구현.** `openInWorker`·`failureMessage`를 옮기고 viewer.ts에서 다시 export한다. `readView`는 AbortController 하나로 copy(document, 211행), Ctrl+A keydown(window, 220), pointerup(document, 239), blur(window, 240), selectionchange(document, 241), resize(window, 246~250), unload(window, 201)를 묶는다. `dispose`는 abort, 워커 종료, `frame`·resize 프레임 취소를 한다. 뷰어는 `import("./edit/edit-mode")`로 편집 모드를 lazy 로드한다. 가드는 `mount`에서 한 번 건다: `registerUpdateGuard(() => session?.dirty ?? false, …)`, `onCloseRequested`, `beforeunload`. `enterEdit`의 순서는 `seedStudioTheme(localStorage, currentMode())` → `connectStudio` → `ready` → `loadFile` → `watchTheme` → `setHostHandler`다. 이 Task의 handler에서 `run`은 `finish`만 처리하고(dirty면 `confirmDiscard(DISCARD)`), 나머지 명령은 T8에서 붙인다. handler의 `openExternal`은 `openExternalLink`다. check-bundle에는 `HWP_EDIT = "src/office/hwp/edit/edit-mode.ts"`를 더하고 `FORBIDDEN_HWP`에 `hwp\/edit\/edit-mode`를 넣는다.
- [ ] **Step 4:** 세 테스트 파일 → PASS. `npm run build && npm run check:bundle` → 성공.
- [ ] **Step 5: 실제 앱 확인.** `npm run tauri dev`로 scratchpad에 복사한 `tests/fixtures/hwp/sample.hwpx`를 연다. 편집 → 입력 → 편집 끝내기(버리기)를 해 보고, 콘솔에 CSP 위반이 0개인지 본다. 메일 링크(`location.assign`)가 shim으로 가는지도 본다.
- [ ] **Step 6: Commit**
```bash
git add src/office/hwp/open-worker.ts src/office/hwp/viewer.ts src/office/hwp/edit/edit-mode.ts src/office/links.ts src/ui/strings.ts scripts/check-bundle.mjs tests/hwp-edit-mode.test.ts tests/hwp-viewer.test.ts tests/check-bundle.test.ts tests/office-links.test.ts
git commit -m "feat: add hwp edit mode"
```

### Task 8: 확인 저장과 백업

**Files:**
- Create: `src/office/hwp/edit/save.ts`, `loss.ts`, `backup.ts`, `hash.ts`, `src-tauri/src/hwp_backup.rs`
- Modify: `src-tauri/src/lib.rs`(mod 선언, `generate_handler!` 419행, setup 442행), `src/platform.ts`(32~55행 근처), `src/office/hwp/edit/edit-mode.ts`(handler 연결), `src/ui/strings.ts`
- Test: `tests/hwp-save.test.ts`, `tests/hwp-loss.test.ts`, `tests/hwp-backup.test.ts`, `hwp_backup.rs`의 `#[cfg(test)] mod tests`

**Interfaces:**
- Consumes: T7 `openInWorker`, `EditSession`; T6 `VaHost.exportWithReport`, `RpcClient.call("notifySaved")`.
- Produces:
```ts
// hash.ts / backup.ts
export function sha256Hex(data: Uint8Array | string): Promise<string>;
export function backupKey(path: string): Promise<string>;              // sha256Hex(path).slice(0, 16)
export function backupName(name: string, now: Date): string;           // "<stem>.<yyyyMMdd-HHmmss>.<ext>"
// loss.ts
export type LossCode = "binaryContentEmptied" | "controlOmitted" | "metadataReduced";
export interface ContentLossRecord { code: LossCode; subject: "binaryData" | "control" | "fieldParameters"; path: string;
  reason: "resourceReadFailedOrLimitExceeded" | "storedCompressionMismatch" | "rawPassthroughUnavailable" | "unsupportedByOutputFormat"; resourceId?: number }
export interface ContentLossReport { schemaVersion: 1; count: number; losses: ContentLossRecord[] }
export function parseLossReport(v: unknown): ContentLossReport | null;
export function lossKey(r: ContentLossRecord): string;                 // (code, subject, reason, resourceId), path 제외
export function newLosses(r: ContentLossReport, accepted: Set<string> | null): ContentLossRecord[];
export function lossLines(rs: ContentLossRecord[]): string[];
// save.ts
export interface SaveState { path: string; name: string; base: Uint8Array; format: "hwp" | "hwpx"; saveAsOnly: string | null; accepted: Set<string> | null; backedUp: boolean }
export interface SaveIo { exportWithReport(f: "hwp" | "hwpx"): Promise<ExportReport>; studioPageCount(): Promise<number>; verifyPages(b: Uint8Array): Promise<number>;
  backup(path: string, name: string, data: Uint8Array): Promise<void>; writeChecked(path: string, expected: Uint8Array, data: Uint8Array): Promise<boolean>;
  writeNew(path: string, data: Uint8Array): Promise<void>; read(path: string): Promise<Uint8Array>; notifySaved(name: string): Promise<void>;
  deleteDraft(): Promise<void>; pickPath(name: string, format: "hwp" | "hwpx"): Promise<string | null>; confirmLoss(lines: string[]): Promise<boolean>;
  confirmUnverified(path: string): Promise<boolean>; alert(t: string): Promise<void>; notice(t: string, kind: "info" | "warning"): Promise<void>;
  toast(t: string): void; addRecent(path: string): void; setTitle(name: string, dirty: boolean): void }
export type SaveResult = "saved" | "saved-as" | "unchanged" | "cancelled" | "failed" | "conflict" | "written-unverified";
export function createSaver(state: SaveState, io: SaveIo, dirty: () => boolean): { save(): Promise<SaveResult>; saveAs(): Promise<SaveResult>; readonly state: SaveState };
// platform.ts
hwpBackup(key: string, name: string, data: Uint8Array): Promise<string>;  hwpBackupDir(key: string): Promise<string>;
```
```rust
#[tauri::command] pub async fn hwp_backup(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String>;
#[tauri::command] pub fn hwp_backup_dir(app: tauri::AppHandle, key: String) -> Result<String, String>;
pub fn valid_backup_key(key: &str) -> bool;
pub fn valid_backup_name(name: &str) -> bool;
pub fn write_backup(dir: &Path, name: &str, data: &[u8], keep: usize) -> io::Result<PathBuf>;
pub fn prune_backups(root: &Path, now: SystemTime, keep: usize, max_age: Duration) -> io::Result<usize>;
```
- strings: `HWP_LOSS_SAVE_AS`, `HWP_RECOVERED_HWP_SAVE_AS`, `HWP_RECOVERED_CHANGED_SAVE_AS`, `HWP_EXPORT_FAILED`, `HWP_LOSS_UNREADABLE`, `HWP_VERIFY_FAILED`, `HWP_PAGES_DIFFER(a: number, b: number)`, `HWP_BACKUP_FAILED`, `HWP_REREAD_DIFFERS`, `HWP_UNVERIFIED = "확인하지 못한 파일입니다"`, `HWP_LOSS_CONFIRM = "다음 내용이 빠진 채 저장됩니다."`, `HWP_SAVE_ANYWAY = "그래도 저장"`, `HWP_SAVE_AS_TYPE = "HWP 또는 HWPX 파일로만 저장할 수 있습니다."`, `HWP_SAVING = "저장하는 중입니다"`. 문장은 HANDOFF "새 문구 초안"을 그대로 쓴다.

- [ ] **Step 1: 해시·백업 이름·손실 실패 테스트**(`hwp-backup.test.ts`, `hwp-loss.test.ts`)
```ts
expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
expect(await backupKey("C:/a/보고서.hwpx")).toMatch(/^[0-9a-f]{16}$/);
expect(await backupKey("C:/a/보고서.hwpx")).not.toBe(await backupKey("C:/b/보고서.hwpx"));   // RF3
expect(backupName("보고서.hwpx", new Date(2026, 11, 3, 9, 5, 7))).toBe("보고서.20261203-090507.hwpx");
expect(parseLossReport(valid)).toEqual(valid);
for (const bad of [{ ...valid, schemaVersion: 2 }, { ...valid, count: 9 }, withCode("x"), withResourceId(-1), withExtraField]) expect(parseLossReport(bad)).toBeNull();
expect(lossKey({ ...r, path: "a" })).toBe(lossKey({ ...r, path: "b" }));
expect(lossLines([emptied, emptied, omitted])).toEqual(["첨부 데이터 2개의 내용을 비웁니다", "개체 1개를 뺍니다"]);   // metadataReduced → "필드 설정 N개의 정보를 줄입니다"
```
- [ ] **Step 2: 저장 실패 테스트**(`hwp-save.test.ts`, 모든 `SaveIo`는 `vi.fn`)
```ts
// dirty false → "unchanged", exportWithReport 미호출
// export 예외 → alert(HWP_EXPORT_FAILED), "failed", writeChecked 미호출
// RF5: contentLoss.schemaVersion 2 → alert(HWP_LOSS_UNREADABLE), "failed", 쓰기 없음
// accepted null(처음 원본) + 손실 → alert(HWP_LOSS_SAVE_AS) 후 pickPath 호출(다른 이름으로 저장 전환)
// saveAsOnly = HWP_HWP3_SAVE_AS → alert(그 문구) 후 pickPath
// verifyPages 3 vs studioPageCount 4 → alert(HWP_PAGES_DIFFER(4, 3)), 쓰기 없음; verifyPages 예외 → alert(HWP_VERIFY_FAILED)
// 저장 두 번 → backup 1회; backup reject → alert(HWP_BACKUP_FAILED), 쓰기 없음
// writeChecked false → notice(CONFLICT_RELOAD, "warning"), "conflict"
// 다시 읽기 다름 → alert(HWP_REREAD_DIFFERS), state.base = 다시 읽은 바이트, deleteDraft 미호출
// 성공 → state.base = 새 바이트, notifySaved(name), deleteDraft, setTitle(name, false), toast(SAVED), "saved"
// saveAs ".docx" → alert(HWP_SAVE_AS_TYPE), "cancelled"; pickPath null → "cancelled"
// saveAs 성공 → path·name·format 갱신, saveAsOnly null, backedUp false, accepted = 이번 키, addRecent(path), "saved-as"
// saveAs 후 같은 손실 저장 → confirmLoss 미호출; 새 손실 → confirmLoss(새 손실 줄만), 취소면 "cancelled"
// saveAs 확인 실패 + confirmUnverified true → writeNew, toast(경로 포함), addRecent 미호출, "written-unverified"
```
- [ ] **Step 3: Rust 실패 테스트**(`hwp_backup.rs`)
```rust
assert!(valid_backup_key("0123456789abcdef")); assert!(!valid_backup_key("0123456789ABCDEF")); assert!(!valid_backup_key("0123456789abcde"));
assert!(valid_backup_name("보고서.20261203-090507.hwpx"));
for bad in ["a/b.20261203-090507.hwp", "a\\b.20261203-090507.hwp", "C:x.20261203-090507.hwp", "a\u{1}.20261203-090507.hwp",
            "a.2026120-090507.hwp", "a.20261203-090507.doc"] { assert!(!valid_backup_name(bad)); }
assert!(!valid_backup_name(&format!("{}.20261203-090507.hwp", "가".repeat(90))));   // 255바이트 초과
// write_backup 7회(시각 다른 이름) → 폴더에 최신 5개; 같은 이름 두 번 → Err(AlreadyExists)
// prune_backups: mtime 31일 전 파일 삭제, 1일 전 유지, 빈 폴더 삭제, 반환값 = 지운 파일 수 (File::set_modified 사용)
```
- [ ] **Step 4:** `npx vitest run tests/hwp-backup.test.ts tests/hwp-loss.test.ts tests/hwp-save.test.ts` → FAIL. `cargo +1.99.0 test --manifest-path src-tauri/Cargo.toml hwp_backup` → FAIL.
- [ ] **Step 5: 구현.** 저장 순서는 HANDOFF T8의 1~9단계를 그대로 따른다. 다른 이름으로 저장할 때는 확장자로 형식을 정하고, hwp·hwpx가 아니면 `alert`를 띄운다. `hwp_backup`은 헤더를 `decode_path_header`(lib.rs 136~146행)로 읽고, 키·이름을 검증한 뒤 `create_new`로 쓰고 5개를 남긴다. `hwp_backup_dir`은 키 폴더가 있으면 그 폴더를, 없으면 루트를 만들어 돌려준다. setup(442행)에서 `std::thread::spawn`으로 `prune_backups(root, SystemTime::now(), 5, 30일)`을 돌린다. edit-mode handler에 다음을 붙인다: `save`/`save-as` → saver, `open` → `window.dispatchEvent(new CustomEvent(OPEN_EVENT))`, `open-backups` → `platform.openWithDefaultApp(await platform.hwpBackupDir(await backupKey(path)))`. 저장하는 동안 `disabledReason`은 save·save-as·finish에 `HWP_SAVING`을 돌려준다. `verifyPages`는 바이트를 복사해 `openInWorker`에 넘기고, `sizes.length`를 얻은 뒤 워커를 종료한다. `io.backup(path, name, data)`는 `platform.hwpBackup(await backupKey(path), backupName(name, new Date()), data)`이고 돌려받은 경로는 쓰지 않는다. `SaveState`를 만들 때 `EditOptions.format`이 `"hwp3"`이면 `format: "hwp"`, `saveAsOnly: HWP_HWP3_SAVE_AS`로 둔다.
- [ ] **Step 6:** Step 4의 명령 → PASS. clippy → 경고 0.
- [ ] **Step 7: 실측(메모리·시간).** scratchpad에서 sample.hwpx 사본에 큰 이미지를 넣어 50 MiB가 넘는 문서를 만든다. `tauri dev`에서 편집에 들어가며 WebView2 프로세스 메모리 합계와 진입 시간을 잰다. 1 GiB 넘게 늘거나 10초를 넘으면 `EDIT_MAX_BYTES`를 낮추고 info 배너로 이유를 알린다. 잰 값은 커밋 본문에 적는다.
- [ ] **Step 8: Commit**
```bash
git add src/office/hwp/edit src-tauri/src/hwp_backup.rs src-tauri/src/lib.rs src/platform.ts src/ui/strings.ts tests/hwp-save.test.ts tests/hwp-loss.test.ts tests/hwp-backup.test.ts
git commit -m "feat: add verified hwp save with backups"
```

### Task 9: 초안 복구

**Files:**
- Create: `src/office/hwp/edit/recovery.ts`
- Modify: `src/office/hwp/viewer.ts`(mount: `pruneDrafts`, 배너, 편집 버튼의 복구 질문), `src/office/hwp/edit/edit-mode.ts`(heartbeat, `pendingRecovery`), `src/ui/strings.ts`
- Test: `tests/hwp-recovery.test.ts`, `tests/hwp-viewer.test.ts`

**Interfaces:**
- Consumes: T8 `sha256Hex`, `SaveState.saveAsOnly`; T6 `VaHost.currentDraftId`.
- Produces:
```ts
export interface DraftRecord { id: string; fileName: string; sourceFormat: string; savedAt: number; byteLength: number; data: ArrayBuffer; dirtyReason?: string; protection?: unknown }
export interface DraftStore { get(id: string): Promise<DraftRecord | null>; delete(id: string): Promise<void> }
export interface DraftEntry { draftId: string; path: string; sha256: string; format: "hwp" | "hwpx"; time: number }
export interface FoundDraft { entry: DraftEntry; record: DraftRecord; changed: boolean }
export const BEAT_MS = 5000, BEAT_EXPIRE_MS = 15000;          // 키 "va.hwp.drafts.v1:<id>", "va.hwp.beat.v1:<id>"
export function idbDraftStore(factory?: IDBFactory): DraftStore;  // DB가 없으면 만들지 않고 null
export function recordDraft(s: Storage, e: DraftEntry): void;
export function forgetDraft(s: Storage, draftId: string): void;
export function beat(s: Storage, draftId: string, now: number): void;
export function findDraft(s: Storage, store: DraftStore, path: string, currentSha: string, now: number): Promise<FoundDraft | null>;
export function pruneDrafts(s: Storage, store: DraftStore, now: number): Promise<void>;   // 30일
// EditOptions에 추가: recover?: FoundDraft
```
- strings: `HWP_DRAFT_FOUND(time: string, changed: boolean)`(뒤에 " 그 뒤 파일이 바뀌었습니다."를 붙이는 경우), `HWP_RECOVER = "복구"`, `HWP_DISCARD_EDIT = "버리고 편집"`.

- [ ] **Step 1: 실패 테스트**(`hwp-recovery.test.ts`)
```ts
recordDraft(s, e); expect((await findDraft(s, store, e.path, e.sha256, t))?.entry).toEqual(e);
beat(s, e.draftId, t - 10_000); expect(await findDraft(s, store, e.path, e.sha256, t)).toBeNull();    // 다른 창이 편집 중
beat(s, e.draftId, t - 20_000); expect(await findDraft(...)).not.toBeNull();                        // 만료
store.get → { ...rec, protection: {} } → findDraft null
expect((await findDraft(s, store, e.path, "other-sha", t))?.changed).toBe(true);
// pruneDrafts: 31일 지난 항목은 localStorage와 store에서 삭제, 1일 항목은 유지
// RF2: 창 A가 d1, 창 B가 d2를 같은 path로 기록 → A 세션의 저장·버리기 뒤 store.delete는 d1만, d2 항목은 남음
// 창 닫기에서 confirmDiscard(DISCARD_CLOSE)를 "닫기"로 확인 → store.delete(d1)·forgetDraft(d1)
// 업데이트 재시작: registerUpdateGuard의 approved(true) 뒤 beforeunload·unload → store.delete 미호출, 색인 유지
// idbDraftStore(가짜 IDBFactory): onupgradeneeded면 transaction.abort() 호출, get → null
```
`hwp-viewer.test.ts`에 추가: 초안이 있으면 `.va-banner[data-kind="warning"]`에 "저장하지 않은 편집 내용이 있습니다"가 있고 버튼은 [복구] [버리기]다. 편집 버튼을 누르면 `showDialog`의 버튼은 [복구, 버리고 편집, 취소]이고 `defaultValue`·`cancelValue`는 취소 값이다. 복구로 연 세션은 `host.isDirty()`가 false여도 `dirty`가 true다(`pendingRecovery`).
- [ ] **Step 2:** `npx vitest run tests/hwp-recovery.test.ts tests/hwp-viewer.test.ts` → FAIL.
- [ ] **Step 3: 구현.** 세션은 heartbeat 때마다 `host.currentDraftId()`를 읽어 새 ID면 `recordDraft`하고 자기 `draftIds`에 더한다. 저장 성공이나 버리기 때는 자기 ID만 `store.delete` + `forgetDraft`한다. 복구는 `loadFile{data: record.data, fileName}` 뒤 `pendingRecovery = true`로 둔다. `saveAsOnly`는 원본이 hwpx면 `HWP_RECOVERED_HWP_SAVE_AS`, 원본 sha가 바뀌었으면 `HWP_RECOVERED_CHANGED_SAVE_AS`다. 시각 표시는 주입된 `formatTime`을 쓴다. studio 자체 복구 창(main.ts 2024행)이 embed에서 뜨지 않는지, `beginDocument(..., { discardPreviousDraft: true })`(1894·2083행)가 우리 흐름을 깨지 않는지 코드로 확인하고 결과를 커밋 본문에 적는다.
- [ ] **Step 4:** Step 2 명령 → PASS.
- [ ] **Step 5: 실제 앱 확인.** 편집 중에 프로세스를 끈 뒤 다시 열면 배너가 보이고, 복구 → Ctrl+S가 "변경 없음"으로 끝나지 않는다.
- [ ] **Step 6: Commit**
```bash
git add src/office/hwp/edit/recovery.ts src/office/hwp/edit/edit-mode.ts src/office/hwp/viewer.ts src/ui/strings.ts tests/hwp-recovery.test.ts tests/hwp-viewer.test.ts
git commit -m "feat: add hwp draft recovery"
```

### Task 10: 한글 2024식 단축키

**Files:**
- Create: `src/office/hwp/studio-ext/keys.ts`
- Modify: `src/office/hwp/studio-ext/index.ts`, `src/office/hwp/edit/edit-mode.ts`(`appKey` 재전송), 조건부로 `src-tauri/Cargo.toml`·`src-tauri/src/lib.rs:352-356`
- Test: `tests/hwp-studio-ext-keys.test.ts`

**Interfaces:**
- Consumes: T6 `VaHost.handler()`, `AutomationLike`.
- Produces: `installKeys(win: Window, env: { automation: AutomationLike; handler(): VaHostHandler | null }): () => void`, `captionCommand(ctx: EditorContextLike): "table:caption-toggle" | "insert:caption-toggle" | null`, `CHORD: Readonly<Record<string, string>>`, `registerCaption(automation: AutomationLike): void`(`ext:va-caption`, 라벨 "캡션 넣기").

- [ ] **Step 1: 실측.** `npm run tauri dev` + cua(백그라운드 UIA)로 편집 화면에서 Ctrl+N, Ctrl+Shift+R, Ctrl+P, F10, F5, Ctrl+F1, Alt 단독을 눌러 본다. WebView2가 먼저 처리하는 키(새 창, 강제 새로고침, 인쇄, 캐럿 브라우징 등)를 표로 적는다. 새는 키가 있으면 사용자에게 `webview2-com = "=0.39.1"` 직접 의존성 승인을 묻는다. 승인되면 `create_window_mode`에 Windows 한정 `with_webview` → `SetAreBrowserAcceleratorKeysEnabled(false)`를 넣고 다시 잰다. 거절되면 그 키를 이 Task 범위에서 빼고 릴리스 노트 메모에 남긴다.
- [ ] **Step 2: 실패 테스트**
```ts
// 파일 키(항상 소비, preventDefault): Ctrl+S·Alt+S → execute("ext:va-save"); Ctrl+Shift+S → "ext:va-save-as"; Ctrl+O·Alt+O → "ext:va-open"; Ctrl+P·Alt+P → "ext:va-print"
// RF1: KeyS ctrl, isComposing true → 즉시 실행 없음; compositionend + vi.runAllTimers() → execute("ext:va-save") 정확히 1회. keyCode 229도 같음
// Alt+V → 650ms 안에 KeyT → "view:border-transparent"; 다른 키 → 삼키고 "ext:va-save-as"; 650ms 경과 → "ext:va-save-as"
// 앱 키 Ctrl+Shift+O, F11, Ctrl+, → 소비, handler.appKey({ code, key, ctrlKey, shiftKey, altKey, metaKey })
// Ctrl+N 다음 KeyT/I/B/M/C/N/E/A/Z → table:create, insert:image, insert:textbox, insert:equation, ext:va-caption, insert:footnote, insert:endnote, table:split, table:attach ({ allowDialog: true })
// Ctrl+N 뒤 ShiftLeft keydown만 → 연속 유지; Ctrl+N 뒤 Shift+T → 연속 종료, 평소대로
// e.key를 자모("ㄴ", "ㅅ")나 "Process"로 바꿔도(keyCode·isComposing은 조합 아님) 위 표와 같은 명령: { code: "KeyS", key: "ㄴ", ctrlKey } → "ext:va-save"
// Ctrl+Shift+C/R/T → format:align-center/right/distribute; Ctrl+F10 → insert:symbols; Alt+Insert → table:insert-row-col; Alt+N → 소비만; F5 → 소비 안 함
// isEnabled false → 2024식 키는 defaultPrevented false
// .modal-overlay가 있거나 포커스가 "문서 편집 입력" 밖 input이면 2024식 키는 건너뛰고, 파일 키·앱 키는 처리
expect(captionCommand({ ...ctx, inCellSelectionMode: true })).toBe("table:caption-toggle");
expect(captionCommand({ ...ctx, inPictureObjectSelection: true })).toBe("insert:caption-toggle");
expect(captionCommand(ctx)).toBeNull();
```
- [ ] **Step 3:** `npx vitest run tests/hwp-studio-ext-keys.test.ts` → FAIL.
- [ ] **Step 4: 구현.** window capture에 리스너를 둔다(studio의 document capture보다 먼저 돈다). Ctrl+F1은 T13 전까지 소비하지 않는다. edit-mode의 `appKey`는 `new KeyboardEvent("keydown", init)`을 앱 최상위 `window`에 dispatch한다.
- [ ] **Step 5:** 테스트 → PASS. 승인을 받아 Rust를 고쳤다면 clippy·cargo test도 돌린다.
- [ ] **Step 6: 사용자 확인 요청.** 실제 한글 IME로 조합 중에 Ctrl+S를 눌렀을 때 마지막 글자가 저장에 들어가는지 사용자에게 확인을 부탁한다(RF1).
- [ ] **Step 7: Commit**
```bash
git add src/office/hwp/studio-ext/keys.ts src/office/hwp/studio-ext/index.ts src/office/hwp/edit/edit-mode.ts tests/hwp-studio-ext-keys.test.ts
git commit -m "feat: add hwp 2024 style shortcuts"
```
(승인받은 경우 `src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/src/lib.rs`도 넣는다.)

### Task 11: 한글 2024식 메뉴 배치

**Files:**
- Create: `src/office/hwp/studio-ext/menus.ts`, `src/office/hwp/studio-ext/studio-ext.css`
- Modify: `src/office/hwp/studio-ext/index.ts`, `src/ui/strings.ts`(탭 이름 "검토"·"그림"), `tests/tokens-css.test.ts:49`
- Test: `tests/hwp-studio-ext-menus.test.ts`(`vendor/rhwp/rhwp-studio/index.html`을 읽어 happy-dom에 넣는다)

**Interfaces:**
- Consumes: T10 `ext:va-caption`.
- Produces: `arrangeMenus(doc: Document): { update(ctx: EditorContextLike): void }`. 항목이 없으면 `Error("hwp menu item not found: <selector>")`를 던진다.

- [ ] **Step 1: 실패 테스트**
```ts
expect(menuIds()).toEqual(["file", "edit", "view", "insert", "format", "page", "review", "tool", "table", "picture"]);
expect(cmds("review")).toEqual(["edit:compare-documents", "edit:document-history"]); expect(cmds("edit")).not.toContain("edit:compare-documents");
expect(cmds("insert")[0]).toBe("table:create");
expect(cmds("insert")).toContain("ext:va-caption"); expect(doc.querySelector('[data-menu="insert"] .md-sub [data-cmd$="caption-toggle"]')).toBeNull();
expect(cmds("picture")).toEqual(["insert:rotate-cw", "insert:rotate-ccw", "insert:flip-horz", "insert:flip-vert", "format:object-properties", "insert:picture-delete"]);
// 모든 .menu-dropdown: 첫·마지막 자식이 .md-sep 아님, .md-sep 연속 없음
// 항목 하나를 지운 HTML → toThrow("hwp menu item not found: ")
// update({ inTable: true }) → .va-tab-table 보임, .va-tab-picture 숨김; 그림 탭이 열린 채 숨겨지면 document mousedown 1회
```
- [ ] **Step 2:** `npx vitest run tests/hwp-studio-ext-menus.test.ts` → FAIL.
- [ ] **Step 3: 구현.** `ext:va-caption` 항목은 형제 `.md-item`을 `cloneNode(true)`해서 `data-cmd`·이름·단축키 텍스트("Ctrl+N,C")만 바꾼다. 색은 `studio-ext.css`에 둔다: 표 라이트 `#1e7d32`·다크 `#6fcf73`, 그림 라이트 `#b35400`·다크 `#ffa24d`. 다크 선택자는 `:root[data-theme-effective="dark"]`다. `index.ts`는 `command-state-changed`, `picture-object-selection-changed`, `table-object-selection-changed`, `cursor-cell-changed`를 받을 때마다 `update(automation.getContext())`를 부른다. `tokens-css.test.ts` 49행의 파일 목록에서 `studio-ext.css`를 뺀다(studio 변수를 읽고 앱 tokens.css가 없는 문서라서다. 이 이유를 주석으로 남긴다).
- [ ] **Step 4:** 테스트 → PASS. 실제 앱에서 표 안에 커서를 두면 표 탭이 보이고, 그림을 고르면 그림 탭이 보인다.
- [ ] **Step 5: Commit**
```bash
git add src/office/hwp/studio-ext/menus.ts src/office/hwp/studio-ext/studio-ext.css src/office/hwp/studio-ext/index.ts src/ui/strings.ts tests/tokens-css.test.ts tests/hwp-studio-ext-menus.test.ts
git commit -m "feat: arrange hwp studio menus like hwp 2024"
```

### Task 12: 메뉴 키보드 탐색과 비활성 이유

**Files:**
- Create: `src/office/hwp/studio-ext/menu-keys.ts`, `src/office/hwp/studio-ext/menu-state.ts`
- Modify: `src/office/hwp/studio-ext/index.ts`, `src/ui/strings.ts`
- Test: `tests/hwp-studio-ext-menu-keys.test.ts`

**Interfaces:**
- Consumes: T11 메뉴 DOM, T6 `VaHostHandler.disabledReason`·`fileCommandOf`.
- Produces: `installMenuKeys(doc: Document, focusEditor: () => void): { focusFirst(): void; dispose(): void }`, `disabledReason(id: string, o: { registered: boolean; ctx: EditorContextLike; ownReason: string | null }): string`, `installMenuState(doc: Document, reason: (id: string) => string): () => void`.
- strings: `HWP_UNSUPPORTED = "이 버전에서는 지원하지 않습니다"`, `HWP_FORM_MODE = "양식 모드에서는 쓸 수 없습니다"`, `HWP_NO_DOCUMENT = "문서를 먼저 여세요"`, `HWP_NOT_HERE = "지금 위치에서는 쓸 수 없습니다"`.

- [ ] **Step 1: 실측.** 실제 앱에서 Alt 단독과 F10이 iframe 안 keydown/keyup으로 오는지 확인한다(T10 실측표에 덧붙인다). 오지 않으면 그 키는 메뉴 단축 버튼 `aria-keyshortcuts`에서 빼고 릴리스 노트 메모에 남긴다.
- [ ] **Step 2: 실패 테스트**
```ts
// Alt keydown→keyup(사이에 다른 키 없음) → 첫 .menu-title에 포커스; Alt+S 사이에 끼면 포커스 이동 없음; F10 → focusFirst
// role: #menu-bar "menubar", .menu-title "menuitem"(첫째만 tabindex 0), .menu-dropdown "menu", .md-sep "separator"
// ArrowRight → 다음 제목(열려 있으면 다음 제목에 mouseenter); ArrowDown/Enter/Space → 제목에 mousedown
// 열린 메뉴: ArrowDown/Up 순환, Home/End; .md-sub에서 ArrowRight → va-sub-open 클래스; ArrowLeft·Escape 한 단계 닫기; 맨 위 Escape → focusEditor 호출
// .disabled 항목: 포커스는 받고 Enter로 click 없음; 활성 항목 Enter → click dispatch; 숨은 탭(.va-tab-* hidden)은 건너뜀
expect(disabledReason("x:y", { registered: false, ctx, ownReason: null })).toBe("이 버전에서는 지원하지 않습니다");
expect(disabledReason("table:create", { registered: true, ctx: { ...ctx, isFormMode: true }, ownReason: null })).toBe("양식 모드에서는 쓸 수 없습니다");
expect(disabledReason("ext:va-save", { registered: true, ctx, ownReason: "저장하는 중입니다" })).toBe("저장하는 중입니다");
expect(disabledReason("table:create", { registered: true, ctx: { ...ctx, hasDocument: false }, ownReason: null })).toBe("문서를 먼저 여세요");
expect(disabledReason("table:split", { registered: true, ctx, ownReason: null })).toBe("지금 위치에서는 쓸 수 없습니다");
// installMenuState: 메뉴에 open 클래스가 붙으면 .disabled 항목에 aria-disabled="true", title=이유
```
- [ ] **Step 3:** `npx vitest run tests/hwp-studio-ext-menu-keys.test.ts` → FAIL.
- [ ] **Step 4: 구현.** `index.ts`의 `reason(id)`는 `registered`(`listCommands`)와 `getContext()`를 모으고, `ownReason`은 `fileCommandOf(id)`가 null이 아닐 때만 `handler()?.disabledReason(cmd) ?? null`로 채운다(파일 명령 다섯 개뿐이다. `ext:va-print`·`ext:va-caption`·`ext:va-toolbox-cycle`은 null). 그 뒤 `disabledReason`에 넘긴다. `focusEditor`는 `textarea[aria-label="문서 편집 입력"]`에 포커스를 준다.
- [ ] **Step 5:** 테스트 → PASS.
- [ ] **Step 6: Commit**
```bash
git add src/office/hwp/studio-ext/menu-keys.ts src/office/hwp/studio-ext/menu-state.ts src/office/hwp/studio-ext/index.ts src/ui/strings.ts tests/hwp-studio-ext-menu-keys.test.ts
git commit -m "feat: add keyboard navigation and disabled reasons to hwp menus"
```

### Task 13: Ctrl+F1 도구 상자 순환

**Files:**
- Create: `src/office/hwp/studio-ext/toolbox.ts`
- Modify: `src/office/hwp/studio-ext/keys.ts`(Ctrl+F1 소비), `src/office/hwp/studio-ext/index.ts`, `src/ui/strings.ts`, `tests/buttons.test.ts:39`
- Test: `tests/hwp-studio-ext-toolbox.test.ts`, `tests/hwp-studio-ext-keys.test.ts`

**Interfaces:**
- Produces: `type ToolboxStage = "all" | "format-only" | "none"`, `nextStage(s: ToolboxStage | null): ToolboxStage`, `currentStage(root: HTMLElement): ToolboxStage | null`, `cycleToolbox(root: HTMLElement, automation: AutomationLike): void`, `installToolbox(doc: Document, automation: AutomationLike): () => void`(`ext:va-toolbox-cycle` 등록).
- strings: `HWP_TOOLBOX_HIDE_BASIC = "기본 도구 상자 접기"`, `HWP_TOOLBOX_HIDE_FORMAT = "서식 도구 상자 접기"`, `HWP_TOOLBOX_SHOW = "도구 상자 펴기"`.

- [ ] **Step 1: 실패 테스트**
```ts
expect([nextStage("all"), nextStage("format-only"), nextStage("none"), nextStage(null)]).toEqual(["format-only", "none", "all", "all"]);
// 루트 data-toolbox-basic/format: shown+shown=all, hidden+shown=format-only, hidden+hidden=none, shown+hidden=null
// cycleToolbox: 가짜 automation의 view:toolbox-basic/format 실행이 루트 속성을 토글 → 다음 단계에 도달할 때까지만 실행
// 버튼: #menu-bar 마지막 자식, aria-keyshortcuts="Control+F1", aria-label은 단계 all→"기본 도구 상자 접기", format-only→"서식 도구 상자 접기", none→"도구 상자 펴기"; 속성 변경 시 갱신
// 도구 상자 .md-sub-panel 첫 항목 data-cmd="ext:va-toolbox-cycle"
// keys: Ctrl+F1 → execute("ext:va-toolbox-cycle"), defaultPrevented
```
- [ ] **Step 2:** `npx vitest run tests/hwp-studio-ext-toolbox.test.ts tests/hwp-studio-ext-keys.test.ts` → FAIL.
- [ ] **Step 3: 구현.** 버튼은 studio 문서에 만든다. 앱 `iconButton`은 base.css가 없는 문서라 쓰지 않는다. `tests/buttons.test.ts` 39행 `OWN`에 `office[\\/]hwp[\\/]studio-ext[\\/]toolbox`를 넣고 "studio 문서에는 base.css가 없다" 주석을 단다.
- [ ] **Step 4:** 테스트와 `npx vitest run tests/buttons.test.ts` → PASS.
- [ ] **Step 5: Commit**
```bash
git add src/office/hwp/studio-ext/toolbox.ts src/office/hwp/studio-ext/keys.ts src/office/hwp/studio-ext/index.ts src/ui/strings.ts tests/buttons.test.ts tests/hwp-studio-ext-toolbox.test.ts tests/hwp-studio-ext-keys.test.ts
git commit -m "feat: cycle hwp toolboxes with ctrl+f1"
```

### Task 14: 표 만들기 격자의 키보드 접근 (vendor 패치 4)

**Files:**
- Modify: `vendor/rhwp/rhwp-studio/src/ui/table-create-dialog.ts`, `vendor/rhwp/PATCH.md`
- Create: `vendor/rhwp/patches/04-table-grid-keyboard.patch`
- Test: `tests/hwp-studio-table-grid.test.ts`

- [ ] **Step 1: 실패 테스트.** vendor 파일의 대화상자 생성 함수를 import한다. `@/` import가 풀리지 않으면 `vite.config.ts`의 `test.alias`에 `/^@\//` → `vendor/rhwp/rhwp-studio/src/`를 더한다. wasm이 필요해 import가 끝내 안 되면 이 테스트는 만들지 않는다. 그 경우 Step 4 실제 앱 확인으로 대신하고 PATCH.md에 그 이유를 적는다.
```ts
// 8×10 격자의 칸은 button, 이름 "3줄 4칸 표 만들기"; 처음 포커스는 줄 수 입력칸, Tab으로 격자 진입
// ArrowRight/Down 이동, 가장자리에서 멈춤; "C × R" 표시는 aria-live="polite"
// Enter·Space·click → 해당 크기로 표 생성 콜백, 첫 칸에 커서
```
- [ ] **Step 2:** 테스트 → FAIL.
- [ ] **Step 3: 구현과 패치.** vendor 파일을 Edit로 고치고 `git diff --output=vendor/rhwp/patches/04-table-grid-keyboard.patch -- vendor/rhwp/rhwp-studio/src/ui/table-create-dialog.ts`로 패치를 만든다. PATCH.md에는 "upstream 제안 후보"로 적는다. `node scripts/vendor-rhwp-studio.mjs`를 다시 돌려도 결과가 같아야 한다.
- [ ] **Step 4:** 테스트 → PASS. 실제 앱에서 Ctrl+N,T → 방향키 → Enter로 표가 만들어진다.
- [ ] **Step 5: Commit**
```bash
git add vendor/rhwp tests/hwp-studio-table-grid.test.ts vite.config.ts
git commit -m "fix: make the hwp table grid keyboard accessible"
```

### Task 15: 그림 캡션 되돌리기 (vendor 패치 5)

**Files:**
- Modify: `vendor/rhwp/rhwp-studio/src/command/commands/insert.ts`(`insert:caption-toggle`), `vendor/rhwp/PATCH.md`
- Create: `vendor/rhwp/patches/05-caption-undo.patch`

- [ ] **Step 1: 재현.** 실제 앱에서 그림을 고르고 Ctrl+N,C → Ctrl+Z를 누르면 캡션이 남는 것을 확인한다(실패 확인).
- [ ] **Step 2: 구현.** `insert:caption-toggle`의 실행을 `executeOperation({ kind: "snapshot" })`로 감싼다. 패치는 `git diff --output=vendor/rhwp/patches/05-caption-undo.patch -- <파일>`로 만들고, PATCH.md에 "upstream 제안 후보"로 적는다.
- [ ] **Step 3: 확인.** `npm run build:studio` 후 실제 앱에서 Ctrl+N,C → Ctrl+Z로 캡션이 없어지고, Ctrl+Y로 다시 생긴다. vendor 스크립트를 다시 돌려도 결과가 같다.
- [ ] **Step 4: Commit**
```bash
git add vendor/rhwp
git commit -m "fix: make hwp picture captions undoable"
```

### Task 16: 인쇄

**Files:**
- Modify: `src/office/hwp/studio-ext/host.ts`(`ext:va-print`), 조건부로 `src/office/hwp/edit/studio-host.ts`(sandbox), `src/ui/strings.ts`
- Test: `tests/hwp-studio-ext-host.test.ts`, 조건부로 `tests/hwp-studio-host.test.ts`

**Interfaces:**
- Consumes: T6 파일 메뉴 등록, T10 Ctrl+P·Alt+P → `ext:va-print`.

- [ ] **Step 1: 실패 테스트**
```ts
expect(automation.isEnabled("ext:va-print")).toBe(false);                 // handler 없음
host.setHostHandler(handler); automation.enabled["file:print-to-pdf"] = false; expect(automation.isEnabled("ext:va-print")).toBe(false);
automation.enabled["file:print-to-pdf"] = true; automation.execute("ext:va-print");
expect(automation.calls).toContainEqual(["file:print-to-pdf", undefined, { allowDialog: true }]);
expect(menuOrder("file").slice(0, 6)).toEqual(["ext:va-open", "ext:va-save", "ext:va-save-as", "ext:va-print", "ext:va-open-backups", "ext:va-finish"]);
expect(shortcut("ext:va-print")).toBe("Alt+P"); expect(label("ext:va-print")).toBe("인쇄…");
```
- [ ] **Step 2:** `npx vitest run tests/hwp-studio-ext-host.test.ts` → FAIL.
- [ ] **Step 3: 구현.** 테스트에 맞게 등록한다.
- [ ] **Step 4: 실측.** 실제 앱에서 Ctrl+P를 누른다. `print-surface.ts:139` `hostWindow.open(surfaceUrl, "_blank")`가 null이면 `PrintPreviewBlockedError`가 난다. 이 오류가 나면 sandbox에 `allow-popups`를 더하고 T6 sandbox 단언을 `"allow-scripts allow-same-origin allow-modals allow-popups"`로 고친다. `allow-popups-to-escape-sandbox`는 넣지 않는다. 인쇄 대화상자에서는 인쇄를 누르지 않고 취소한다.
- [ ] **Step 5:** 테스트 → PASS.
- [ ] **Step 6: Commit**
```bash
git add src/office/hwp/studio-ext/host.ts src/ui/strings.ts tests/hwp-studio-ext-host.test.ts
git commit -m "feat: add hwp print"
```
(sandbox를 바꿨으면 `src/office/hwp/edit/studio-host.ts tests/hwp-studio-host.test.ts`도 넣는다.)

### Task 17: desktop 편집 시나리오

**Files:**
- Modify: `scripts/desktop/windows.mjs`(53행 뒤, 54~61행 업데이트 시험 앞), `scripts/desktop/linux.mjs`(53행 hwpx 확인 뒤), `scripts/desktop/common.mjs:10`(`applicationFingerprint` 목록에 `vite.studio.config.ts`, `scripts/studio-stubs`)

**Interfaces:**
- Consumes: 픽스처 `files.hwpx`(common.mjs:39, `<root>/files with spaces/sample document.hwpx`), T7 편집 버튼, T8 `hwp_backup_dir`, T6 iframe title·textarea 이름, `ext:va-finish`.

- [ ] **Step 1: Windows 시나리오**(Playwright CDP 9239)
  1. `pages.hwpx`에서 `getByRole("button", { name: "편집", exact: true })`를 누른다.
  2. `const f = p.frameLocator('iframe[title="한글 편집"]')`, `f.getByLabel("문서 편집 입력")`에 focus를 주고 `p.keyboard.type("VAEDIT")`(IME 회피) → `p.keyboard.press("Control+s")`.
  3. `p.getByText("저장했습니다")`를 기다린다. 파일 바이트가 원본과 다르다.
  4. `p.evaluate(() => window.__TAURI__.core.invoke("hwp_backup_dir", { key: "0".repeat(16) }))`로 루트를 얻는다. 그 아래 하위 폴더까지 센 파일 수가 정확히 1개다(키 `"0".repeat(16)` 폴더는 없으므로 루트가 돌아온다).
  5. `f.locator('.menu-item[data-menu="file"] .menu-title')` mousedown → `f.locator('.md-item[data-cmd="ext:va-finish"]')` click.
  6. `ps("open", …)`로 다시 열어 `.hwp-text`에 "VAEDIT"가 있다. 54~61행 업데이트 시험 전에 clean 상태로 끝난다.
- [ ] **Step 2: Linux 시나리오**(WebDriver, deb·AppImage 둘 다)
  - `click("편집")`. WebDriver `/frame`에 iframe element ref(`element-6066-11e4-a52e-4f735466cecf`)를 넘겨 들어간다. `/element`로 `textarea[aria-label="문서 편집 입력"]`를 찾고 `/element/{id}/value`로 "VAEDIT"를 보낸 뒤 `/frame/parent`로 나온다.
  - Ctrl+S는 `iframe.contentDocument.activeElement`에 KeyboardEvent를 dispatch해서 보낸다(keys.ts가 iframe window capture라서다).
  - 확인 항목: toast, 바이트 변경, 백업 1개, 다시 연 뒤의 텍스트. 추가로 `event.origin` 값과 핸드셰이크 성공을 로그로 남기고, 재시작 뒤 초안 배너로 IndexedDB가 유지되는지 보고, GTK 인쇄 대화상자가 뜨는지 확인한다(스크린샷).
  - WebKitGTK 브라우저 키(spec 10절): 편집 textarea에 포커스를 둔 채 WebDriver `/actions`로 Ctrl+N, Ctrl+Shift+R, Ctrl+P, F10을 보낸다. 각 키 뒤에 `/window/handles` 수와 `/url`이 그대로인지 기록한다. 바뀌는 키는 릴리스 노트에 적는다.
  - 실패하면 spec 10절 대안을 따른다: Linux에서는 편집 버튼을 비활성으로 두고 이유를 보인다. 인쇄만 실패하면 Linux에서 `ext:va-print`를 등록하지 않는다(T16 후속 커밋). 둘 다 릴리스 노트에 적는다.
- [ ] **Step 3: 실행.** 사용자 PC에서는 설치 스크립트가 거부되므로 돌리지 않는다. 사용자에게 GitHub Actions `desktop` workflow 실행을 요청하고, 결과 artifact(evidence)를 받아 확인한다.
- [ ] **Step 4: Commit**
```bash
git add scripts/desktop/windows.mjs scripts/desktop/linux.mjs scripts/desktop/common.mjs
git commit -m "test: add desktop hwp edit scenario"
```

### Task 18: 문서 반영

**Files:**
- Modify: `AGENTS.md`, `docs/superpowers/specs/2026-10-26-view-anything-design.md`

- [ ] **Step 1: AGENTS.md.** 한글 줄을 "읽기 전용"에서 편집 모드 설명으로 바꾼다(studio iframe, 저장 확인 순서, 백업 위치·5개·30일, 초안 복구). 그 밖에 CSP 변경, vendor 규칙(`vendor/rhwp/`, 패치·PATCH.md, 재생성 스크립트), `build:studio`와 `check:bundle`의 studio 검사, studio-ext 경계(같은 폴더와 strings.ts만 import, 마커), Ctrl+Shift+T 예외(한글 편집 화면 안에서는 배분 정렬)를 적는다.
- [ ] **Step 2: 기존 설계 문서.** "편집은 1차 범위 밖"을 새 spec 링크로 바꾸고, rhwp 갱신 점검 목록에 studio 갱신(UPSTREAM·패치 재적용·STUDIO_HOSTS)과 초안 스키마 확인을 더한다.
- [ ] **Step 3: 확인.** `rg -n "읽기 전용" AGENTS.md`에서 한글 줄이 편집을 설명한다. `npm test`가 통과한다.
- [ ] **Step 4: Commit**
```bash
git add AGENTS.md docs/superpowers/specs/2026-10-26-view-anything-design.md
git commit -m "docs: update agents and design for hwp editing"
```

릴리스 노트(`docs/release/v0.20.0.md`: 시각 동일성은 보장하지 않음, 백업 위치, 빠진 키)와 README 링크는 별도 릴리스 커밋 `chore: prepare v0.20.0 release`에서 다룬다. spec "기존 편집기 정리(이 저장소 밖)"도 이 저장소의 일이 아니라서 다루지 않는다. 둘 다 이 계획의 범위가 아니다.
