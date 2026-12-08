# 한글 문서 편집 — 설계 (v0.20.0)

작성 2026-12-02. 상위 설계는 `2026-10-26-view-anything-design.md`의 "한글 문서(hwp·hwpx) 구현 결정"이다. 이 문서가 그 절의 "편집은 1차 범위 밖"을 대신한다.

## 의도와 이유
- 지금은 한글 문서를 두 앱으로 다룬다. view-anything(v0.19)은 HWP/HWPX를 읽기만 한다. 편집은 사내에서 따로 쓰는 한글 편집기(비공개, Windows 전용)가 맡는다.
- 그 편집기를 폐기하고 편집 기능을 view-anything에 합친다. 한글 프로그램이 없는 PC에서도 한글 문서를 앱 하나로 열고, 고치고, 저장할 수 있게 하려는 것이다.
- 기존 편집기 사용자는 그 편집기의 마지막 업데이트에서 안내를 받고 옮겨 온다. 그들이 손에 익힌 한글 2024식 메뉴와 단축키를 1차에 갖추는 이유다.
- **성공 기준**:
  - 기존 편집기 사용자가 view-anything 하나로 일상 편집을 한다. 일상 편집은 글 고치기, 표·그림·캡션·각주, 정렬, 저장, 인쇄다.
  - 저장 때문에 원본을 잃는 일이 없다.

## 목표 / 비목표 / 안티목표
- **목표**
  - 읽기 화면에서 "편집"으로 들어가 HWP/HWPX를 고치고, 원래 형식으로 저장한다.
  - 원본 저장은 결과를 확인한 뒤에만 한다. 편집하기 전의 원본은 백업한다.
  - 저장하지 않은 편집은 자동 저장본으로 복구할 수 있다.
  - OS 인쇄 대화상자로 인쇄하고, PDF로도 저장한다.
  - 한글 2024식 메뉴 구성과 단축키를 제공한다.
  - Windows와 Linux(deb, AppImage)를 함께 지원한다.
- **비목표 (이번에는 하지 않음)**
  - 새 문서 만들기
  - 암호 문서와 DRM 문서의 편집(지금처럼 거절 문구만 보인다)
  - HML 열기·저장
  - 명령줄·MCP 자동화, 진단 내보내기
  - 원본과 시각적으로 똑같다는 보장
  - 기본 앱 가져가기(설치 정책은 바꾸지 않는다)
  - 한컴 글꼴(함초롬 등) 탑재
  - 편집 중 파일 감시
  - 보안 메뉴, 파일 메뉴의 최근 문서 하위 메뉴
- **안티목표 (이렇게 되면 실패)**
  - 저장했는데 내용이 조용히 빠지거나 원본이 깨지는 것
  - 편집 기능 때문에 읽기로 여는 속도가 느려지는 것(studio·글꼴·편집 코드가 읽기 경로에 들어감)
  - 저장하지 않은 편집이 닫기·업데이트 재시작·편집 끝내기로 확인 없이 사라지는 것
  - 한글 IME 입력이 깨지는 것
  - CSP 완화가 외부로 나가는 통로를 여는 것
  - vendor를 너무 많이 고쳐서 upstream을 올릴 수 없게 되는 것

## 제약
- 공개 저장소(MIT)다. 사내 편집기의 코드·내부 구조·배포 정보는 가져오지 않는다. 한컴 아이콘·로고·글꼴도 쓰지 않는다.
- `@rhwp/core`는 0.9.1로 정확히 고정돼 있다. wasm(약 27.9MB)은 앱 전체에 한 벌만 둔다.
- 시작 속도가 핵심 가치다. 편집 코드와 studio는 편집을 시작할 때만 로드한다. `check:bundle`이 이를 검사한다.
- 원본 보호는 앱 공통 규칙을 따른다.
  - 원본 덮어쓰기는 처음 읽은 바이트와 같을 때만 원자 교체한다(`writeFileChecked`).
  - 복사본 저장은 기존 파일을 교체하지 않는다(`writeFileNew`).
- Tauri는 iframe 문서에도 같은 CSP 헤더를 붙인다(스파이크에서 확인). 그래서 studio가 쓰는 출처는 메인 CSP에 있어야 한다.
- 편집 한도는 읽기와 같은 100MiB다. 이미지가 많은 대형 문서로 구현 단계에서 다시 잰다.
- Rust는 CI와 같은 1.99.0을 쓴다.

## 접근 방법

| 방법 | 장점 | 단점 | 결과 |
|---|---|---|---|
| **(a)** upstream rhwp-studio v0.9.1(MIT)을 vendoring해 같은 출처 iframe으로 띄우고, 우리 기능은 우리 트리의 확장 코드로 붙인다 | 엔진과 같은 저자가 만든 완성된 편집 UI다(명령 수백 개, 대화상자, 자동 저장). 엔진과 버전을 맞추기 쉽다 | 번들이 커진다(studio 약 1MB, 글꼴 31.1MB). 메뉴·키를 바꾸려면 DOM과 키 처리에 끼어들어야 한다 | **채택** |
| (b) `@rhwp/core` 편집 API 위에 편집 UI를 직접 만든다 | 앱 UI 규칙(tokens·base.css·대화상자)과 완전히 맞는다 | 커서·선택·IME·표·대화상자를 처음부터 만들어야 한다. 수개월 걸리고, 엔진이 바뀔 때마다 따라가야 한다 | 기각 |
| (c) 기존 사내 편집기의 코드를 옮긴다 | 사용자가 익숙한 동작이 그대로 온다 | 사내 라이선스라 공개 저장소에 넣을 수 없다. 스택이 다르고(React), 엔진이 구버전 studio(0.8.4) 기반이다 | 기각 |

하위 결정이 두 개 있다.
- **studio를 띄우는 자리**: 같은 출처 iframe을 쓴다. 별도 창이나 다른 출처를 쓰지 않는다.
  - 파일마다 창 하나라는 정책을 유지한다. 제목줄·닫기 확인·업데이트 잠금도 그대로 재사용한다.
  - wasm asset과 IndexedDB를 읽기 뷰어와 같은 출처에서 쓴다.
  - 대가: iframe 코드가 부모 창의 Tauri에 닿을 수 있다. 고정·검토한 vendor 코드를 앱 코드로 보고 이 위험을 받아들인다(아래 "보안").
- **메뉴줄**: 한글 2024식 메뉴는 studio 메뉴줄을 고쳐서 만든다. 앱이 메뉴줄을 따로 그리지 않는다.
  - 앱 `Menubar`에는 하위 메뉴와 상황별 탭이 없다.
  - studio의 도구상자와 서식줄은 studio 메뉴줄 바로 아래에 붙어 있다.

## 결정 사항

### 사용자가 정한 것 [사용자]
- **범위**: HWP/HWPX 편집과 저장, 자동 저장 복구, 인쇄·PDF, 한글 2024식 메뉴·단축키. 새 문서, 암호 문서, HML, CLI/MCP, 진단 내보내기는 뺀다.
- **대상 OS**: Windows와 Linux를 함께 낸다. WebKitGTK에서 동작하지 않는 기능은 명시적으로 끈다.
- **편집 진입**: 지금의 가벼운 읽기 화면으로 연다. 문서 막대의 "편집" 버튼으로 편집 화면에 들어간다.
- **메뉴줄은 하나**: 편집 중에는 앱 문서 막대를 숨기고 studio 메뉴줄만 둔다. 그 "파일" 메뉴에 저장·다른 이름으로 저장…·열기…·인쇄…·백업 폴더 열기·편집 끝내기를 넣는다. Linux에는 인쇄…가 없다(6절).
- **글꼴**: upstream 글꼴 전체(69개, 31.1MB, 라이선스 PDF 포함)를 싣는다. 문서가 쓰는 글꼴만 불러온다.
- **저장**: 확인한 뒤에 원본을 저장한다(아래 "확인 후 저장"). 엔진이 내용 손실을 보고하거나 원래 형식으로 쓸 수 없으면 다른 이름으로 저장만 허용한다.
- **원본 백업**: 편집할 때마다 처음 덮어쓰기 직전의 파일 하나를 앱 데이터 폴더에 보관한다. 한 번 편집하는 동안 여러 번 저장해도 백업은 편집하기 전 원본 하나이고, 중간 저장본은 남기지 않는다. 파일 메뉴에 "백업 폴더 열기"를 둔다.
- **확인 실패**: 다른 이름으로 저장도 원본 저장과 같은 확인(다시 열기, 쪽 수 비교)을 거친다. 확인이 실패하면 "확인하지 못한 파일" 경고를 띄우고, 기본 선택은 취소다. 그래도 저장하면 새 파일에 쓰되 창은 원래 파일에 머문다. 편집 상태와 초안도 그대로 둔다.
- **다른 이름으로 저장한 뒤**: 창이 새 파일로 전환된다. 제목·경로·기준 바이트가 새 파일 것으로 바뀌고, 그 뒤 Ctrl+S는 새 파일에 저장한다.
- **복구 안내**: 자동 저장본이 있는 파일을 열면 읽기 화면 위에 배너를 띄운다.
- **IME**: 한글 입력은 구현 단계에서 사용자가 실제 앱으로 직접 확인한다. 자동화로는 한/영 전환을 할 수 없다.
- **단축키 충돌**: 편집 화면 안에서는 한글 키가 이긴다. 예를 들어 Ctrl+Shift+T는 배분 정렬이다. 이때 테마는 제목줄 버튼으로 바꾼다. 읽기 화면과 다른 뷰어에서는 지금처럼 테마 순환이다.
- **PDF**: 인쇄 대화상자의 "PDF로 저장"을 쓴다. Windows는 WebView2 인쇄 미리보기다. Linux는 인쇄를 내지 않는다(6절).
- **한글 2024식 메뉴·단축키**: 1차에 새로 구현한다. 기존 편집기 코드를 보지 않고, 한컴 공개 도움말과 사용자 동작만으로 만든다.
- **기본 앱**: 바꾸는 방법만 안내한다("파일 우클릭 > 연결 프로그램 > 다른 앱 선택 > 항상").

### 내가 정한 것 [내 판단]
- upstream **rhwp-studio v0.9.1**(`edwardkim/rhwp`, commit `981ce66b`)을 vendoring한다. `@rhwp/core` 0.9.1과 같은 릴리스다.
- **wasm은 한 벌**이다. studio도 읽기 워커와 같은 `@rhwp/core/rhwp_bg.wasm` asset을 쓴다.
- **studio 확장 코드는 우리 트리에 둔다**(`src/office/hwp/studio-ext/`).
  - studio 빌드가 alias `@va-studio-ext`로 이 폴더를 묶는다.
  - 확장 코드는 studio 파일을 import하지 않는다. 필요한 것은 `deps`로 받고, 그 모양은 우리 인터페이스로 정의한다.
  - 그래서 우리 `tsc`·Biome·Vitest를 그대로 거친다. vendor 트리는 계속 검사에서 뺀다.
- **형식 결정**:
  - 다른 이름으로 저장할 때 형식은 고른 확장자로 정한다.
  - 저장 단계가 쓰는 원래 형식은 앱이 기준 파일의 바이트로 판별한 값이다(`guard.ts`). studio의 `sourceFormat`은 쓰지 않는다. 다른 이름으로 저장한 뒤에는 studio가 문서를 다시 불러오지 않으므로 studio의 값이 옛 형식으로 남는다. 예를 들어 HWP3 문서를 hwp로 저장하면 그 창의 기준 형식은 HWP5가 되고, HWP3 제한도 풀린다.
- **받아들인 손실**:
  - 다른 이름으로 저장하면서 사용자가 확인한 손실 목록을 창이 기억한다.
  - 그 뒤 Ctrl+S에서 손실 보고가 기억한 목록 안에 있으면 그대로 저장한다. 그 파일에는 이미 손실이 반영돼 있기 때문이다.
  - 목록에 없는 손실이 새로 생기면 그 항목만 보여 주는 confirm을 거친다. 기본 선택은 취소다. 확인 단계와 충돌 검사는 그대로 거친다.
  - 비교 방법: 손실 보고(`contentLoss()` JSON, `schemaVersion: 1`, `losses[]`의 각 항목은 `code`·`subject`·`path`·`reason`·`resourceId?`)를 `(code, subject, reason, resourceId)` 묶음별 건수로 센다. 어느 묶음이든 받아들인 건수보다 많아지면 새 손실이다. `path`는 문서 안 위치라 편집하면 바뀌므로 비교에 넣지 않는다.
  - 보고서의 모양이 이 스키마와 다르면(버전, 필드, `count`와 항목 수 불일치) 저장하지 않고 `alert`한다. studio의 `parseContentLossReport`와 같은 기준이다.
  - 처음 연 원본에는 이 규칙을 쓰지 않는다. 원본은 손실이 있으면 계속 다른 이름으로 저장만 허용한다.
- **초안을 지우는 시점**:
  - 저장 성공, 배너의 [버리기], 편집 끝내기와 창 닫기에서 "버리기"·"닫기"를 확인했을 때 지운다.
  - 업데이트 재시작이나 비정상 종료 때는 남긴다. 사용자가 편집을 버리려 한 것이 아니기 때문이다.
  - 다른 창의 초안은 지우지 않는다. 지우는 것은 그 창의 초안뿐이다.
- **초안이 있는 파일의 편집 진입**: 배너를 무시하고 "편집"을 누르면 복구 / 버리고 편집 / 취소를 고르는 확인 창을 띄운다. 기본은 취소다. 그래서 한 파일에는 버려진 초안이 하나만 남는다.
- **다시 읽은 바이트가 다를 때**: 원자 교체 뒤 다시 읽은 바이트가 쓴 것과 다르면 기준 바이트를 다시 읽은 디스크 바이트로 바꾼다. 문서는 dirty로 두고 초안도 지우지 않는다. 다음 저장의 충돌 검사가 실제 디스크 상태와 비교하게 하기 위해서다.
- **편집 한도의 기준**: 대상 PC 메모리를 8GiB로 가정한다. 이미지가 많은 합성 문서로 재서 편집 진입 때 프로세스 트리 메모리가 1GiB 넘게 늘거나 진입이 10초를 넘으면, 그 크기 아래로 편집 한도를 낮춘다. 그때까지는 읽기와 같은 100MiB다.
- **복구본의 기준이 바뀐 경우**: 기준 바이트가 지금 파일과 다르면 배너에 "그 뒤 파일이 바뀌었습니다"를 덧붙이고, 복구한 문서는 다른 이름으로 저장만 허용한다.
- **백업 보관**: 문서마다 최근 5번의 편집에서 만든 백업을 둔다. 30일이 지난 백업은 앱 시작 때 지운다. 백업을 쓰지 못하면 덮어쓰지 않고 다른 이름으로 저장을 안내한다.
- **편집 한 번의 범위**: 편집 화면에 들어간 때부터 나올 때까지다. 다른 이름으로 저장해 창이 새 파일로 바뀌면 새 파일 기준으로 편집이 새로 시작된다. 그래서 새 파일을 처음 덮어쓰기 전에도 백업을 하나 만든다.
- **초안 색인**: 30일이 지난 항목은 앱 시작 때 초안과 함께 지운다. 백업과 같은 기준이다.
- **편집 중 열기**: "열기…"(Ctrl+O)를 편집 화면 파일 메뉴에도 넣는다. 파일이 열린 창이므로 앱 정책대로 새 창에서 열린다. 최근 파일은 편집을 끝낸 뒤 앱 메뉴에서 연다.
- **upstream이 옮겨 둔 키는 남긴다**: Ctrl+M 연속 키, Alt+Shift 정렬, Alt+F10, Alt+Enter. 한컴 원래 키는 그 위에 더한다.
- **한컴과 같은 키에 다른 기능이 있는 경우**: 한컴의 그 기능이 이 앱에 없으면 upstream 키를 유지한다(아래 대조표의 "다름" 행).
- **한컴 Ctrl+M 글자 색 연속 키**(K·R·B·D·G·Y·C·W)는 1차에서 뺀다. upstream이 Ctrl+M을 다른 명령에 쓰고 있다.
- **1차에서 빼는 것**:
  - 보안 메뉴(문서 암호): 암호 문서가 범위 밖이다.
  - 최근 문서 하위 메뉴: 편집을 끝낸 뒤 앱 메뉴에서 연다.
  - 표 칸 안에 개체를 붙여 넣는 것의 거부: 메뉴·키가 아니라 엔진 동작이다. upstream 이슈로 다룬다.
- **Alt+V**: 650ms 안에 T가 오면 투명 선이다. 다른 키가 오면 그 키는 삼키고 바로 다른 이름으로 저장한다. 저장 대화상자가 뜨기 전에 친 글자가 본문에 들어가지 않게 하기 위해서다. 650ms 안에 Esc가 오면 취소한다(저장하지 않는다).
- **한글 2024식 키를 처리하지 않는 경우**: studio 대화상자가 떠 있거나, 편집기 밖의 입력칸(대화상자 입력, 서식 콤보)에 포커스가 있을 때. 파일 키와 앱 키는 그대로 처리한다.
- **표 만들기 격자**: 격자 팝업은 줄 수 입력칸이 없으므로 처음 포커스는 1줄 1칸 칸이고(칸 하나만 Tab 정지점), Tab 순서는 취소, 격자, "표 만들기…"이며 후자가 상세 대화상자를 열어 줄 개수에 포커스한다.

## 스파이크 결과 (Windows, 저장소 밖 임시 사본, 폐기함)

| 항목 | 결과 |
|---|---|
| 빌드 | AI·hwpctrl·CanvasKit 없이 빌드된다. wasm 한 벌 |
| CSP | `connect-src 'self'`, `font-src blob:`, `frame-src 'self'`로 동작한다. Tauri가 iframe 문서와 `print.html`에도 CSP 헤더를 붙인다 |
| 핸드셰이크 | 0.28초 |
| 편집 진입 | 예제 1.18초, 48쪽 130KB 문서 1.52초 |
| dirty | host 훅의 `onDirtyChanged`가 동작한다 |
| 내보내기 | 손실 0건. 워커로 다시 열기 0.7~1.0초 |
| 저장 | `writeFileChecked`로 쓰고 `notifySaved`로 dirty를 해제한다 |
| 키 | iframe capture keydown으로 Ctrl+S를 가로챌 수 있다 |
| 인쇄 | `automation.execute('file:print-to-pdf', {allowDialog:true})` → WebView2 인쇄 미리보기 → "PDF로 저장". PDF에 검색 가능한 텍스트와 링크가 남는다 |
| 테마 | `setThemeMode`로 바로 바뀐다. Local Font Access 권한 창은 뜨지 않는다 |
| 메모리 | 편집 진입 시 +24MB(프로세스 트리 646 → 670MB), JS 힙 12MiB |
| 미확인 | 한글 IME, Linux 전부, 이미지가 많은 수십 MB 문서 |

스파이크에서 새로 알게 된 것:
- embed 모드는 숨기는 파일 명령을 등록하지 않으므로 디스패치도 되지 않는다. 인쇄는 `05-embed-print`가 `file:print-to-pdf`만 등록해 두고, studio 메뉴·도구 상자 항목은 그대로 지운다. `ext:va-print`가 유일한 메뉴 항목이다.
- `?chrome=embed`에서는 메뉴줄·도구상자·상태줄을 `chrome.set({visibility})`로 따로 숨길 수 있다. 표시만 바뀌고 명령은 살아 있다.
- 자동화 API로 `ext:` 접두 명령을 등록하고 메뉴에 넣을 수 있다(`registerCommand`, `addMenuItem`). 함수를 넘겨야 하므로 iframe 안에서 등록한다.
- 한글 IME 상태에서 `e.key`는 자모('ㄴ')나 `Process`다. 키는 `e.code`로 판별해야 한다.
- upstream 0.9.1에는 Ctrl+K·Ctrl+M·Alt+V·Ctrl+G 연속 키와 도구상자 표시 전환이 이미 있다. 브라우저가 Ctrl+N을 예약하므로 upstream은 한컴의 Ctrl+N 계열 일부를 Ctrl+M으로 옮겼다.

## 화면

읽기 화면(지금과 같고 "편집" 버튼이 더해진다). 복구할 초안이 있으면 배너가 뜬다.
```
┌ 문서.hwpx — view-anything                          [테마][—][□][×] ┐
│ 파일  보기                                               [편집]     │ ← 앱 문서 막대
│ ⚠ 저장하지 않은 편집 내용이 있습니다(12-02 14:05)  [복구] [버리기]  │ ← 초안이 있을 때만
│                     (쪽 SVG, 연속 스크롤)                            │
│ 3 / 48쪽 · 읽기 전용                                 100% ──●──     │
└────────────────────────────────────────────────────────────────────┘
```

편집 화면(메뉴줄 하나). 앱 문서 막대는 숨고 제목줄 아래가 모두 studio다.
```
┌ ● 문서.hwpx — view-anything                        [테마][—][□][×] ┐ ← 앱 제목줄
│ 파일 편집 보기 입력 서식 쪽 검토 도구 [표] [그림]              [⌃] │ ← studio 메뉴줄
│ [기본 도구상자: 아이콘 …]                                            │    [표]는 초록, [그림]은 주황.
│ [서식 도구상자: 글꼴 ▾ 크기 ▾ 가 가 가  정렬 …]                      │    상황에 따라 보임.
│                     (studio 편집 영역)                               │    [⌃]는 도구상자 접기 버튼
│ 1 / 48쪽 …                                                           │ ← studio 상태줄
└────────────────────────────────────────────────────────────────────┘
```

## 구조

```
src/office/hwp/viewer.ts            읽기 화면(워커 + SVG). "편집" 버튼만 더한다
src/office/hwp/edit/                앱 쪽. lazy 청크
  studio-host.ts                    iframe 생성, rhwp-connect 핸드셰이크, MessageChannel RPC
  edit-mode.ts                      진입·이탈, dirty 연결, 닫기·업데이트 가드
  save.ts                           확인 후 저장 상태 기계(순수, 입출력 주입)
  recovery.ts                       초안 색인, 복구 배너
     │ iframe /hwp-studio/index.html?chrome=embed&lang=ko&wasm=<asset URL>
     ▼
vendor/rhwp/rhwp-studio/            upstream 0.9.1 + 작은 패치(PATCH.md)
  main.ts ── installVa(deps) ──▶ src/office/hwp/studio-ext/   iframe 안쪽. studio 빌드에만 들어간다
                                   host.ts       window.rhwpStudio.host 훅, ext:va-* 명령
                                   keys.ts       편집 화면의 모든 키
                                   menus.ts      한글 2024식 메뉴 배치, 표·그림 탭
                                   menu-keys.ts  메뉴 키보드 탐색
                                   menu-state.ts 회색 항목의 이유
                                   toolbox.ts    도구상자 3단계 접기
                                   studio-ext.css
src-tauri/src/                      hwp_backup, hwp_backup_dir 명령
```

## 1. vendoring과 빌드

- **배치**: `vendor/rhwp/`(아래 `rhwp-studio/`, `rhwp-shared/`, `assets/`와 `LICENSE`, `UPSTREAM`, `PATCH.md`, `patches/`)
  - 넣는 것: `index.html`, `src/`, `public/`(print.html, theme-init.js, locale-init.js, 아이콘), `fonts/` 전체, `LICENSE`, `UPSTREAM`(태그·SHA), `PATCH.md`
  - 빼는 것: `e2e/`, `tests/`, `public/samples`, `public/rhwp*`, upstream의 vite·package 설정. 빌드가 되면 `src/ai`도 뺀다.
- **갱신**: `scripts/vendor-rhwp-studio.mjs`가 고정 SHA를 받아 가지치기한 뒤 패치를 다시 적용한다.
- **검사 제외**: vendor 트리는 `tsc`·Biome·Vitest에서 뺀다. upstream은 TS 7, 우리는 TS 6이다.
- **vendor 패치**(`PATCH.md`에 기록, `vendor/las/PATCH.md` 방식):
  1. `src/embed/protocol.ts`: 부모 출처가 `location.origin`과 같을 때도 받는다.
  2. `src/core/wasm-bridge.ts`: `?wasm=`로 받은 같은 출처 URL로 `init({ module_or_path })`를 부른다.
  3. `src/main.ts`: `import { installVa } from '@va-studio-ext'`와 호출 한 줄. 자리는 5절 "연결 지점"을 따른다.
  6. `src/ui/table-create-dialog.ts`: 격자의 키보드·화면 낭독 지원(5절).
  7. `src/command/commands/insert.ts`: 그림 캡션 되돌리기(5절).
  8. `src/ui/command-palette.ts`: `/` 팔레트가 비활성 명령을 흐리게 표시하고 실행하지 않는다. 실행 가능한 것처럼 보이는데 눌러도 아무 일이 없었기 때문이다.
  - 6·7·8은 upstream에 제안할 후보로 표시한다. 그 밖은 모두 `studio-ext/`에 둔다.
- **빌드**: 루트에 `vite.studio.config.ts`를 둔다.
  - 경로: `root: vendor/rhwp/rhwp-studio`, `base: /hwp-studio/`, `outDir: build/hwp-studio`
  - define으로 AI, hwpctrl, 외부 웹 글꼴을 끈다(`__RHWP_AI__`, `__RHWP_HWPCTRL__`, `__RHWP_DISABLE_EXTERNAL_WEBFONTS__`). 앱 버전은 `__APP_VERSION__`으로 넣는다.
  - alias: `@wasm` → `node_modules/@rhwp/core`, `@va-studio-ext` → `src/office/hwp/studio-ext/index.ts`, CanvasKit 렌더러 → stub
  - VitePWA는 쓰지 않는다. 출력의 `.wasm`은 지운다.
  - `build:studio` 스크립트는 `build:runtime`처럼 `predev`와 `build`가 먼저 실행한다.
  - 메인 `vite.config.ts`는 dev에서 `/hwp-studio/`를 서빙하고, build에서 `dist/hwp-studio/`로 복사한다.
  - `@noble/hashes`를 정확 버전으로 devDependency에 넣는다(studio가 쓴다).
- **`scripts/check-bundle.mjs` 규칙 추가**:
  - `dist/hwp-studio/**`에 `.wasm`, `sw.js`, `manifest.webmanifest`가 없다.
  - 같은 트리에 `anthropic`·`canvaskit` 문자열이 없다. 외부 호스트 URL은 허용 목록 `STUDIO_HOSTS = ["cdn.jsdelivr.net", "www.w3.org", "example.com"]`의 것만 문자열로 나올 수 있다(외부 웹 글꼴은 define으로 꺼져 있고 CSP도 외부 출처를 막는다).
  - 한글 읽기 뷰어 청크가 편집 청크를 정적으로 참조하지 않는다.
  - 앱 청크(`dist/assets/**`)에 `studio-ext` 코드가 없다.
  - `rhwp_bg*.wasm` 한 벌 규칙은 그대로다.
- **라이선스**: `public/licenses/rhwp-studio/`에 MIT, 글꼴 라이선스(카페24·해피니스 산스 PDF 포함), `@noble/hashes` 고지를 원본 그대로 둔다. `tests/hwp-notices.test.ts`가 바이트 비교 대상을 넓힌다.

## 2. 편집 모드

### iframe 안쪽 (`studio-ext/`)
- **`host.ts`**: `window.rhwpStudio.host`로 다음을 노출한다.
  - `isDirty`, `onDirtyChanged`, `exportWithReport(format)`, `sourceFormat`, `pageCount`, `setThemeMode`, `currentDraftId`
  - `setHostHandler(handler)`: 앱이 핸드셰이크 뒤에 부른다. 그 전에는 아래 `ext:va-*` 명령이 회색이다.
  - `ext:va-*` 명령(저장, 다른 이름으로 저장…, 열기…, 인쇄…, 백업 폴더 열기, 편집 끝내기)을 등록하고 "파일" 메뉴 위쪽에 넣는다. 실행하면 handler로 앱에 알린다.
  - embed 모드가 남기는 studio 항목(쪽 설정, 정보)은 그대로 둔다.
- **`keys.ts`**: 편집 화면의 키는 이 한 곳에서 처리한다. studio 창의 `window`에 capture keydown을 건다.
  - 판별은 `e.code`로 한다.
  - 앱 키(Ctrl+Shift+O, F11, Ctrl+,)는 막고 handler로 앱에 넘긴다. 앱이 같은 키 이벤트를 최상위 window에 다시 보내므로 `src/main.ts`와 뷰어 핸들러는 고치지 않는다.
  - 파일 키(Ctrl+S·O·P, Alt+S·O·P, Ctrl+Shift+S, Alt+V)는 `ext:va-*` 명령으로 보낸다.
  - 단 F5 셀 블록에서 Ctrl+Shift+S는 블록 합계다(블록 합계를 쓸 수 없으면 다른 이름으로 저장).
  - 한글 2024식 키는 5절 표를 따른다.

### 앱 쪽 (`edit/`)
- **`studio-host.ts`**: iframe `/hwp-studio/index.html?chrome=embed&lang=ko&wasm=…`를 만든다.
  - wasm URL은 `@rhwp/core/rhwp_bg.wasm?url`로 정한다. 읽기 워커와 같은 asset이다.
  - `rhwp-connect` 핸드셰이크(200ms 간격 재시도, 시간 초과)와 MessageChannel RPC(`ready`, `loadFile`, `notifySaved`, `chrome.set`, `automation.execute`)를 맡는다.
  - `host` 훅을 읽고 `setHostHandler`를 부른다.
  - iframe을 만들기 전에 `va.theme`를 studio 설정(`rhwp-settings`의 `theme.mode`)에 반영한다. 테마가 바뀌면 `setThemeMode`를 부른다.
  - iframe sandbox는 `allow-scripts allow-same-origin allow-modals`다.
- **화면**: 편집 중에는 앱 `documentBar`를 숨기고 제목줄과 iframe만 둔다. studio의 메뉴줄·도구상자·서식줄·상태줄은 그대로 보인다.
- **`edit-mode.ts`**:
  - **진입**
    - 암호·DRM·열기 실패 문서는 편집 버튼을 끈다.
    - HWP3는 경고 배너를 띄우고 다른 이름으로 저장만 허용한다.
    - 읽기 워커를 종료하고 iframe을 띄운다. 이미 가진 바이트를 기준값으로 `loadFile`한다.
  - **dirty**: `onDirtyChanged`를 다음에 연결한다.
    - 제목의 "● "
    - `registerUpdateGuard`
    - `platform.onCloseRequested`(`DISCARD_CLOSE`)
    - `beforeunload`
  - **이탈**
    - dirty이면 `confirmDiscard(DISCARD)`를 거친다. 버리기를 확인하면 그 창의 초안도 지운다(창 닫기의 "닫기"도 같다).
    - 그 뒤 iframe을 제거하고, 마지막으로 저장한 바이트를 새 워커로 다시 그린다.
    - 승인된 닫기에서는 iframe부터 제거한다. studio 자체의 `beforeunload`가 뜨지 않게 하기 위해서다.
  - **업데이트 잠금**: 기존 inert가 iframe 컨테이너까지 덮는다.
- **`viewer.ts`**: 읽기 화면 `documentBar`에 "편집" 버튼을 더한다. 읽기 화면의 Ctrl+A·복사·세 번 클릭 핸들러는 편집 중에 동작하지 않게 한다.
- **문구**: 새 문구는 `src/ui/strings.ts`에 둔다. 기존 `SAVED`·`DISCARD`·`DISCARD_CLOSE`·`CONFLICT_RELOAD`를 재사용한다.

## 3. 확인 후 저장 (`save.ts`)

저장(Ctrl+S, Alt+S, 파일 > 저장)은 다음 순서를 따른다. 한 단계라도 실패하면 원본은 그대로다.

| 단계 | 실패할 때 | 피드백 |
|---|---|---|
| dirty가 아니다 | — | 아무것도 하지 않는다 |
| 기준 형식(앱이 판별한 값)으로 `exportWithReport` | 예외, 손실 보고의 모양이 다르다 | `alert` |
| 처음 연 파일인데 손실 보고가 1건 이상이다. 또는 HWP3다. 또는 형식이 다른 복구본이거나 기준이 바뀐 복구본이다 | — | 이유를 `alert`하고 다른 이름으로 저장만 허용한다 |
| 다른 이름으로 저장해 전환한 파일인데, 받아들인 건수를 넘는 손실이 있다 | 취소 | 늘어난 항목만 보여 주는 confirm. 기본 선택은 취소. 확인하면 받아들인 손실을 지금 보고로 바꾼다 |
| 새 워커로 내보낸 바이트를 연다(`openInWorker` 재사용). 쪽 수를 studio와 비교한다 | 불일치·실패 | `alert`. 파일은 그대로 |
| 원본 백업: 이번 편집에서 처음 덮어쓸 때만 기준 바이트를 앱 데이터 `hwp-backups/`에 쓴다 | 실패 | `alert`. 덮어쓰지 않고 다른 이름으로 저장을 안내한다 |
| `platform.writeFileChecked(path, base, bytes)` | false | `notice(CONFLICT_RELOAD, "warning")` |
| 같은 단계 | 예외 | `alert` |
| 다시 읽어 바이트를 비교한다 | 불일치 | `alert`. 기준 바이트를 다시 읽은 값으로 바꾸고 dirty와 초안을 유지한다 |
| 확정: 기준 바이트 갱신, `notifySaved`, 초안 삭제, 제목 갱신 | — | `toast(SAVED)` |

- **다른 이름으로 저장**:
  - `saveDialog`에 hwp/hwpx 필터를 둔다. 고른 확장자의 형식으로 내보낸다.
  - 손실이 있으면 손실 목록을 보여 주는 confirm을 거친다. 확인하면 그 목록을 받아들인 손실로 기억한다.
  - 원본 저장과 같은 확인(새 워커로 다시 열기, 쪽 수 비교)을 거친다.
  - `writeFileNew`로 쓰며 기존 파일은 교체하지 않는다. 쓴 뒤 다시 읽어 바이트를 비교한다.
  - 성공하면 창이 새 파일로 전환된다: 경로·제목·기준 바이트·기준 형식을 바꾸고, `notifySaved`를 부르고, 초안을 지우고, 최근 파일에 추가한다. 새 파일 기준으로 편집이 새로 시작되므로 다음 덮어쓰기 전에 백업을 하나 만든다.
- **확인이 실패한 다른 이름으로 저장**:
  - "확인하지 못한 파일입니다" 경고(`confirmDanger` 계열)를 띄운다. 기본 선택은 취소다.
  - 그래도 저장하면 `writeFileNew`로 새 파일에 쓴다. 창은 전환하지 않는다. 기준 파일·기준 바이트·dirty·초안은 그대로다.
  - 쓴 뒤 `toast`로 저장한 경로를 알린다. 이 파일은 최근 파일에 넣지 않는다.
- **백업**:
  - 이름은 `<원본 이름>.<yyyyMMdd-HHmmss>.<확장자>`다. 같은 초에 또 쓰면 시각 뒤에 `-1`~`-99`를 붙인다.
  - 폴더 키는 문서 경로를 `canonical_path`로 정규화(실제 대소문자, `\\?\` 제거)한 뒤 SHA-256 앞 16자리로 만든다. 창 경로와 읽기·쓰기에는 열 때의 경로를 그대로 쓴다.
  - 쓰기와 정리는 Rust 명령(`hwp_backup`, `hwp_backup_dir`)이 맡는다. 백업 폴더 열기는 `hwp_backup_dir(key)`가 돌려준 경로를 기존 `platform.openWithDefaultApp`으로 연다. 앱 데이터 경로 밖에는 쓰지 않는다.
  - "백업 폴더 열기"는 OS 파일 관리자로 그 폴더를 연다.
- **편집 중 외부 변경**: 한글 뷰어에는 파일 감시가 없다. 외부 변경은 저장할 때 충돌로 드러난다.
- **IME 조합 중 저장**: 조합을 확정한 뒤 저장해야 한다. 사용자가 실제 앱에서 확인한다.

## 4. 자동 저장 복구 (`recovery.ts`)
- studio는 IndexedDB `rhwpStudioAutosave`/`drafts`에 초안을 쓴다. 초안은 항상 HWP 바이트이고, 10초 유휴 뒤나 최대 10분 간격으로 쓴다.
- 호스트는 localStorage `va.hwp.drafts.v1`에 색인을 둔다: draftId → {경로, 기준 바이트 sha256, 원래 형식, 시각}.
  - 읽기 화면은 이 색인만 본다. 배너를 띄우려고 studio를 띄우지 않는다.
- **배너**: 파일을 열 때 맞는 초안이 있으면 warning 배너 "저장하지 않은 편집 내용이 있습니다(시각) [복구] [버리기]"를 띄운다.
  - 다른 창이 지금 편집 중인 초안은 제외한다. 창마다 heartbeat를 남겨 판단한다.
  - 편집 중인 창은 Web Locks `va.hwp.edit.v1:<id>`도 잡으며, 잡힌 초안은 heartbeat와 상관없이 제외한다(숨긴 창은 타이머가 느려질 수 있다). 색인의 경로는 `canonical_path`로 정규화한 경로다.
- **[복구]**: 편집 화면에 들어가 초안 바이트를 `loadFile`한다. 다음 경우에는 다른 이름으로 저장만 허용한다.
  - HWPX 문서의 복구본(초안이 HWP 바이트이므로)
  - 기준 바이트가 바뀐 복구본
- **[버리기]**: 초안과 색인을 지운다.
- **그 밖에 지우는 시점**: 저장 성공(`notifySaved`), 편집 끝내기와 창 닫기에서 "버리기"·"닫기"를 확인했을 때. 업데이트 재시작이나 비정상 종료 때는 남긴다. 어느 경우든 지우는 것은 그 창의 초안뿐이다.
- **초안이 있는 파일에서 "편집"**: 배너를 무시하고 편집을 누르면 복구 / 버리고 편집 / 취소를 고르는 확인 창을 띄운다. 기본은 취소다. 그래서 한 파일에 버려진 초안이 둘 이상 쌓이지 않는다.
- studio의 자동 저장 복구 창은 embed 모드에서 원래 뜨지 않는다. 복구는 이 배너만 맡는다.
- 초안 스키마는 고정한 studio 버전에 묶인다. studio를 올릴 때 점검 목록에서 확인한다.

## 5. 한글 2024식 메뉴·단축키

### 원칙
- 기존 편집기 코드를 보지 않는다. 한컴 공개 도움말과 사용자 동작만으로 새로 만든다.
- upstream 0.9.1에 이미 있는 것은 다시 만들지 않는다(Ctrl+K·M·G 연속 키, Alt+V,T, 도구상자 표시 전환, 하위 메뉴 회색 처리, 열린 메뉴에서 글자 하나로 실행).
- 공개 문서에는 한컴 도움말 기준의 동작만 적는다.

### 연결 지점
- `installVa`는 studio `main.ts` 최상위의 `pruneEmbedChrome()` 바로 뒤에서 부른다.
  - 그 시점은 `initialize()` 안의 `new MenuBar(...)`보다 앞선다. 그래서 확장 코드가 메뉴 DOM을 바꿔 두면 MenuBar가 바뀐 DOM을 읽는다. upstream의 `pruneEmbedChrome`도 같은 방식이다.
  - `getMenuModel`도 DOM에서 읽으므로 자동화 API와도 맞는다. `index.html`은 고치지 않는다.
- 키 처리는 `window` capture로 건다. studio가 `document` capture로 거는 리스너보다 먼저 돈다.

### 한컴 공개 도움말 대조
출처: 한컴오피스 한글 웹 도움말 9.0판 단축키 표 <https://help.hancom.com/hoffice/webhelp/9.0/ko_kr/hwp/view/toolbar/shortcut(table).htm> (2026-12-02 확인). 2024판 도움말은 확인하지 못했다. upstream 키는 rhwp-studio 0.9.1 `src/engine/input-handler-keyboard.ts`와 `src/command/commands/*.ts` 기준이다.

| 키 | 한컴 도움말 9.0 | upstream 0.9.1 | 이 앱 | 판정 |
|---|---|---|---|---|
| Ctrl+N,T | 표 만들기 | 없음 | 표 만들기 | 일치 |
| Ctrl+N,I | 그림 | 없음 | 그림 넣기 | 일치 |
| Ctrl+N,B | 글상자 | 없음 | 글상자 | 일치 |
| Ctrl+N,M | 수식 | Ctrl+M,M | 수식(둘 다) | 일치 |
| Ctrl+N,C | 캡션 넣기 | 없음 | 캡션 넣기(표·그림 상황에 맞게) | 일치 |
| Ctrl+N,N | 각주 | Ctrl+M,N | 각주(둘 다) | 일치 |
| Ctrl+N,E | 미주 | 없음 | 미주 | 일치 |
| Ctrl+N,A / Z | 표 나누기 / 붙이기(표 안) | Ctrl+M,A / Z | 둘 다 | 일치 |
| Alt+O / S / P | 불러오기 / 저장하기 / 인쇄 | 없음 | 열기… / 저장 / 인쇄… | 일치 |
| Alt+V | 다른 이름으로 저장하기 | 투명 선 연속 키의 첫 키 | 다른 이름으로 저장(650ms 규칙) | 일치 |
| Alt+V,T | 도움말에 없음 | 투명 선(upstream 주석: "한컴 Alt+V,T 계승") | 투명 선 | **미확인** |
| Alt+N | 새 문서 | studio 전역 키 | 삼킨다(새 문서는 범위 밖) | **다름**(의도) |
| Ctrl+Shift+L / M | 왼쪽 / 양쪽 정렬 | 있음 | 그대로 | 일치 |
| Ctrl+Shift+C / R / T | 가운데 / 오른쪽 / 배분 정렬 | Alt+Shift+C / H / D로 옮김 | 한컴 키를 더한다 | 일치 |
| Alt+Shift+C | 보통 모양 | 가운데 정렬 | 가운데 정렬(upstream 유지) | **다름**: 이 앱에 보통 모양 명령이 없다 |
| Ctrl+F10 | 문자표 | Alt+F10 | 둘 다 | 일치 |
| Alt+Insert / Alt+Delete | 줄/칸 추가 / 지우기(표 안) | Alt+Enter / Alt+Delete | Alt+Insert를 더한다 | 일치 |
| Ctrl+F1 | 도구 상자 단계별 접기/펴기 | 기본 도구상자 켜고 끄기 | 3단계 순환 | 일치 |
| F10, Alt 단독 | 메뉴 | 없음 | 첫 메뉴 제목에 포커스 | 일치 |
| Ctrl+K,H / B / N | 하이퍼링크 / 책갈피 / 문단 번호 모양 | 있음 | 그대로 | 일치 |
| Ctrl+G,C / T / P / W / Q | 조판 부호 / 문단 부호 / 쪽 맞춤 / 폭 맞춤 / 100% | 있음 | 그대로 | 일치 |
| Ctrl+M,K·R·B·D·G·Y·C·W | 글자 색(검정·빨강·파랑·자주·초록·노랑·청록·흰색) | Ctrl+M을 다른 명령에 씀 | 1차에서 뺀다 | **없음** |
| Alt+Shift+V | 도움말에 없음 | 문서 비교 | 그대로 | 미확인 |
| Ctrl+Shift+H | 가로 합계(표 블록 상태) | 문서 이력 관리 | 문서 이력 관리(upstream 유지) | **다름**: 이 앱에 가로 합계 명령이 없다 |

### 새 단축키 (`keys.ts`)

| 키 | 동작 |
|---|---|
| Ctrl+N 뒤 T / I / B / M | 표 만들기 / 그림 넣기 / 글상자 / 수식 |
| Ctrl+N 뒤 C | 캡션: 표 안이나 표 선택이면 `table:caption-toggle`, 그림 선택이면 `insert:caption-toggle` |
| Ctrl+N 뒤 N / E | 각주 / 미주 |
| Ctrl+N 뒤 A / Z | 표 나누기 / 붙이기 |
| Alt+O / S / P | 열기… / 저장 / 인쇄… |
| Alt+V | 다른 이름으로 저장…(아래 규칙) |
| Ctrl+Shift+C / R / T | 가운데 / 오른쪽 / 배분 정렬(Alt+Shift 키와 같은 명령) |
| Ctrl+F10 | 문자표 |
| Alt+Insert | 줄·칸 추가(Alt+Enter와 같은 명령) |
| Ctrl+F1 | 도구상자 3단계 순환 |
| Alt 단독(눌렀다 떼기), F10 | 첫 메뉴 제목에 포커스 |
| Alt+N | 삼킨다 |

규칙:
- 첫 키와 두 번째 키를 모두 `e.code`로 판별한다. 그래서 한글 상태(`e.key`가 `Process`나 자모)에서도 똑같이 동작한다.
- 연속 키에는 시간 제한과 표시가 없다(Alt+V 제외). 두 번째 키가 표에 없으면 평소처럼 처리한다. Shift나 Alt를 함께 누른 두 번째 키도 표에 없는 키로 본다.
- 창이 포커스를 잃거나, 마우스를 누르거나, 창이 숨으면 연속 키는 끝난다.
- 실행하기 전에 `automation.isEnabled`를 본다. 쓸 수 없으면 아무것도 하지 않고 키도 먹지 않는다. 조건은 각 명령의 것을 따르고 따로 두지 않는다.
- 실행은 `automation.execute`로 한다. 메뉴·도구상자와 같은 경로다.
- **Alt+V**: 650ms 안에 T가 오면 투명 선(`view:border-transparent`)이다. 다른 키가 오면 그 키를 삼키고 바로 다른 이름으로 저장한다. 아무 키도 오지 않으면 650ms 뒤에 다른 이름으로 저장한다. 650ms 안에 Esc가 오면 취소한다(저장하지 않는다).

### 메뉴 (`menus.ts`, 시작할 때 한 번 DOM을 다시 배치)
- **순서**: 파일, 편집, 보기, 입력, 서식, 쪽, 검토, 도구, 그리고 상황별 탭(표, 그림). 한컴 도움말의 메뉴 순서(파일·편집·보기·입력·서식·쪽·검토·도구·표)와 같다.
- **파일**: `ext:va-*` 항목. 단축키 표시는 한컴처럼 Alt 키다(열기 Alt+O, 저장 Alt+S, 다른 이름으로 저장 Alt+V, 인쇄 Alt+P). Ctrl 키도 그대로 동작한다. Linux에는 인쇄 항목이 없다(6절).
- **편집**: 문서 비교와 문서 이력 관리를 검토 메뉴로 옮긴다.
- **보기**: "도구 상자" 하위 메뉴를 둔다. 접기/펴기(Ctrl+F1), 기본 도구 상자·서식 도구 상자 체크 항목이 들어간다.
- **입력**:
  - 표 만들기를 맨 앞에 둔다(표 메뉴에서 옮김).
  - 캡션 위치 9개 하위 메뉴를 "캡션 넣기"(Ctrl+N,C) 항목 하나로 바꾼다. 위치는 개체 속성에서 정한다.
  - 회전·대칭 4개는 그림 탭으로 옮긴다.
- **서식**: 개체 속성을 그림 탭으로 옮긴다. 개체 속성 키 P는 그대로다.
- **검토**(새 메뉴): 문서 비교(Alt+Shift+V), 문서 이력 관리(Ctrl+Shift+H).
  - 앱(embed)의 studio는 문서 비교를 등록하지 않으므로 검토 메뉴에는 문서 이력 관리만 보인다.
- **표 탭**:
  - upstream의 표 메뉴다.
  - 커서가 표 안에 있거나, 표나 칸을 선택했을 때만 보인다.
  - 글자는 초록 굵게.
- **그림 탭**:
  - 회전·대칭 4개, 개체 속성, 삭제가 들어간다.
  - 그림 개체를 선택했을 때만 보인다.
  - 글자는 주황 굵게.
- **탭 표시**: studio의 상태 변경 이벤트를 받아 `getContext`로 다시 판단한다. 열려 있던 탭이 사라지면 메뉴를 닫는다.
- **탭 색**: 두 색의 라이트·다크 값을 `studio-ext/studio-ext.css`에 둔다. 이 CSS는 studio 문서에만 들어가므로 앱 `tokens.css` 규칙의 예외다.

### 메뉴 키보드 탐색 (`menu-keys.ts`)
- 역할: 메뉴줄은 `menubar`, 항목은 `menuitem`이다. 메뉴 제목은 roving tabindex로 다룬다.
- 키:
  - ←→: 제목 사이를 옮긴다. 메뉴가 열려 있으면 옆 메뉴를 연다.
  - ↓·Enter·Space: 메뉴를 연다.
  - ↑↓·Home·End: 항목을 옮긴다. 회색 항목도 포커스는 받지만 실행하지 않는다.
  - →: 하위 메뉴를 연다.
  - ←·Esc: 한 단계만 닫는다. 맨 위에서 Esc를 누르면 편집기로 포커스를 돌려준다.
- 메뉴를 열고 실행할 때는 MenuBar가 듣는 이벤트(제목 `mousedown`, 항목 `click`)를 그대로 보낸다. 그래서 MenuBar의 열린 상태와 활성 갱신이 어긋나지 않는다.

### 회색 항목의 이유 (`menu-state.ts`)
- 메뉴가 열릴 때(`.menu-item`에 `open`이 붙을 때) 회색 항목에 `aria-disabled="true"`와 이유 `title`을 단다.
- 이유는 아래에서 먼저 맞는 것 하나를 쓴다.
  1. 이 버전에서 지원하지 않음: 메뉴에 있지만 등록되지 않은 명령(`listCommands`에 없음)
  2. 양식 모드
  3. 명령 자신의 이유: 우리 `ext:va-*` 명령만 준다. 예: "내용 손실이 있어 다른 이름으로 저장만 할 수 있습니다"
  4. 문서를 먼저 여세요
  5. 지금 위치에서는 쓸 수 없습니다

### 도구상자 접기 (`toolbox.ts`)
- 순서: 둘 다 보임 → 기본(아이콘) 도구상자 숨김 → 둘 다 숨김 → 처음으로.
- upstream의 `view:toolbox-basic`·`view:toolbox-format` 명령을 부른다. 상태는 루트 속성 `data-toolbox-basic`·`data-toolbox-format`에서 읽는다. 저장은 upstream 설정(`view.toolbarBasic`·`view.toolbarFormat`)이 그대로 맡는다.
- 들어오는 곳: Ctrl+F1, 보기 메뉴, 메뉴줄 오른쪽 끝 버튼. 버튼의 화살표 방향과 접근 이름이 다음 단계를 알려 준다.
- 창 너비에 따라 바뀌지 않는다.

### vendor 패치 세 개
- **`table-create-dialog.ts`**:
  - 8×10 격자 칸을 `button`으로 만들고 이름을 "R줄 C칸 표 만들기"로 단다.
  - 방향키로 옮기고 가장자리에서 멈춘다. "C × R" 표시는 `aria-live`로 읽힌다.
  - 클릭·Enter·Space로 표를 만들고 첫 칸에 커서를 둔다.
- **`insert.ts`**: `insert:caption-toggle`에서 캡션을 만드는 부분을 `recordObjectMutation`(snapshot 계열)으로 감싼다. 표 캡션과 같은 방식이고, 그러면 되돌리기가 된다.
- **`command-palette.ts`**(08, 나중에 추가): 비활성 명령 행을 흐리게 하고 `aria-disabled`를 달며, Enter·클릭은 아무것도 실행하지 않고 팔레트를 열어 둔다.

## 6. 인쇄·PDF
- 파일 메뉴 "인쇄…", Ctrl+P, Alt+P는 `automation.execute('file:print-to-pdf', { allowDialog: true })`를 부른다.
- OS 대화상자에서 프린터나 PDF 저장을 고른다. 앱은 PDF 파일을 직접 만들지 않는다.
- Linux에서는 인쇄를 숨긴다(`studio-ext/host.ts`의 `printSupported`). 파일 메뉴에 "인쇄…"가 없고 Ctrl+P·Alt+P도 가로채지 않는다. WebKitGTK에서 studio 프레임의 `window.print()`가 대화상자를 열지 않았기 때문이다(desktop run 47818250970). 릴리스 노트에 적는다.

## 7. 보안
- **CSP 변경**(`src-tauri/tauri.conf.json`의 `csp`·`devCsp`):
  - `connect-src`에 `'self'`를 더한다. studio가 같은 출처의 wasm·글꼴을 fetch한다.
  - `font-src`에 `blob:`을 더한다. studio가 글꼴을 blob URL로 등록한다.
  - `frame-src 'self'`를 명시한다.
  - 외부 출처는 하나도 더하지 않는다.
- **신뢰 모델**:
  - vendor 코드는 고정·검토한 앱 코드로 본다. 같은 출처라서 `parent.__TAURI__`에 닿을 수 있다.
  - sandbox는 팝업·최상위 이동·다운로드만 막는다. 권한 경계로 쓰지 않는다.
  - 신뢰하지 않는 입력은 문서다. 문서는 wasm이 파싱하고 canvas에 그린다. `'self'`를 더해도 외부로 나가는 통로는 생기지 않는다.
- **링크**: studio의 링크 열기는 `src/office/links.ts`로 보낸다. http(s)·mailto만 연다.
- **새 Rust 명령**: `hwp_backup`, `hwp_backup_dir`. 앱 데이터의 백업 폴더 밖에는 쓰지 않고 그 밖을 열지 않는다.
- **번들 검사**: AI·CDN·CanvasKit 문자열과 서비스 워커가 studio 출력에 없는지 `check:bundle`이 본다.

## 8. 크기와 성능
- wasm은 늘지 않는다. studio JS·CSS는 약 1MB, 글꼴 전체는 31.1MB다. 글꼴은 woff2라 설치 파일 압축으로 줄지 않는다.

  | 패키지 | v0.19.3 | v0.20.0 예상 |
  |---|---|---|
  | NSIS | 20.1MB | 약 52MB |
  | deb | 21.9MB | 약 54MB |
  | AppImage | 100MB | 약 132MB |

- 읽기로 여는 경로는 바뀌지 않는다. 편집 청크·studio·글꼴은 "편집"을 누를 때만 로드한다.
- 편집 진입 목표는 스파이크 값(1.2~1.5초) 수준이다. 메모리는 편집 중 +24MB 수준이다.
- 편집 한도는 읽기와 같은 100MiB로 시작한다. 이미지가 많은 합성 대형 문서로 다시 재서, 진입 때 프로세스 트리 메모리가 1GiB 넘게 늘거나 진입이 10초를 넘는 크기가 있으면 한도를 그 아래로 낮춘다(8GiB PC 가정).

## 9. 테스트와 검증

### 단위 테스트 (Vitest + happy-dom)
- **embed 클라이언트**: 핸드셰이크, 출처 검사, 시간 초과
- **저장 상태 기계**
  - 3절 표의 모든 행
  - 다른 이름으로 저장 뒤 전환(기준 형식 갱신, 다음 덮어쓰기 전 백업)
  - 받아들인 손실: 같은 손실이면 저장하고, 새 손실이면 confirm을 띄운다
  - 확인이 실패한 다른 이름으로 저장: 경고, 창을 전환하지 않음, dirty·초안 유지
  - 다시 읽은 바이트가 다를 때 기준 바이트 교체
- **백업**: 한 번 편집하는 동안 여러 번 저장해도 백업은 하나, 이름, 편집 5번 보관, 30일 정리
- **편집 모드**: 진입·이탈 가드, 복구본 매칭(heartbeat, 바뀐 기준 바이트), 읽기 핸들러가 편집 중에 멈추는지
- **초안 삭제**: 저장 성공·버리기·닫기 확인에서는 지우고, 업데이트 재시작에서는 남긴다. 다른 창의 초안은 지우지 않는다. 초안이 있는 파일에서 편집을 누르면 세 갈래 확인 창이 뜬다
- **`keys.ts`**
  - 표의 모든 키가 맞는 명령을 부른다. `e.key`를 자모나 `Process`로 바꿔도 같다.
  - `isEnabled`가 거짓이면 실행하지 않고 키도 먹지 않는다.
  - Alt+V의 세 갈래를 가짜 타이머로 확인한다.
  - Ctrl+N,C가 표·그림 상황에 따라 다른 명령을 부른다.
  - 대화상자·입력칸에 포커스가 있으면 한글 2024식 키를 건너뛰고, 파일 키는 처리한다.
- **`menus.ts`**
  - 고정한 `vendor/rhwp/rhwp-studio/index.html`의 메뉴줄을 그대로 읽어 다시 배치한다.
  - 메뉴 순서, 옮긴 항목, 탭이 보이는 조건을 확인한다.
  - 옮길 항목을 찾지 못하면 실패한다. 그래서 studio를 올릴 때 바뀐 것을 바로 알 수 있다.
- **`menu-keys.ts`**: 방향키·Home·End·Esc 이동, 회색 항목은 실행하지 않음, 제목 `mousedown`과 항목 `click`
- **`menu-state.ts`**: 다섯 이유의 우선순위
- **`toolbox.ts`**: 3단계 순환과 버튼 접근 이름
- **번들**: check-bundle 새 규칙, 라이선스 바이트 비교

### 실제 앱
- Windows(`npm run tauri dev`)에서 확인할 것:
  - Ctrl+S 덮어쓰기와 백업
  - 외부 변경 충돌
  - 손실이 있을 때 다른 이름으로 저장 강제와 창 전환
  - 닫기·업데이트 가드, 복구 배너
  - 인쇄 대화상자의 PDF 저장
  - 테마 동기화, 메뉴줄 하나, 한글 2024식 단축키
  - vendor 패치 세 개(격자 키보드 조작, 그림 캡션 되돌리기, 명령 팔레트 비활성 표시)
- 사용자 수동 확인: 한글 IME 입력, 조합 중 Ctrl+S.
- 저장 시험은 저장소 픽스처의 사본으로만 한다.

### desktop workflow
- `scripts/desktop/windows.mjs`·`linux.mjs`에 편집 시나리오를 더한다(픽스처 `tests/fixtures/hwp/sample.hwpx`):
  - 편집 진입 → 입력 → Ctrl+S
  - 디스크 바이트가 바뀌고 백업이 하나 생긴다.
  - 다시 열면 입력한 글자가 보인다.
- Linux는 여기서 처음 확인한다:
  - `event.origin`이 `tauri://localhost`인지
  - 핸드셰이크
  - IndexedDB가 유지되는지
  - GTK 인쇄 대화상자(deb, AppImage). 열리지 않아 Linux는 인쇄를 숨겼고, 시험은 파일 메뉴에 인쇄가 없고 Ctrl+P가 아무것도 열지 않는지 본다(6절).

### 명령
- `npm test`, `npx tsc --noEmit`, `npm run lint`, `npm run build`, `npm run check:bundle`
- `cargo +1.99.0 clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`
- `cargo +1.99.0 test --manifest-path src-tauri/Cargo.toml`

## 10. 위험과 대안

| 위험 | 대안 |
|---|---|
| Linux에서 출처가 `"null"`이거나 핸드셰이크가 실패한다 | 편집은 Windows만 내고, Linux는 이유를 적어 편집 버튼을 끈다 |
| Linux 인쇄가 실패한다 | Linux에서 인쇄를 숨기고 릴리스 노트에 적는다. 실제로 대화상자가 열리지 않아 숨겼다(6절) |
| 한글 IME 문제 | 원인을 찾을 때까지 릴리스를 미룬다. 편집의 기본 기능이기 때문이다 |
| 편집 메모리가 너무 크다 | 기준(8GiB PC 가정, 진입 시 +1GiB 또는 10초 초과)을 넘는 크기부터 편집 한도를 낮추고 배너로 안내한다 |
| `src/ai`를 깔끔하게 뺄 수 없다 | 소스는 두고 define과 check-bundle 문자열 검사로 막는다 |
| upstream 변경 | 패치는 `PATCH.md`에 적고 스크립트로 다시 적용한다. 초안 스키마는 고정 버전에 묶는다 |
| 한글 2024식 기능 때문에 upstream 갱신이 어렵다 | 기능은 `studio-ext/`에 두고 vendor 패치는 `installVa` 한 줄과 몇 파일로 줄인다. `menus.ts` 테스트가 고정한 `index.html`을 읽으므로 메뉴가 바뀌면 바로 실패한다. 06·07·08은 upstream에 제안한다 |
| WebView2·WebKitGTK가 `preventDefault`를 해도 브라우저 키를 먼저 처리한다(Ctrl+N 새 창, Ctrl+Shift+R 새로 고침, Ctrl+P, F10) | 구현 첫날 두 OS에서 확인한다. 막히는 키는 Tauri 설정(WebView2 브라우저 가속 키 끄기)으로 처리한다. 그래도 안 되면 그 키만 빼고 릴리스 노트에 적는다 |
| 쪽 수 비교만으로는 놓치는 손상 | 손실 보고, 다시 읽어 비교, 원본 백업을 함께 쓴다. 시각 동일성은 보장하지 않는다고 릴리스 노트에 적는다 |

## 빌더에게 남긴 것
아래는 무엇을 만들지를 바꾸지 않는 구현 세부다. 빌더가 정하고 계획에 적는다.
- **초안**: studio 자동 저장의 draftId를 얻는 방법, 초안 바이트를 읽고 지우는 위치(앱이 IndexedDB를 직접 읽을지, host 훅으로 받을지). 조건은 초안 스키마를 아는 코드가 한 파일이어야 한다는 것이다.
- **시간 값**: heartbeat 주기와 만료 시간, 핸드셰이크 시간 초과 값
- **백업 폴더 구조**: "문서마다 편집 5번"을 셀 기준(예: 원본 경로 해시별 하위 폴더). 조건은 이름이 같은 다른 경로의 문서가 섞이지 않아야 한다는 것이다.
- **Rust 명령**: 인자와 오류 형식
- **WebView2 키**: 브라우저 가속 키를 끄는 구체적인 방법
- **studio DOM**: 메뉴 DOM 선택자와 옮길 항목의 식별 방법
- **기존 코드 정리**: `openInWorker`를 저장 확인에 재사용하려면 노출 방법을 정한다.
- **문구**: 새 문구의 정확한 표현(`ux-copy` 기준, 기존 strings.ts 어조)

## 작업 순서
1. vendoring, 빌드, 번들 검사, CSP
2. embed 클라이언트, 편집 모드
3. 확인 후 저장과 백업
4. 자동 저장 복구
5. 한글 2024식 키, 메뉴, 메뉴 키보드 탐색과 회색 이유, 도구상자 접기, vendor 패치 세 개
6. 인쇄, desktop 시나리오
7. 문서(AGENTS.md, 상위 설계의 한글 절과 rhwp 점검 목록, 릴리스 노트)

릴리스는 v0.20.0(minor)이다. 지시를 받았을 때만 AGENTS.md 절차로 진행한다.

## 문서에 반영할 것
- `AGENTS.md`
  - 한글 뷰어 줄: 편집 모드, 메뉴줄 하나, 확인 후 저장, 백업, 복구 배너
  - CSP 설명
  - vendor 규칙(PATCH.md, 갱신 스크립트)
  - 검증 명령에 `build:studio`
  - "창과 테마"의 Ctrl+Shift+T 예외
  - `studio-ext/` 규칙: studio 파일을 import하지 않는다. 앱 청크에 들어가지 않는다
- 상위 설계(`2026-10-26-view-anything-design.md`)
  - 한글 절의 "편집은 1차 범위 밖"을 이 문서로 연결한다.
  - "rhwp를 올릴 때 점검"에 두 가지를 더한다: studio 갱신(스크립트, PATCH.md, `menus.ts` 테스트)과 초안 스키마.
- `docs/release/v0.20.0.md`와 README 릴리스 링크. 시각 동일성을 보장하지 않는다는 점과 백업 위치를 적는다.

## 기존 편집기 정리 (이 저장소 밖)
기존 사내 편집기의 마지막 업데이트(안내 화면)와 저장소 보관은 그 저장소에서 따로 승인받아 진행한다. 그 편집기의 내용은 이 저장소로 옮기지 않는다.
