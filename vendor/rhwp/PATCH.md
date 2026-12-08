# rhwp-studio vendor 패치

- 원본: https://github.com/edwardkim/rhwp `981ce66b…` (전체 SHA는 `UPSTREAM`, rhwp-studio 0.9.1). MIT, `LICENSE` 참조.
- 재생성: `node scripts/vendor-rhwp-studio.mjs` (저장소 루트에서 `git apply`). 스크립트는 이 파일과 `patches/`를 건드리지 않는다.
- 이 폴더는 `tsc`·Biome·Vitest 대상이 아니다. 수정은 반드시 `patches/NN-*.patch`로 만들고 아래에 기록한다.
- 가지치기: `e2e/`, `tests/`, `public/samples`, `public/rhwp*`(wasm 글루), upstream의 `vite.config`·`package.json`·`tsconfig`, `*.test.*`.
  `rhwp-studio/public/fonts`는 upstream에서 `assets/fonts`로 가는 심볼릭 링크라서 실제 폴더(69개)로 풀어 둔다.
  `src/renderer/square_gradient.sksl`은 `canvaskit-renderer.ts`가 가져오므로 함께 둔다.
  `rhwp-studio/src/ai`(AI 도우미)도 `scripts/vendor-rhwp-studio.mjs`가 뺀다. 앱의 studio 빌드가 `__RHWP_AI__`를 false로 정의하고 `@anthropic-ai/*`를 빈 스텁으로 바꿔 AI 도우미를 싣지 않기 때문이다.
- `@wasm/rhwp.js`, `@rhwp/hwpctrl/studio-plugin`, `@va-studio-ext` 별칭은 vendor 트리가 아니라 앱의 studio 빌드 설정이 정한다.

| 번호 | 파일 | 이유 | upstream 제안 |
| --- | --- | --- | --- |
| 01-same-origin-parent | `rhwp-studio/src/embed/protocol.ts` | `isUsableParentOrigin`이 같은 출처(`location.origin`)의 부모를 항상 허용한다. 앱이 같은 출처 iframe으로 studio를 띄울 때 부모 출처가 http(s) 검사에 걸려 핸드셰이크가 거부되지 않게 한다. | 아니오. 앱 내장용 정책이다. |
| 02-wasm-url | `rhwp-studio/src/core/wasm-bridge.ts` | `?wasm=` 쿼리가 같은 출처 URL이면 `init({ module_or_path })`로 그 wasm을 쓴다. 앱 전체에 wasm을 한 벌만 두기 위함이다. 다른 출처이거나 URL이 잘못되면 기존 `init()`으로 돌아간다. | 가능. 호스트가 wasm 위치를 지정하는 일반 기능이다. |
| 03-install-va | `rhwp-studio/src/main.ts` | `import { installVa } from '@va-studio-ext'`를 더하고 `pruneEmbedChrome()` 다음에 `installVa({ automation, eventBus, dirty, wasm, autosave, setThemeMode })`를 호출한다. 앱의 `studio-ext/`가 이 `deps`로만 studio에 접근한다. `setThemeMode`는 upstream이 이미 `@/core/theme`에서 import하므로 다시 import하지 않는다. | 아니오. 앱 전용 확장 지점이다. |
| 04-links-no-navigate | `rhwp-studio/src/engine/input-handler-hyperlink.ts`, `rhwp-studio/src/ui/link-destination-dialog.ts` | 메일 링크와 "앱에서 열기"가 `window.location.assign`으로 문서 창을 이동하지 않고 웹 링크처럼 `window.open('about:blank')` 뒤 `location.replace`를 쓴다. 미저장 문서에서 브라우저 "사이트에서 나갈까요?" 확인창이 뜨고 편집 화면이 이동하던 문제를 막고, 앱의 링크 shim이 주소를 받아 허용 scheme만 연다. | 가능. 문서 창 이동은 standalone에서도 미저장 확인을 띄운다. |
| 05-embed-print | `rhwp-studio/src/main.ts` | embed 모드에서도 `file:print-to-pdf`를 등록한다(`file:print`는 계속 미등록). 앱의 `ext:va-print`가 이 커맨드를 실행하므로 등록돼 있어야 한다. studio 메뉴·도구 상자 항목은 `pruneEmbedChrome()`이 그대로 지운다. | 가능. 자기 인쇄 항목을 두는 호스트는 이 커맨드가 등록돼 있어야 한다. |
| 06-table-grid-keyboard | `rhwp-studio/src/ui/table-create-dialog.ts` | 표 만들기 격자(Ctrl+N,T)를 키보드로 쓸 수 있게 한다. 칸 80개를 `button`(이름 "R줄 C칸 표 만들기")으로 두고 로빙 탭 스톱 하나로 Tab에 들어가며, `show()`가 1줄 1칸에 포커스한다. 방향키는 가장자리에서 멈추고 Enter·Space·클릭은 같은 적용 경로를 탄다. "C × R" 라벨은 `aria-live="polite"`, 하단 "표 만들기…"는 `button`이다. 취소·Esc·바깥 클릭으로 닫으면 `show()` 전의 포커스로 돌려준다. 시각 스타일은 그대로이고 포커스 윤곽만 더했다. | 가능. 마우스 전용이던 격자의 접근성 수정이다. |
| 07-caption-undo | `rhwp-studio/src/command/commands/insert.ts` | `insert:caption-toggle`이 캡션 추가를 `setObjectProps`로 직접 적용해 히스토리를 우회했다. 그림에 캡션을 넣고 Ctrl+Z를 누르면 캡션이 아니라 그 앞 항목이 되돌아갔다. `recordObjectMutation`(snapshot, 선택 그림 밖 위치 기록)으로 감싸고, 뒤따르는 `exitPictureObjectSelectionAndAfterEdit()`의 `afterEdit`가 `document-changed`를 내므로 직접 emit은 뺐다. 편집 모드 게이트로 라우터가 작업을 버리면 캡션 편집에 들어가지 않는다. | 가능. 개체 캡션 추가의 undo 누락 수정이다. |
| 08-palette-disabled | `rhwp-studio/src/ui/command-palette.ts`, `rhwp-studio/src/styles/command-palette.css` | `/` 팔레트가 비활성 명령도 나열하지만 실행 가능한 것처럼 보이고, 눌러도 dispatcher가 조용히 거절해 아무 일도 없이 팔레트만 닫혔다. 렌더 시점에 `dispatcher.isEnabled(id)`가 false인 행에 `cp-item--disabled`와 `aria-disabled="true"`를 달고(`--color-text-disabled`로 흐리게, `cursor: default`, 선택·호버 배경은 유지) 목록에는 그대로 둔다. 방향키는 이 행에도 머물며, 비활성 행의 Enter와 mousedown은 아무것도 실행하지 않고 팔레트를 열어 둔다(mousedown의 `preventDefault`는 유지). 사유 표시 채널은 없다. | 가능(upstream 제안 후보). 팔레트가 비활성 명령을 실행 가능한 것처럼 보이고 눌러도 아무 일도 없다. |
