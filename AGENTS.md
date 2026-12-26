# view-anything

탐색기에서 더블클릭하면 메모장처럼 바로 열리는 가벼운 범용 뷰어.
Markdown(읽기 + Typora식 WYSIWYG 편집), 3D(STEP/IGES/STL/OBJ/PLY/glTF/GLB, 드래그 append, 단일 HTML 내보내기),
포인트클라우드(PCD/PLY/LAS/LAZ 검사·정리·원본 속성 보존 저장 및 강체 ICP), 이미지, JSON/YAML/CSV, PDF와 Office 문서(docx/pptx/xlsx 읽기 전용), 한글 문서(hwp/hwpx 읽기 + 편집)를 지원한다.

- 설계: `docs/superpowers/specs/2026-10-26-view-anything-design.md` (결정 사항의 source of truth)
- 소통·문서는 한국어. 코드 식별자와 커밋 메시지는 영어.

## 스택
- Tauri 2 (Rust, `src-tauri/`) + Vite + TypeScript vanilla 프런트엔드 (`src/`)
- 뷰어는 확장자 → 모듈 레지스트리로 연결하고 lazy import한다. md를 열 때 three.js를 로드하지 않는다.
- PDF 뷰어(`src/pdf/`)는 읽기 전용이며 PDF.js와 워커를 파일을 열 때만 로드한다. 100MiB 제한, 현재 페이지만 렌더링하며 텍스트 선택·검색 강조·목차를 제공한다. 암호는 입력 중에만 보관하고 저장하거나 로그에 남기지 않는다.
- Office 뷰어(`src/office/`)는 읽기 전용이며 화면은 Office 365 배치를 따른다: 왼쪽 창(Word 탐색 창 `docx-outline.ts`, PowerPoint 썸네일), 아래 상태줄(`zoom.ts`의 `officeStatusBar`: 정보 + 확대 슬라이더 10~400%, 포인터로 쓴 뒤에는 키 포커스를 본문 스크롤 영역에 돌려준다), Excel 이름 상자·수식줄·셀 선택(활성 셀은 선택 시작 셀), PowerPoint 노트(`pptx-notes.ts`가 notesSlide를 직접 읽음)와 F5 슬라이드 쇼. 강조색은 tokens.css의 `--office-word/excel/powerpoint`. Microsoft 아이콘·로고는 쓰지 않는다. docx는 `docx-preview`, pptx는 `@aiden0z/pptx-renderer`(슬라이드 모드, 외부 미디어 차단, `pdfjs: false`), xlsx는 jszip+DOMParser 자체 리더(`xlsx/read.ts`)와 `ssf`를 쓴다. 각자 lazy 청크이고 `zip-guard.ts`가 압축 해제 전 항목 수·해제 크기와 CFB(암호·구형)를 검사한다. 링크는 `links.ts`가 http(s)·mailto만 외부로 연다. aiden0z의 선택적 peer `pdfjs-dist`는 package.json `overrides`로 프로젝트 판에 맞춘다. 설치 프로그램 정책은 아래 버전·릴리스 절의 파일 연결 항목을 따른다.
- 한글 뷰어(`src/office/hwp/`)의 보기 화면은 읽기 전용이고 수정은 아래 편집 모드(`편집` 버튼)에서만 한다. `@rhwp/core`(MIT)의 wasm을 보기 화면에서는 모듈 워커 `engine.worker.ts`에서만 돌린다(워커가 `?url`로 받는다. 메인 CSP `connect-src`에 `'self'`가 들어간 것은 studio 때문이며 아래 편집 모드 항목을 본다). rhwp를 import하는 파일은 `engine.ts` 하나이며 `check:bundle`이 진입·md·hwp 뷰어 청크의 정적 참조와 wasm 한 벌을 검사한다. `guard.ts`는 확장자가 아니라 내용으로 HWPX(`checkZipDirectory`)·HWP5(CFB)·HWP3를 판별한다. 쪽 SVG는 `print` 프로필(링크 덮개 `<a>`)로 받아 `sanitize.ts` 허용 목록으로 다시 만든다: 이미지는 data: 래스터만, 링크는 http(s)·mailto만, id는 쪽 접두, `style=`는 허용 속성만. 연속 스크롤은 `schedule.ts`의 산술 배치로 가까운 쪽부터 한 번에 하나씩 요청하고 SVG는 6쪽까지만 둔다(선택이 걸친 쪽은 유지). 선택·복사는 `getPageTextLayout`으로 만든 투명 텍스트 층(`text-layer.ts`)이 맡는다. 층은 run의 `charX` 경계로 단어·공백 묶음마다 span을 두고 run 글꼴로 잰 폭을 맞추며, 끌어 선택하는 동안 끝 표지(`.hwp-text-end`, PDF.js endOfContent 방식)로 빈 곳을 지날 때 선택이 쪽 끝으로 튀지 않게 한다. 세 번 클릭은 `paragraphRange`로 문단(칸은 칸 문단)을 고른다. Ctrl+A는 `.hwp-pages`만 고르며(`wholeDocument`) 이 선택은 쪽을 붙잡지 않는다. 그 상태의 복사는 워커에 `text`를 요청해 전 쪽 텍스트(`documentText`)를 `copy_text`로 쓴다. Ctrl+휠은 포인터 아래를, 버튼·슬라이더·단축키는 창 위 1/3을 기준으로 확대한다. 암호·DRM 문서는 거절 문구만 보인다. 강조색은 `--office-hwp`이고 한컴 아이콘·로고는 쓰지 않는다. 라이선스 고지는 `public/licenses/rhwp/`에 패키지 원본 그대로 두며(`.gitattributes` `-text`) `tests/hwp-notices.test.ts`가 바이트 비교한다. 엔진은 npm 정식판이 아니라 v0.9.1(`vendor/rhwp-core/UPSTREAM`)에 앱 패치를 얹어 직접 빌드한 `vendor/rhwp-core/rhwp-core-<버전>.tgz`를 `file:` 의존성으로 받는다. 이 폴더는 `PATCH.md`(패치별 이유, 빌드 도구 버전, tgz SHA-256)와 `patches/NN-*.patch`로만 바꾸고 `node scripts/build-rhwp-core.mjs`가 다시 만든다(`tests/vendor-rhwp-core.test.ts`가 의존성·SHA-256·패치 목록을 검사). rhwp를 올릴 때는 설계 문서의 점검 목록을 따른다.
- 한글 편집 모드(`src/office/hwp/edit/`, 설계: `docs/superpowers/specs/2026-12-02-hwp-editing-design.md`)는 보기 화면의 `편집` 버튼을 눌러야 lazy import한다. rhwp-studio를 `vendor/rhwp/`에 vendor해 `build/hwp-studio`로 빌드하고(`npm run build:studio`, `vite.studio.config.ts`, `build`와 `predev`가 먼저 실행), 같은 출처 iframe(`sandbox="allow-scripts allow-same-origin allow-modals"`)에 embed 프로토콜로 연결한다(`studio-host.ts`). studio는 wasm을 싣지 않고 앱의 한 벌을 `?wasm=`으로 받으며, CanvasKit·hwpctrl·AI 도우미는 `scripts/studio-stubs/`의 스텁으로 뺀다. 이 때문에 메인 CSP에 `connect-src 'self'`, `font-src blob:`, `frame-src 'self'`가 더해졌다(`devCsp`도 같다). 문서는 복사본을 studio에 주며 원본은 저장 전까지 바뀌지 않는다. HWP 3는 열어 편집은 하되 저장은 다른 이름으로만 한다(`saveAsOnly`).
  - 저장(`save.ts`, 모든 외부 단계는 주입해 순서를 테스트한다): studio에서 내보내기 → 손실 보고(`loss.ts`)를 읽지 못하면 거절, 원본에서 처음 손실이 생기면 저장 대신 다른 이름으로 저장, 새 손실은 확인 → 내보낸 바이트를 엔진으로 다시 열어 쪽 수 비교(다르면 거절) → 세션의 첫 덮어쓰기 전에 백업(실패하면 저장 중단) → 읽어 둔 바이트와 같을 때만 조건부 쓰기(다르면 충돌 안내) → 다시 읽어 바이트 비교 → studio에 저장을 알리고 그다음에 초안을 지운다. 다른 이름으로 저장은 기존 파일을 덮어쓰지 않고, 검증이 안 되면 사용자가 원할 때만 쓰며 창은 원래 파일에 머문다.
  - 백업: Rust `hwp_backup.rs`가 `app_data_dir/hwp-backups/<키>/<이름>.<yyyyMMdd-HHmmss>.<hwp|hwpx>`에 쓴다. 키는 문서 경로를 `canonical_path`로 정규화한 뒤(실제 대소문자, `\\?\` 제거) SHA-256의 앞 16자리(`backup.ts`)이고 창 경로와 읽기·쓰기에는 열 때의 경로를 그대로 쓴다. 같은 초에 또 쓰면 시각 뒤에 `-1`~`-99`를 붙인다. 문서마다 5개(`KEEP`)를 남기며, 앱을 시작할 때 30일(`MAX_AGE`)이 지난 것과 빈 폴더를 지운다. 파일 메뉴의 백업 폴더 열기는 `hwp_backup_dir` 명령을 쓴다.
  - 초안 복구(`recovery.ts`): studio 자동 저장은 같은 출처의 IndexedDB `rhwpStudioAutosave`/`drafts`에 있고, 앱은 localStorage `va.hwp.drafts.v1:<id>`에 초안이 만들어진 파일 경로와 그 파일의 SHA-256을 적는다. 편집 중인 창은 `va.hwp.beat.v1:<id>`를 5초(`BEAT_MS`)마다 갱신하며 15초(`BEAT_EXPIRE_MS`) 안에 박동이 있으면 다른 창에 제안하지 않는다. 편집 중인 창은 Web Locks `va.hwp.edit.v1:<id>`도 잡으며, 잡힌 초안은 박동과 상관없이 제안하지 않는다. 초안 색인의 경로도 정규화한 경로다. 보기 화면은 초안을 배너로 알리고 `편집`을 누르면 복구·버리고 편집·취소를 묻는다. 복구한 초안은 HWP로 보관되므로 다른 이름으로 저장만 할 수 있고, 항목은 30일이 지나면 정리한다. 이 키의 `v1`과 studio 저장소 구조가 바뀌면 호환을 먼저 확인한다.
  - vendor 규칙: `vendor/rhwp/`는 `UPSTREAM`(원본 커밋)과 `PATCH.md`, `patches/NN-*.patch`로만 바꾼다. `tsc`·Biome·Vitest 대상이 아니므로 직접 고치지 않고 패치를 만들어 PATCH.md에 이유를 적는다. `node scripts/vendor-rhwp-studio.mjs`가 원본에서 다시 만들고 패치를 적용한다. 패치는 같은 출처 부모 허용(01), `?wasm=`(02), `installVa` 호출(03), 링크가 문서 창을 옮기지 않게(04), embed에서 `file:print-to-pdf` 등록(05), 표 만들기 격자 키보드(06), 그림 캡션 되돌리기(07), 명령 팔레트 비활성 표시(08)이다.
  - studio-ext(`src/office/hwp/studio-ext/`)는 studio 번들 안에서 iframe에서만 돈다(별칭 `@va-studio-ext`, `index.ts`가 `<html data-va-ext="va-studio-ext:1">` 마커를 단다). 앱 코드는 이 폴더에서 타입(`contract.ts`, `import type`)만 가져오고, 이 폴더는 같은 폴더와 `src/ui/strings.ts`만 import하며 studio에는 `installVa`가 받는 deps로만 접근한다. 파일 메뉴 맨 위에 `ext:va-open`·`save`·`save-as`·`print`·`open-backups`·`finish`를 두고 인쇄만 studio의 `file:print-to-pdf`를 직접 실행한다. Linux에서는 파일 메뉴에 인쇄가 없고 Ctrl+P·Alt+P도 가로채지 않는다(`printSupported`). WebKitGTK에서 studio 프레임의 `window.print()`가 대화상자를 열지 않기 때문이다(desktop run 47818250970). `keys.ts`는 창 capture에서 한글 2024식 단축키(Ctrl+N 뒤 글자 연쇄, Alt+S/O/P/V 등)를 가로채며 IME 합성 키를 막는 가드를 둔다. `menu-keys.ts`는 F10·Alt 메뉴 탐색을, `toolbox.ts`는 Ctrl+F1 도구 상자 3단계 순환을 맡는다. studio 문서에는 앱 CSS(tokens.css·base.css)가 없으므로 `studio-ext.css`는 리터럴 색을, `toolbox.ts`는 직접 만든 버튼을 쓴다(`tests/tokens-css.test.ts`·`tests/buttons.test.ts`의 예외). 앱 키 F11·Ctrl+,·Ctrl+Shift+O는 `appKey`로 부모에 전달한다. 예외: iframe 안의 키는 부모 창에 닿지 않으므로 Ctrl+Shift+T는 테마 순환이 아니라 배분 정렬(`format:align-distribute`)이고(문서에 입력 중이고 실행 가능할 때만) 테마는 제목 표시줄 버튼으로 바꾼다. 앱의 테마는 `data-theme` 변화를 따라 studio에 전달한다.
  - 검사: `check:bundle`은 `build/hwp-studio`에 wasm·서비스 워커·webmanifest가 없고, CanvasKit·`@anthropic-ai/` 참조가 없고, `STUDIO_HOSTS`(`cdn.jsdelivr.net`, `www.w3.org`, `example.com`) 밖의 호스트 참조가 없고, 마커 `va-studio-ext:1`이 있는지 본다. 앱 청크에 이 마커가 있으면 실패한다. desktop 시험(`scripts/desktop/windows.mjs`, `linux.mjs`)은 studio 프레임에서 키를 입력하고 Ctrl+S로 백업 1개와 함께 저장한 뒤 `편집 끝내기`, 재시작 뒤 저장한 글자를 확인한다.
- 대상 OS: Windows(NSIS), Linux(deb, AppImage). macOS는 비목표.

## 창과 테마
- `src/titlebar.ts`와 `titlebar.css`가 앱 전용 커스텀 제목 표시줄을 만든다. Rust `create_window`는 `decorations(false)`로 연다. 닫기는 `close()` 요청을 사용해 미저장 작업 확인을 거치며, 강제 `destroy()`로 바꾸지 않는다.
- 최소화 왼쪽 테마 버튼과 `Ctrl+Shift+T`는 다크 → 라이트 → 시스템 순으로 순환한다. `va.theme`에 저장하고 열린 창에도 동기화한다. 한글 편집 화면(studio 프레임) 안의 `Ctrl+Shift+T`는 배분 정렬이다(스택 절 studio-ext 항목).
- `--va-titlebar-height` 아래의 `#app`이 스크롤 컨테이너다. Markdown 목차·스크롤 복원도 이 컨테이너를 따른다. 공용 3D CSS는 높이 변수의 기본값을 0으로 두어 내보낸 HTML에는 앱 제목 표시줄 공간이 생기지 않게 한다.
- F11은 `src/main.ts`의 전역 키로 모든 뷰어에서 동작한다(`src/fullscreen.ts`). 기준은 네이티브 창 상태이고, 제목 표시줄이 마운트와 크기 변경 때 다시 읽어 `:root[data-fullscreen]`에 반영한다. 파일이 열린 창에서 다른 파일을 열면 새 창을 만드는 정책을 유지한다. 이미지 뷰어는 전체 화면 진입 때 제어 막대를 숨기고 시작하며(클릭하면 막대와 파일 이름이 나타난다) Esc로도 해제한다.

## 개발
- `npm install` → `npm run tauri dev`
- 빌드: `npm run tauri build`
- 검증: `npm test`, `npx tsc --noEmit`, `npm run lint`(Biome 정확성 규칙만, 포매터 없음, `biome.json`에서 코드 스타일과 충돌하는 규칙은 끔), `npm run build`, `npm run check:bundle`, `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`, `cargo test --manifest-path src-tauri/Cargo.toml`. CI의 `ci.yml`은 Rust 1.99.0으로 고정돼 있으니 로컬에서도 `cargo +1.99.0 …`으로 돌린다. 버전을 올릴 때는 `ci.yml`과 이 줄을 함께 바꾸고 새 clippy 지적을 같은 커밋에서 고친다.
- `desktop` workflow는 Windows NSIS 설치·서명 업데이트·제거와 Linux deb/AppImage의 실제 WebKit GUI를 GitHub-hosted 일회용 runner에서 시험한다. `scripts/desktop/`의 별도 npm 의존성은 앱 번들에 넣지 않는다. 사용자 PC/self-hosted에서는 설치 스크립트가 거부되며 환경 변수를 위조해 우회하지 않는다. 시험 키는 RUNNER_TEMP에만 만들고 packages/evidence artifact에 넣지 않는다. `package_run`으로 기존 시험 패키지를 재사용할 때는 현재 앱 입력의 fingerprint가 일치해야 한다.
- `npm run build:runtime`: HTML 내보내기용 뷰어 런타임(`vite.runtime.config.ts` → `build/runtime/va-runtime.js`, IIFE 한 파일)을 빌드한다. `build`와 `predev`가 먼저 실행하므로 보통 직접 돌릴 일은 없다. 앱의 내보내기 코드가 이 파일을 `?raw`로 인라인하므로 앱 빌드 전에 있어야 한다.
- 측정 스크립트(커밋하지 않는 데이터만 만든다): `node scripts/bench-stl.mjs [삼각형 수]`(임시 폴더에 합성 바이너리 STL을 만들어 parseMesh 시간 측정), `node scripts/bench-edges.mjs [삼각형 수]`(엣지 추출 시간, three EdgesGeometry와 결과 비교).
- 포인트클라우드 측정: `cargo run --release --manifest-path src-tauri/Cargo.toml --example bench-cloud -- 10000000`. OS 임시 폴더의 합성 XYZRGB+ring PCD만 사용한다.
- ICP 측정: `cargo run --release --manifest-path src-tauri/Cargo.toml --example bench-registration -- 1000000 100000`. 합성 배열만 사용하며 인자는 원본 점 수와 표본 상한이다.

## 3D 모듈 구조 (`src/three/`)
- Sculta(`src/sculta/`)는 독립 지연 로딩 뷰어다. 일반 3D append 대상에 넣지 않는다. Rust `src-tauri/src/sculta/`가 CLI에 표준 입력과 `--strict --scene --no-fs`를 사용한다. GLB는 Y-up·m으로 ThreeViewer에 전달한다. 외부 변경 감지와 저장 충돌 보호를 유지하고 엔진을 번들에 넣지 않는다.
- Sculta CLI는 직접 지정·표준 경로·PATH를 우선한다. 없으면 앱 시작 후 `install.rs`가 Windows·Linux x64에서 `app_local_data_dir/engines/sculta/<버전>`에 자동 설치한다. 버전 변경 시 공식 배포 압축 파일과 실행 파일의 SHA-256을 두 OS 모두 갱신하고 설치 안내 링크·README·`scripts/desktop/`의 버전과 시험 파일도 함께 바꾼다. 다운로드 시험은 `cargo +1.99.0 test --manifest-path src-tauri/Cargo.toml --lib official_download -- --ignored`로 별도 실행한다.
- `formats.ts`: 확장자 판별, 바이너리 STL 판별. three를 import하지 않는다(진입 청크에서 쓴다).
- `viewer.ts`: 앱 3D 뷰어(레지스트리가 lazy import). 파일 큐, 드롭·append, 패널, 메뉴바, 진행률·배너. Tauri(`platform.ts`)를 쓰는 앱 전용 코드다.
- `cloud/`: PCD/점 PLY의 앱 전용 지연 로딩 UI. Rust 세션의 25,000점 청크로 표시하며(GPU 업로드는 12ms 시간 예산마다 양보, 숨긴 창은 타이머로 양보) GPU ID로 원본점을 조회한다. 미리보기/적용/20회 undo·redo/다른 이름 저장과 HTML 내보내기 잠금, 화면 갱신 실패 복구를 관리한다.
- `src-tauri/src/cloud/`: 원본 점 레코드와 f64 좌표, ID 이력을 보관한다. 파싱/선택/필터/저장은 `spawn_blocking`, 이웃 검색은 kiddo + 4스레드 rayon. 계산은 앱 전체 하나씩, 세션은 창 소유. 원본 파일은 덮어쓰지 않는다.
- `src-tauri/src/cloud/registration.rs`: 현재 장면 좌표로 점 대 점 강체 ICP를 계산한다. 소스·기준 점군을 각각 최대 1만·5만·10만 점으로 표본화하고 미리보기 후 명시적으로 적용한다. 정합과 필터의 undo/redo 순서는 프런트에서 통합하고 원본 ID 이력은 Rust에서 보관한다. 정합 저장은 좌표만 변환해 별도 파일에 쓴다. LAS/LAZ 파형·COPC와 정밀도 보존 불가 좌표, 정수 XYZ PCD/PLY 및 기본값이 아닌 PCD VIEWPOINT의 정합 저장은 거부한다.
- `load.ts`, `io/source.ts`: 파일 읽기(asset 프로토콜 병렬 Range 요청, 실패 시 `read_file_raw`). glTF는 UI 스레드의 GLTFLoader, 나머지는 파싱 워커.
- `worker/`: Web Worker 코드.
  - `parse.worker.ts` + `parse-mesh.ts`(STL/OBJ/PLY) + `occt.ts`(STEP/IGES, occt-import-js wasm를 이 형식일 때만 동적 import). `protocol.ts`는 양쪽이 쓰는 순수 메시지 정의.
  - `geometry.worker.ts`: 엣지 선과 BVH를 만든다. UI 쪽 러너는 `geometry-worker.ts`이고, 작업 큐는 `core/geometry-jobs.ts`다. 우선순위는 pick → edges → prebuild 순이다. 파일을 지우면 실행 중인 작업의 워커를 종료하고, 워커를 쓸 수 없으면 5만 삼각형 넘는 작업은 UI 스레드에서 돌리지 않는다.
- `core/`: **Tauri 없는 공용 코어.** 앱 뷰어와 HTML 내보내기 런타임이 함께 쓴다. stage(카메라·조작·그리드), scene-model·panel(트리), frames(좌표계 프리셋·단위), display-modes·fast-edges·clipping·info·view-tools(표시 모드, 엣지, 단면, 치수, 커서 좌표), menubar·view-menu·keys.
- `export/`: 파일 > HTML로 내보내기(geometry 청크 복사·텍스처 스냅샷 → GLTFExporter 워커 → meshopt 압축 워커 → 청크 단위 HTML 조립). 앱에서만 lazy import한다. 워커 실패 시 큰 작업을 UI 스레드로 돌리지 않는다.
- `export-runtime/main.ts`: 내보낸 HTML 안에서 도는 뷰어. 공용 코어와 Tauri 없는 geometry 워커 러너를 쓴다. 워커는 단일 HTML에 인라인되며 CSP `worker-src blob:`으로 실행한다. Tauri를 참조하면 안 된다.

## 3D 코드 규칙
- `core/`, `worker/`, `export-runtime/`, `io/source.ts`는 `platform.ts`나 `@tauri-apps/*`를 import하지 않는다.
- 진입 청크와 md 뷰어 청크는 three와 occt를 정적으로 참조하지 않는다. `scripts/check-bundle.mjs`(`npm run check:bundle`, `npm run build` 뒤 실행)가 이를 검사하고, 런타임 번들(`build/runtime/va-runtime.js`)이 있는지, Tauri 참조나 ES 모듈 구문이 없는지도 확인한다.
- 무거운 계산(파싱, 엣지, BVH, 압축)은 워커에서 한다. UI 스레드에서는 작은 메시만 처리하고, 큰 GPU 업로드는 청크로 나눠 한 프레임에 하나씩 올린다.
- 포인트클라우드는 JS 워커 대신 Rust 백그라운드에서 처리한다. 장면 원본 점 합계 1천만(숨김·편집으로 제거된 원본점도 예약), 디코딩 2GiB/세션, 예상 작업 메모리 8GiB/앱을 제한한다. 실제 OS/GPU 메모리의 하드 상한은 아니다.
- LAS/LAZ는 `vendor/las`의 로컬 패치를 사용한다. 저장 실패 시 writer 정리 과정에서 패닉하지 않게 한 변경과 원본 라이선스는 `vendor/las/PATCH.md`에 기록한다.
- 파일을 제거하면 geometry, material, texture, 엣지 선, BVH를 모두 dispose한다(`tests/three-viewer-append.test.ts`의 dispose 점검 테스트).
- 부품 이름 같은 파일 유래 문자열은 textContent로만 표시한다.

## Markdown (`src/md/`)
- 글자 크기: `font-size.ts`. `Ctrl+휠`·`Ctrl+=`·`Ctrl+-`·`Ctrl+0`과 보기 메뉴가 설정의 `mdSize`를 바꾼다. `parsePreferences`가 범위 밖 값을 기본값으로 되돌리므로 먼저 12~24로 자른다.
- 찾기: `find.ts`. 읽기 모드 전용이며 편집 모드의 `Ctrl+F`는 편집기에 둔다. 강조는 `<mark>` 삽입이고 `textContent`는 변하지 않는다. 블록 안의 인라인 서식을 넘어 찾되 블록 경계는 넘지 않으며 Mermaid·수식·복사 버튼·접기 버튼은 건너뛴다. 편집 모드로 들어가면 닫는다.
- 섹션 접기: `fold.ts`. 읽기 모드에서 본문 직속 제목마다 왼쪽 여백에 접기 버튼(아이콘만, 텍스트 없음)을 두고, 다음 같은·상위 제목까지의 블록에 클래스만 붙여 숨긴다(원문·`textContent` 불변). 상태는 제목 id로 기억해 변경 반영 렌더 뒤에도 유지한다. 목차·찾기·문서 안 링크는 대상에서 `va:reveal`을 보내 감싼 섹션을 연다. 보기 메뉴에 모두 접기/펼치기.
- 본문 폭 기본값은 창 너비(좌우 `clamp(36px, 5vw, 64px)` 여백)다. 설정 저장값의 `v: 2`가 없는 "normal"은 옛 기본값으로 보고 창 너비로 읽는다.
- 읽기 장식: 알림 상자는 `render.ts`의 `rehypeAlerts`로 sanitize 뒤에 만든다. 저장 splice와 공유하는 `mdProcessor`는 건드리지 않는다. 코드 복사 버튼은 `decorate.ts`가 `pre` 바깥에 두고, 텍스트는 Rust `copy_text`로 쓴다.
- 파일 변경 반영: `file-watch.ts`가 `file_stat`을 1초마다 폴링한다. 경로 기준이라 rename 교체와 네트워크·동기화 폴더에서 안정적이고 의존성이 늘지 않는다. 숨겨진 창은 쉬고, 편집·작업 진행·본문 선택 중에는 기준값을 갱신하지 않아 끝난 뒤 다시 시도한다. 다시 그릴지는 `reloadIfChanged`의 바이트 비교가 판정한다.
- `render(true)`는 새 DOM을 화면 밖에서 완성(Mermaid, 이미지 최대 1.5초)한 뒤 교체하고, 준비 중 사용자가 옮긴 위치로 스크롤을 복원한다. 최초 표시와 읽기 복귀는 시작 속도를 위해 바로 그린다.
- 원문 보기: 보기 메뉴의 `원문 텍스트로 보기`는 같은 창에서 텍스트 뷰어로, 텍스트 뷰어의 `Markdown으로 보기`(md·markdown만)는 다시 Markdown 뷰어로 연다. 두 보기를 오가는 주소는 `src/view-mode.ts`의 `openAs` 하나가 만들고 `#제목`을 버린다. 화면 맨 위의 원문 줄을 `&line=`으로 넘겨 그 근처에서 열고(편집 모드에서 전환하면 맨 위), `location.replace`로 뒤로 가기 기록을 늘리지 않는다. 이 파일은 뷰어 모듈을 import하지 않는다. 읽기 화면은 `render.ts`의 `sourceLines`가 sanitize 뒤에 붙인 `data-line`을 `source-lines.ts`가 보간하고, 원문 화면은 `text/selection.ts`의 측정용 상자로 줄 위치를 잰다. 시작 줄은 첫 렌더에만 쓴다.
- CP949: UTF-8로 읽지 못하는 `.md`·`.markdown`은 두 화면 모두 CP949로 다시 읽는다. 읽기 화면은 읽기 전용이고(`decodeMarkdown`), 수정은 원문 화면에서 CP949로 저장한다. 읽기 전용 사유는 `strings.ts`의 `MD_READ_ONLY_*`다.

## 이미지·데이터
- 최근 파일은 `src/recent.ts`(localStorage `va.recent.v1`, 20개)와 `src/ui/recent-menu.ts`가 빈 창과 파일 메뉴에 표시하고, 열기는 `va:open-path` 이벤트로 main.ts의 드롭 라우팅을 탄다.
- 공통 뷰어 메뉴·도구줄은 `src/ui/chrome.ts`/`chrome.css`, 아이콘은 `src/ui/icons.ts`를 쓴다. 앱과 HTML의 메뉴는 `src/ui/menu.css`를 공유하며 Tauri를 참조하지 않는다. HTML 런타임은 IIFE 빌드가 CSS import를 버리므로 tokens·base·menu·three CSS를 `?inline`으로 직접 넣는다. 파일명은 제목줄에만 표시하고 저장은 파일 메뉴, 검색·자르기·썸네일은 요청 시 표시한다.
- `src/text/`는 10 MiB까지 일반 텍스트·코드를 읽고 안전 편집한다. UTF 원문/BOM/줄바꿈을 보존하며 혼합 줄바꿈은 읽기 전용이다. CP949는 명시적으로 선택하고(Markdown만 읽을 때마다 자동 판별하며, 설정에서 고르면 그 선택을 따른다) Rust `text_codec.rs`의 무손실 변환을 쓴다. `Ctrl+Shift+O`와 명령줄 `--text`는 확장자와 무관한 명시적 텍스트 열기다. 코드 확장자는 `highlight.ts`가 highlight.js core·언어를 지연 import해 textarea 뒤 `<pre>`에 칠한다. 두 상자의 글꼴·여백·스크롤바는 같아야 하므로 토큰 색 규칙에 글꼴 속성(기울임·굵게)을 넣지 않는다(`tests/text-highlight-css.test.ts`).
- `src/settings/`는 제목줄 설정 버튼과 `Ctrl+,`로 연다. `va.preferences.v1`에 Markdown·텍스트 각각의 글꼴 프리셋·크기와 Markdown 본문 폭, 텍스트 자동 줄바꿈을 저장하고 열린 창에도 동기화한다. 현재 뷰어에 맞는 항목만 제공하며 빈 창은 두 표시 그룹을 제공한다. 본문 CSS 변수와 textarea의 soft/off 줄바꿈으로 읽기·편집에 적용하며 원문과 편집 이력은 바꾸지 않는다. 문자 인코딩은 현재 파일에만 적용하고 표시 설정의 초기화와 분리한다.
- `src/image/`는 원본을 보호하고 편집 결과를 별도 PNG로 저장한다. 제어 UI는 `.image-controls` 하나(썸네일 → 자르기 입력 → 알림 → `documentBar`)이고 이미지 영역 위에 겹쳐 뜬다. 모양은 꿀뷰의 하단 컨트롤바를 따른다: 테마와 상관없이 어두운 반투명(`tokens.css`의 `.va-osd`, 편집 중에는 떼고 테마 색), 메뉴 | 위치 슬라이더와 작은 도구 | 큰 이전·다음 버튼. 이미지 정보 길이에 따라 이전·다음 버튼이 움직이지 않게 막대 폭을 고정한다. 슬라이더는 끄는 동안 번호만 바꾸고 놓을 때 연다(끄는 동안 `refresh`가 값을 되돌리지 않는다). 기본은 숨김(`opacity`·`transform`·`visibility`, 숨은 버튼에는 Tab이 가지 않는다)이며 `root`의 `controls-shown`이 켠다. `area`의 `click`이 토글하고(드래그 3px 이상·열린 메뉴를 닫는 클릭은 제외, 더블클릭은 두 번 토글되어 제자리, 타이머 없음), 편집 중(`root.editing`)에는 이미지 아래에 고정하고 토글을 끈다. 전체 화면은 `data-fullscreen`의 꺼짐→켜짐일 때만 숨긴다(제목 표시줄이 같은 값을 다시 쓴다). 폴더 이미지는 `order.ts`의 `compareNames`(탐색기 `StrCmpLogicalW`에 가까운 비교: 숫자 묶음 수치 비교, `-`·`'` 무시, `_`는 마침표·괄호 뒤이고 숫자 앞, 파일 이름만 비교)로 프런트에서 정렬한다(Rust `sibling_images`는 정렬하지 않는다). 막대에 `3 / 24`(목록에 없으면 `– / N`, 목록을 못 읽었으면 빈 칸)를 보이고 `Home`/`End`는 처음·끝으로 가며, 메뉴가 열려 있으면 `←` `→` `Home` `End`는 메뉴 몫이라 창 핸들러가 무시한다. 미리 읽기는 `preload.ts`의 `Preloader`(DOM·Tauri를 모르고 읽기·`stat`·해제를 주입받는다)가 맡는다. 폴더 목록을 읽은 뒤와 이미지를 연 뒤에 `want`로 다음 → 이전 한 장씩, 파일당 20 MiB 이하만 하나씩 읽고 디코딩한다. `load()`는 `take`로 이어받되 `platform.fileStat`의 길이·수정 시각이 읽기 전과 다르면 버리고 새로 읽으며, 이어받은 바이트가 `known`(외부 변경 비교 기준)이 된다. 목록에서 빠진 항목과 창을 닫을 때는 Blob URL을 해제하고, 같은 파일을 다시 읽는 `load(path)`는 미리 읽은 사본을 쓰지 않는다. 실패는 조용히 버린다. 상태 문구는 `note()` 하나로 쓰며 새 문구면 막대를 연다. 첫 실행 안내는 localStorage `va.image.hint.v1`로 한 번만 toast한다. 막대 메뉴는 위로 열리고 toast는 위쪽에 띄우며, 업데이트 칩은 막대가 숨은 idle일 때 감춘다. GIF/SVG 편집은 정적 결과다. 아이콘 도구줄, Ctrl+휠 포인터 기준 확대, 드래그 팬, Ctrl+0 맞춤, Ctrl+C 원본 해상도 이미지 복사, Ctrl+Shift+C 파일 경로 복사를 지원한다. 클립보드 이미지는 raw PNG IPC를 사용하고 Rust 백그라운드에서 디코딩·쓰기하며, 텍스트는 Rust `copy_text`로 쓴다. 클립보드 읽기 권한은 부여하지 않는다. 자르기·회전·반전은 편집 모드에서만 가능하다. 드래그 자르기의 좌표 계산은 DOM 없는 `crop.ts`에 두고, 영역의 원본은 숫자 입력칸이다. 상태줄 정보는 `info.ts`가 만들며 편집 중에는 원본 파일 용량을 표시하지 않는다. 체커보드는 CSS 배경이라 저장·복사 결과에 들어가지 않고, 400% 이상의 픽셀 표시는 SVG에 적용하지 않는다.
- `src/data/`는 JSON/YAML 원문, CSV 수정 셀, UTF-8/UTF-16과 줄바꿈을 보존한다. 저장 직전 바이트 확인과 네이티브 조건부 원자 교체를 쓰며, 외부 프로세스와의 검증·교체 사이 경쟁은 완전히 제거할 수 없다.
- CSV는 100행 단위로 표시하고 수정은 저장 시 한 번에 적용한다. Markdown·데이터 복사본 저장은 기존 대상 교체를 거부하며 하드 링크 미지원 파일시스템에서는 실패한다.
- 3D 조작은 `core/navigation.ts`의 Arcball/Fly를 앱과 HTML이 공유한다. 장면 트리와 앱 점군 도구는 오른쪽 통합 패널에 둔다.

## UI 규칙 (Windows 11 방식)
- 테마 색은 `src/ui/tokens.css`에만 정의한다. 다크 값은 시스템 블록과 `[data-theme=dark]` 블록에 같게 두고, 다른 CSS는 `var(--…)`만 쓴다(`tests/tokens-css.test.ts`).
- 컨트롤 모양은 `src/ui/base.css`가 정한다. `:where()` baseline이 모든 버튼·입력에 기본 모양을 주고, `.va-btn`(보조)·`-primary`·`-danger`·`-ghost`, `.va-icon-button`(28px), `.va-banner[data-kind]`를 쓴다. 컨테이너 규칙(`.foo button`)은 배치만 정하고 모양은 정하지 않는다. 예외는 제목줄, 업데이트 칩, 이미지 썸네일, 3D 트리 행뿐이다(`tests/base-css.test.ts`).
- 버튼은 `textButton`·`menuButton`·`iconButton`(`src/ui/icons.ts`)으로 만든다. 직접 `createElement("button")`하지 않는다(`tests/buttons.test.ts`). 단축키는 라벨에 괄호로 넣지 않고 `menuButton`의 `data-shortcut`이나 메뉴 항목의 `shortcut`으로 오른쪽에 표시한다. 말줄임(…)은 추가 입력을 받는 명령에만 붙인다.
- 확인·안내는 OS 대화상자 대신 앱 대화상자(`src/ui/dialog.ts`)를 쓴다. `platform.confirm`·`confirmDiscard`·`confirmDanger`·`notice`·`alert`가 창을 올린 뒤 띄운다. 버튼은 실행할 일을 이름으로 쓰고(버리기·닫기·다시 읽기·교체), 안전한 쪽에 포커스를 두며 Esc도 그 값이다. 순서는 실행 버튼, 그다음 취소다. `initializeDialogInput`이 대화상자가 열린 동안 앱 단축키를 막는다. 설정과 PDF 암호도 같은 `.va-dialog` 표면을 쓴다.
- 피드백 규칙: ① 저장·복사·내보내기 성공은 `toast`(`src/ui/toast.ts`). ② 읽기 전용 사유·혼합 줄바꿈·CP949·구문 오류·진행률 같은 지속 상태는 상태줄이나 warning 배너. ③ 사용자 동작의 실패는 `alert`. ④ 외부 변경 충돌은 `notice(…, "warning")`. ⑤ 되돌릴 수 없는 동작은 confirm 계열, 안전한 쪽이 기본. ⑥ 배경 작업의 안내·실패는 3D 배너(`src/three/core/banner.ts`, info/warning/error)나 상태줄이며 모달을 쓰지 않는다.
- 여러 뷰어가 쓰는 문구(저장·버리기·충돌)는 `src/ui/strings.ts`에 두고, 오류는 `errorMessage`로 "Error: " 없이 보여 준다.
- 찾기는 `src/ui/find-bar.ts` 하나(Markdown·PDF·텍스트)이고, 파일 메뉴 순서는 `src/ui/file-menu.ts`(열기… → 텍스트로 열기… → 뷰어별 열기 → 최근 파일 → 뷰어별 명령)가 정한다.
- 시각 확인: `npx vite --port 1430` 후 `/ui-gallery.html?theme=dark&scene=…`(개발 전용, 빌드 입력 아님). `node scripts/ui-shots.mjs <폴더>`가 라이트·다크와 100·150% 배율로 갤러리를 찍는다.

## 꼭 지킬 것
- 심플함이 최우선이다. 기본 화면은 본문에 집중하고 인코딩·글꼴 같은 세부 옵션은 설정에 둔다. 검색창은 필요할 때만 열고 저장·다시 읽기는 메뉴로 제공한다.
- md 저장 시 **고친 블록만** 원문에 반영한다. 손대지 않은 블록과 frontmatter는 바이트 단위로 보존해야 하며, 이를 회귀 테스트로 지킨다.
- 읽기 모드와 편집 모드를 분리한다. 읽기 모드에서는 내용이 바뀌면 안 된다.
- 3D 좌표는 기본적으로 파일 값을 그대로 쓴다. 변환은 사용자가 좌표계 프리셋을 지정했을 때만 한다.
- 시작 속도가 핵심 가치다. 무거운 의존성을 추가할 때는 초기 번들에 들어가지 않게 한다.

## 버전·릴리스 (multi-cli-work 방식)
- 자동 업데이트: `src/update/`(상태·배지·다중 창 저장 보호), `src-tauri/src/update.rs`(프로세스당 관리 창). updater/process JS는 lazy import한다. `scripts/make-latest-json.mjs`가 서명된 NSIS/AppImage에서 manifest를 만든다. 공개키만 설정에 넣고 비밀키·비밀번호는 레포 밖 또는 GitHub Secrets에 둔다.
- 업데이트 입력 잠금은 `src/update/guard.ts`의 작은 모듈을 main에서 제목줄·뷰어 단축키보다 먼저 초기화한다. 잠금 중 앱 단축키·열기·드롭·설정 변경을 막고, 앱 메시지 대화상자(`.va-message`: 재시작 확인과 그사이 뜬 닫기 확인)의 Tab/Enter/Space/Escape/←→만 허용한다. 재시작 확인 전에 소유 창이 최소화돼 있으면 복원한다. 취소하면 기존 inert 상태와 미저장 편집을 보존해 해제한다. 파일 연결 클래스 이름은 앱 식별자로 구분하며 일반적인 전역 이름으로 바꾸지 않는다.
- Windows NSIS의 `windows/file-associations.nsh` hook은 파일 연결 매크로를 교체하고 설치·제거 hook을 둔다. 설치 프로그램은 어떤 형식의 기본 앱도 가져가지 않고 OpenWithProgids(연결 프로그램)에만 등록한다. 예외는 같은 실행 명령의 구버전 클래스가 이미 기본인 경우의 이름 이관뿐이다. 셸이 실행하는 형식(`SCRIPT_EXTENSIONS`: bat cmd ps1 js py sh bash)은 OpenWithProgids에도 올리지 않는다(Windows 11이 선택 창을 띄운다). 대신 `SystemFileAssociations\.ext\shell` 우클릭 동사로만 제공한다. 설치·업데이트·제거 때마다 실행 형식(스크립트와 exe·msi·lnk·reg·vbs 등)에 남은 0.16 이전 흔적을 수리한다: 우리 기본값은 backup으로 복원하고 backup이 비었으면 값을 삭제한다. Classes·Explorer FileExts의 OpenWithProgids 값과 `*` 키 값도 지운다. 제거 시 우리 클래스가 현재 연결인 경우에만 복원한다. `.nsh`는 한글 동사 이름 때문에 UTF-8 BOM으로 저장한다. 이 경로의 회귀는 일회용 Windows 설치→서명 업데이트→제거(0.16 손상 재현, `.bat` 실행, 제거 후 흔적 0 검사)에서 검증한다.
- 버전 체계는 SemVer `vX.Y.Z`. 기능 추가는 minor, 수정만 있으면 patch를 올린다.
- 버전은 `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` 세 곳에 있다. 항상 함께 올린다.
- 버전 스크립트:
  - `node scripts/bump-version.mjs X.Y.Z`: 세 파일과 `src-tauri/Cargo.lock`의 `view-anything` 항목을 함께 갱신한다.
  - `node scripts/check-version.mjs [vX.Y.Z]`: 세 파일 버전이 같은지 검사한다(태그를 넘기면 `v<version>`과도 비교). 불일치 시 exit 1. CI와 release workflow가 사용한다.
- 릴리스 커밋 `chore: prepare vX.Y.Z release`에 포함할 것:
  - 세 버전 파일
  - 새 릴리스 노트 `docs/release/vX.Y.Z.md`
  - README의 최신 릴리스 노트 링크 갱신
- 릴리스 노트 형식(한국어): `# vX.Y.Z — 한 줄 요약`, 요약 문단, `- **항목**: 설명` 목록.
- 태그: 릴리스 커밋에 경량 태그 `vX.Y.Z`를 붙이고 푸시한다. release workflow가 버전을 검증하고 빌드한 뒤 draft 릴리스를 만든다. 공개 발행은 수동으로 한다.
- 커밋 메시지: Conventional Commits, scope 없이 `type: lowercase imperative`. main에 바로 커밋한다.
