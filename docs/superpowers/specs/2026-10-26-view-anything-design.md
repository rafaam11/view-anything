# view-anything — 설계 및 1차 실행 계획

## Context
VS Code로 md를 보면 무겁고, 미리보기를 따로 켜야 하고, 렌더링 품질도 아쉽다. 읽다가 고치려면 화면을 오가야 해서 불편하다. STEP처럼 전용 뷰어가 없는 3D 파일은 아예 열 수 없다.
그래서 **탐색기에서 더블클릭하면 메모장처럼 바로 열리는 가벼운 범용 뷰어**를 만든다. 3D는 앱에서 바로 열 수 있고, 앱이 없는 동료도 볼 수 있도록 단일 HTML로 내보낼 수 있게 한다.
`D:\dev\view-anything`는 빈 폴더이고 아직 git도 없다. 개인 public GitHub 레포(계정 `rafaam11`)로 개발하며, 버전 관리는 multi-cli-work 방식을 따른다.

## 목표 / 비목표 / 안티목표
- **목표**
  - 더블클릭하고 1초 안팎에 렌더링된 화면이 뜬다.
  - md는 읽기 모드와 WYSIWYG 편집 모드를 분리한다.
  - 3D는 여러 형식을 열고, 드래그로 다른 파일을 같은 장면에 append할 수 있다.
  - 3D 장면을 단일 HTML로 내보낼 수 있다.
- **비목표 (지금은 하지 않음)**
  - AI용 요약 내보내기(사용자가 보류함)
  - 3D 편집이나 메시 가공
  - macOS 지원
  - 탭 UI
- **안티목표 (이렇게 되면 실패)**
  - VS Code처럼 무겁고 느리게 뜨는 것
  - 편집 후 저장했을 때 md 원문 서식이 마음대로 바뀌는 것(불필요한 diff)
  - 읽기 모드에서 실수로 내용이 수정되는 것

## 사용자가 결정한 사항
- **스택:** Tauri 2 (Rust + WebView2) + 웹 프런트엔드
- **창:** 파일마다 새 창(메모장식). 탭은 쓰지 않는다.
- **배포:** Windows(NSIS) + Linux(deb, AppImage). 설치할 때 파일 연결을 등록한다.
- **테마:** 기본은 시스템 설정. 커스텀 제목 표시줄의 최소화 버튼 바로 왼쪽에 테마 버튼 하나를 두고 **다크 → 라이트 → 시스템** 순서로 순환한다(`Ctrl+Shift+T`도 동일). 설정은 재시작 후에도 유지하고 열린 창에 동기화한다. 창 드래그·더블클릭 최대화와 최소화/복원/닫기를 제공하며, 닫기는 미저장 작업 확인을 거친다. md는 Typora/Notion처럼 문서 중심 레이아웃으로 한다.
- **md**
  - 지원: GFM(코드 하이라이트, 표), Mermaid, KaTeX, 목차 사이드바, 상대경로 이미지, 다른 md로 가는 링크는 같은 창에서 열기
  - 편집: WYSIWYG(Typora 스타일). 읽기 전용 모드와 편집 모드를 명확히 분리한다.
- **3D**
  - 지원 형식: STEP, IGES, STL, OBJ, PLY, glTF, GLB
  - 더블클릭하면 앱 뷰어로 열린다.
  - 다른 파일을 끌어다 놓으면 **현재 장면에 append**된다(Meshmixer 방식).
  - "HTML 내보내기" 버튼으로 오프라인에서도 열리는 단일 HTML 파일을 만든다. 용도는 앱이 없는 동료와 공유하거나 내 PC에서 빠르게 확인하는 것.
- **이후 단계:** 포인트클라우드(PCD, LAS), JSON/YAML/CSV, 이미지, PDF
- **진행 순서:** md → 3D(메시 + STEP/IGES) → 포인트클라우드 → 나머지 형식

## 리뷰 후 확정 사항
- **[사용자]** md 원문 보존: 저장할 때 **고친 블록만 diff가 생겨야 한다**.
  - 에디터 문서의 블록마다 원문 위치(mdast position)를 추적한다.
  - 저장할 때는 바뀐 블록만 다시 직렬화해서 원문의 해당 범위에 덮어쓴다.
  - 바뀌지 않은 블록과 frontmatter, HTML 블록은 원문 바이트를 그대로 유지한다.
  - 이 구조는 v0.1의 핵심 리스크이므로 가장 먼저 스파이크로 검증한다(Milkdown으로 할지, 직접 ProseMirror를 쓸지도 이 스파이크 결과로 정한다).
- **[사용자]** 편집 모드에서 Mermaid, 수식, 코드블록은 Typora처럼 동작한다. 커서가 들어가면 원문으로 바뀌고, 벗어나면 다시 렌더링된다.
- **[사용자]** 3D append는 **단위와 축을 변환하지 않고** 파일의 좌표 값을 그대로 쓴다. 이것이 기본 동작이다.
- **[사용자]** 업계에서 통용되는 좌표계 프리셋 중에서 고를 수 있게 한다.
  - 화면 기준 좌표계를 고를 수 있다. 화면에 보이는 up 축과 그리드·축 표시가 이에 따라 바뀐다.
  - 객체마다 원본 좌표계와 단위를 지정할 수 있다. 기본값은 "그대로"이며, 지정하면 화면 기준 좌표계로 변환한다.
  - **[내 판단]** 프리셋 목록:
    - Z-up 오른손(CATIA/NX/Creo/STEP 관례)
    - Y-up 오른손(glTF/Maya/SolidWorks)
    - ROS REP-103(X 앞, Y 왼쪽, Z 위, 단위 m)
    - Y-up 왼손(Unity)
    - Z-up 왼손(Unreal)
    - 단위: mm, cm, m, inch
  - **[내 판단]** HTML 내보내기는 화면에 보이는(변환된) 상태 그대로를 담는다.
- **[내 판단]** 파일 연결: Windows 정책상 설치 프로그램은 "연결 프로그램" 목록에 등록하는 데까지만 할 수 있다. 기본 앱 지정은 사용자가 한 번 직접 한다. 코드 서명은 하지 않으며, SmartScreen 경고는 감수한다.
- **[내 판단]** 프로세스 구조: single-instance로 띄우고 파일마다 새 창을 연다. 두 번째 파일부터 빨리 열리게 하기 위해서다. 1초 목표는 Windows에서 첫 실행 기준이다. Linux는 동작만 하면 된다.
- **[내 판단]** HTML 내보내기
  - 앱 3D 뷰어 코드를 공유 모듈로 만들어 HTML에서도 쓴다. 객체 목록, 표시/숨김, 표준 뷰가 들어간다.
  - meshopt로 압축한다.
  - 크기 상한은 두지 않고, 50MB를 넘으면 경고만 띄운다.

## 마일스톤
| 버전 | 내용 |
|---|---|
| v0.1.0 | 앱 골격, md 읽기·편집, 파일 연결, CI와 릴리스 파이프라인 |
| v0.2.0 | 3D 뷰어(STL/OBJ/PLY/glTF/GLB + STEP/IGES, occt-import-js wasm를 Worker에서), 드래그 append, 장면 트리, 좌표계 프리셋, 표시 모드·치수·단면, 단일 HTML 내보내기, 자동 업데이트 |
| v0.3.0 | PCD/PLY 포인트클라우드 검사·선택·Voxel/SOR/반경 필터·속성 보존 저장, 테마 전환. 승인 범위는 [v0.3 계획](../plans/2026-10-27-v0.3.0-pointcloud.md). LAS/LAZ·ICP는 후속 |
| v0.4.0 | 이미지 보기·정적 편집, JSON/YAML 트리·원문 편집, CSV 표·셀 편집, Arcball/Fly와 오른쪽 통합 패널. PDF는 후속 |

### v0.4 구현 결정

- 이미지 원본은 보존하고 회전·반전·자르기 결과를 별도 PNG로 저장한다. GIF/SVG는 정적 결과다. 폴더 탐색과 썸네일을 제공한다.
- 이미지 화면은 이미지만 보이다가 클릭하면 제어 막대가 아래에서 겹쳐 올라오고 다시 클릭하면 사라진다(약 0.18초, 이미지 위치·배율 불변). 드래그·열린 메뉴 닫기는 토글하지 않고, 편집 중에는 막대를 이미지 아래에 고정한다. 전체 화면에 들어가면 숨기고 시작한다. 처음 한 번만 안내 toast를 띄운다.
- 이미지 제어 막대의 모양은 꿀뷰 5.53의 하단 컨트롤바를 실제로 띄워 재고 맞췄다: 테마와 무관한 어두운 반투명(꿀뷰 약 80%, 이 앱은 흰 이미지 위 가독성을 확인한 72%), 아래 가운데 알약 모양, 위치 슬라이더, 큰 이전·다음 버튼. 꿀뷰의 회전 버튼은 편집 모드 전용 규칙 때문에, "고정"은 클릭 토글이 대신하므로 넣지 않는다.
- 이미지 폴더 순서는 탐색기 이름 순서에 맞춘다(숫자 묶음 수치 비교, `-`·`'` 무시, `_`는 마침표·괄호 뒤이고 숫자 앞). 합성 이름 981개의 모든 쌍을 `StrCmpLogicalW`와 비교해 99.65%가 같았고 드문 기호 조합은 다를 수 있다. 막대에 위치(`3 / 24`)를 표시하고 `Home`/`End`로 처음·끝으로 간다.
- 폴더 목록을 읽은 뒤 다음·이전 이미지를 한 장씩 미리 읽는다(파일당 20 MiB 이하). 이어받을 때 파일 길이·수정 시각이 달라졌으면 버리고 새로 읽으며, 실패는 조용히 버리고 실제로 열 때의 오류만 알린다. 첫 표시 속도에는 영향을 주지 않는다.
- JSON/YAML은 원문 편집, CSV는 수정 셀 범위만 교체한다. UTF-8과 BOM이 있는 UTF-16 및 기존 줄바꿈을 보존한다. 구문 오류와 저장 충돌은 편집 내용을 유지한다.
- 동일 앱 내 파일 저장은 원문 바이트 확인과 직렬화된 원자적 교체를 사용한다. 외부 프로세스가 검증과 교체 사이에 쓰는 경쟁은 완전히 배제하지 못한다.
- Arcball/Fly, 오른쪽 장면 패널과 카메라 상태는 앱과 독립 HTML이 공용 코어를 사용한다. 포인트클라우드 편집 도구는 앱에서만 제공한다.

> 2026-10-27 조정: STEP/IGES를 v0.2.0으로 당기고(원래 v0.3.0), 포인트클라우드를 v0.3.0, 나머지 형식을 v0.4.0으로 옮겼다. 자동 업데이트는 v0.2.0에 넣는다.

### Office 문서(docx·pptx·xlsx) 구현 결정

- 목적은 Office가 없는 PC에서 보는 것이다. 읽기 전용이며 편집·저장은 하지 않는다. 구형 바이너리(.doc/.ppt/.xls)와 ODF는 범위 밖이다.
- 레이아웃 재현을 우선한다. docx는 `docx-preview`, pptx는 `@aiden0z/pptx-renderer`(슬라이드 모드, `externalMedia: 'block'`, `pdfjs: false`, ZIP 권장 상한)를 쓴다. xlsx는 SheetJS npm 판의 알려진 취약점 때문에 jszip과 DOMParser로 만든 작은 리더(`src/office/xlsx/read.ts`)와 `ssf` 서식을 쓴다. 수식은 저장된 결과만 표시한다.
- 세 뷰어는 각자 lazy 청크이며 진입·md 청크에 들어가지 않는다(`check-bundle`). 100 MiB 상한, 압축 해제 전 중앙 디렉터리 검사(항목 2만, 해제 합계 1 GiB), CFB(암호·구형) 거부를 공통으로 적용한다.
- 문서 링크는 창을 이동시키지 않는다. http(s)·mailto만 외부로 열고 `#책갈피`는 문서 안에서 이동하며 나머지는 무시한다. docx altChunk(원시 HTML)는 렌더링하지 않는다.
- 화면은 Office 365의 배치·동작을 따르되 리본은 두지 않고 앱 메뉴바·토큰을 유지한다. 형식별 강조색만 더한다. Word 탐색 창·찾기, Excel 이름 상자·수식줄·셀/범위 선택·상태줄 통계·TSV 복사, PowerPoint 썸네일·노트·F5 슬라이드 쇼, 공통 상태줄 확대 슬라이더. 바이너리 역공학 없이 공개적으로 관찰 가능한 UX 관례만 참고하고 Microsoft 자산은 쓰지 않는다.
- 설치 프로그램은 Office 확장자를 OpenWithProgids에만 등록하고 기본 연결은 바꾸지 않는다.
- 2026-11-25 조정(파일 연결): 0.16까지 설치 프로그램이 텍스트 클래스의 기본 연결을 가져가면서 `.bat` `.cmd` 같은 실행 형식의 더블클릭 실행이 깨졌다. 이제 모든 형식을 연결 프로그램 목록에만 올린다. 셸이 실행하는 형식은 연결하지 않고 `SystemFileAssociations` 우클릭 동사로만 제공한다. 설치·업데이트·제거 시 구버전이 실행 형식에 남긴 기본값·OpenWithProgids·`*` 값을 수리한다. 이미 가져간 비실행 형식의 기본값은 사용자 습관을 위해 업데이트에서 유지하고, 제거 시 backup으로 복원한다.

### 한글 문서(hwp·hwpx) 구현 결정

- **범위**: 한글 프로그램이 없는 PC에서 읽기만 한다. 다음을 제공한다.
  - 연속 스크롤 쪽 보기
  - 확대 10~400%와 창 맞춤
  - 상태줄("N페이지 중 M페이지", "읽기 전용")
  - 텍스트 선택·복사
  - http(s)·mailto 링크

  암호·DRM 문서는 거절 문구만 보여 준다. 찾기·탐색 창은 1차 범위 밖이다. 편집은 보기 화면이 아니라 `편집` 버튼으로 들어가는 편집 모드가 맡으며 [2026-12-02-hwp-editing-design.md](2026-12-02-hwp-editing-design.md)에서 따로 정한다(v0.20.0). 아래 서술은 보기 화면 기준이다.
- **엔진**: 레이아웃을 재현해야 하므로 `@rhwp/core`(MIT, Rust→wasm)를 v0.9.1 소스에 고정해 쓴다. v0.25.0까지는 npm 정식판 0.9.1을 받았고, v0.26.0부터는 0.9.1 소스에 앱 패치를 얹어 직접 빌드한 `vendor/rhwp-core/rhwp-core-0.9.1-va.1.tgz`를 받는다(아래 갱신 점검 목록 1단계).
  - wasm 26.6MB와 glue 574KB는 hwp 파일을 열 때만 로드한다.
  - rhwp를 import하는 파일은 `src/office/hwp/engine.ts` 하나다. 이 파일은 Node 테스트에서 실제 wasm으로 돈다.
- **워커**: 메인 CSP의 `connect-src`에 `'self'`가 없어서 메인 스레드는 번들 안의 wasm을 fetch할 수 없다. 그래서 occt처럼 모듈 워커(`engine.worker.ts`)가 `?url`로 wasm을 받아 `init({ module_or_path })`를 호출한다.
  - 워커는 문구를 만들지 않고 실패 코드만 보낸다(`password`·`drm`·`corrupt`·`unsupported`·`render`·`engine`·`read`). 문구는 뷰어가 만든다.
  - 워커는 창마다 하나이고, 열기에 실패하거나 창을 떠날 때 terminate한다.
  - 엔진이 쪽 0개로 연 문서는 손상으로 본다.
  - 엔진이 멈추면 쪽 요청을 멈추고 배너로 다시 열기를 안내한다.
- **가드**: 확장자가 아니라 내용으로 판별한다(`guard.ts`).
  - `PK\x03\x04`로 시작하면 Office와 같은 중앙 디렉터리 검사(`checkZipDirectory`, 항목 수·해제 크기)를 거친다.
  - CFB 서명이면 HWP5, `HWP Document File`로 시작하면 HWP3로 보고 엔진에 넘긴다.
  - 그 밖은 손상으로 처리한다.
  - Office 가드의 CFB 거절(`checkOfficePackage`)은 그대로 둔다.
- **렌더 프로필**: 기본 `screen` 프로필에는 링크가 없다. 그래서 투명 `<a href><rect/></a>` 덮개를 내는 `print` 프로필을 쓴다. 차이는 다음 세 가지뿐이고 글자 좌표·요소 수는 같다.
  - 루트 크기의 pt 반올림(0.05%)
  - 선의 `shape-rendering="crispEdges"`(정화에서 버린다)
  - 루트의 `data-rhwp-hyperlinks`
- **글자 폭**: rhwp는 `measureTextWidth`를 부르지 않는다. 자체 글꼴 메트릭으로 배치하고 `textLength`로 폭을 맞춘다. 따라서 줄·쪽 나눔은 PC의 글꼴과 무관하고, 글꼴이 없을 때는 글자 모양만 달라진다. OffscreenCanvas 의존과 그 거절 문구는 계획에서 뺐다.
- **정화**(`sanitize.ts`): 허용 목록 방식이며, 목록에 없으면 버리는 쪽으로 실패한다. 허용 목록은 rhwp 0.9.1의 템플릿·픽스처 출력과 정적 SVG가 겹치는 부분이다.
  - 버리는 것: `<style>`·`class`·`data-*`·`use`·`feImage`, 주석·처리 명령
  - `shape-rendering`도 버린다(v0.19.1). print 프로필은 선에 `crispEdges`를 붙이는데, 그러면 WebKitGTK는 기기 픽셀보다 가는 선을 그리지 않는다. 표 테두리(0.48px)는 확대 100% 미만에서 이렇게 사라졌다. 이 속성을 빼면 screen 프로필처럼 안티앨리어싱으로 그린다.
  - 이미지: `data:image/(png|jpeg|gif|webp|bmp);base64`만 남긴다. `img-src`가 `https:`와 `asset:`을 허용하므로 추적 이미지와 로컬 파일 읽기는 이 단계가 유일하게 막는다.
  - `url()`: 같은 쪽의 `#id`만 허용하고, 이스케이프(`\`)가 든 값은 버린다.
  - 링크: URL 파싱 결과가 http/https/mailto일 때만 남기고, `#책갈피`를 포함한 나머지는 비활성으로 만든다.
  - id: 쪽마다 `hwp-p{n}-` 접두를 붙인다. rhwp는 `body-clip-1` 같은 이름을 모든 쪽에서 다시 쓴다.
  - `style=`: 계획의 CSSOM 대신 선언을 직접 나눠 검사한다. 브라우저마다 다른 CSSOM 직렬화에 기대지 않기 위해서다. rhwp가 쓰는 네 속성(`image-rendering`·`scale`·`transform-origin`·`opacity`)만 남기고, 값은 영숫자·`.`·`%`·공백·`-`만 허용해 함수나 `url(`이 들어갈 자리를 없앴다.
- **지연 렌더**(`schedule.ts`):
  - 쪽 크기는 열 때 모두 알기 때문에 IntersectionObserver 대신 산술 배치(여백·간격 24px)로 보이는 범위를 계산한다. 레이아웃 엔진 없이 단위 테스트할 수 있다.
  - 자리표시자는 `getPageInfo`의 px 크기로 고정하고 SVG는 `viewBox`로 채운다. 그래서 쪽을 빼도 스크롤 위치가 튀지 않는다.
  - 요청은 한 번에 하나, 가까운 쪽부터 보낸다. 더 이상 필요 없는 쪽의 응답은 버리고, 실패한 쪽은 다시 요청하지 않는다.
  - SVG는 6쪽까지 유지한다(쪽당 노드 약 1,850개). 넘으면 먼 쪽부터 빼되, 선택이 걸친 쪽은 빼지 않는다.
- **확대**: `.hwp-pages`에 CSS `zoom`을 준다.
  - 세로 기준점은 창 높이 1/3 지점이고 가로 기준점은 가운데다.
  - 창 맞춤은 `min(1, 창 폭 / (가장 넓은 쪽 + 48))`이다.
  - 창 크기가 바뀌면 맞춤 상태일 때만 다시 맞춘다.
- **선택·복사**: SVG는 글자 하나가 `<text>` 하나이고 공백 문자가 없어서, 그대로 복사하면 띄어쓰기와 줄바꿈이 사라진다.
  - 그래서 `getPageTextLayout`의 run으로 투명 텍스트 층(`text-layer.ts`)을 SVG 위에 깐다(PDF.js textLayer 방식). SVG는 선택할 수 없게 둔다.
  - run 폭은 캔버스 측정값과 비교해 `scaleX`로 맞춘다.
  - `copy` 핸들러는 run을 이을 때 같은 문단은 그대로, 같은 줄의 표 칸은 탭, 그 밖은 줄바꿈으로 잇는다.
- **연결**: 설치 프로그램은 `com.rafaam11.viewanything.hwp` 클래스를 OpenWithProgids에만 올린다. 기존 NSIS hook이 모든 `fileAssociations` 항목에 같은 규칙을 적용하므로 `.nsh`는 고치지 않았다. desktop 시험은 다음을 확인한다.
  - `.hwp`에 미리 넣어 둔 다른 기본 앱이 설치·업데이트·제거 뒤에도 남는지
  - 공백이 든 경로의 hwpx를 Open With로 열 수 있는지
  - Linux WebKitGTK에서 모듈 워커와 wasm으로 쪽이 그려지는지
- **라이선스**: `node_modules/@rhwp/core`의 `LICENSE`와 `notices/` 전체(85개, 4.7MB, 대부분 글꼴 라이선스 PDF)를 `public/licenses/rhwp/`에 그대로 싣는다.
  - wasm에 내장된 글꼴은 RHWP LMM Variable Outline 하나다. 카페24·해피니스 산스 PDF 세 개(4.1MB)는 wasm에 해당 글꼴이 없지만, 패키지 원본을 그대로 따르기 위해 함께 싣는다.
  - `autocrlf`가 바이트를 바꾸지 않도록 `.gitattributes`에 `public/licenses/** -text`를 둔다. `tests/hwp-notices.test.ts`가 바이트 단위로 비교한다.
  - desktop 패키지 fingerprint에 `public`을 넣었다.
- **T0 측정**(Node 22, rhwp 0.9.1, 150쪽 44.8KB HWPX): 지연 페이지 계산과 SVG 문자열 LRU는 넣지 않았다.

  | 항목 | 값 |
  |---|---|
  | 열기 | 265ms |
  | 쪽 렌더 중앙값 | 8.5ms(print 5.3ms) |
  | 쪽당 SVG | 약 1.1MB, 노드 약 1,850개 |
  | RSS | 226MB |

  번들 측정값은 다음과 같다.

  | 항목 | 값 |
  |---|---|
  | 뷰어 청크 | 9.9KB |
  | 워커 | 148KB |
  | wasm | 27.9MB(한 벌) |
  | entry | 46KiB |
  | md 청크 | 704KiB |
- **설치 크기**: NSIS 설치 파일이 약 9.6MB 늘었다(v0.18.0 릴리스 10.56MB → 20.17MB, 2026-11-30). 중단 기준(15MB) 안이다. 기준 파일은 CI(Rust 1.99.0) 산출물이고 비교 대상은 로컬 Rust 1.93.1 빌드다. deb·AppImage 증가분은 CI 산출물로 확인한다.
- **rhwp를 올릴 때 점검**:
  1. 엔진은 npm이 아니라 `vendor/rhwp-core/`의 tgz(v0.9.1에 앱 패치를 얹어 직접 빌드, v0.26.0부터)로 받는다. 새 원본으로 옮길 때는 `vendor/rhwp-core/UPSTREAM`을 바꾸고 `patches/`가 모두 적용되는지 `node scripts/build-rhwp-core.mjs --check`로 본다. 상류가 같은 수정을 넣었으면 그 패치를 빼고, 패치가 하나도 남지 않으면 npm 정식판(`npm install --save-exact @rhwp/core@X`)으로 돌아간다. 빌드는 `node scripts/build-rhwp-core.mjs`(Rust 1.93.1, wasm-pack 0.15.0)이고, `scripts/build-rhwp-core.mjs`의 `VERSION`과 `PATCH.md`의 SHA-256, `package.json`의 `file:` 경로를 함께 고친 뒤 `npm install`한다. `tests/hwp-notices.test.ts`의 버전을 고치고, `LICENSE`·`notices/`를 `public/licenses/rhwp/`에 다시 복사한다(추가·삭제 포함).
  2. `npm test -- hwp`를 실행한다.
     - 어휘 검사(`hwp-sanitize`)가 실패하면 새 요소·속성이 무엇을 할 수 있는지 검토한 뒤에만 허용 목록에 넣는다.
     - 오류 분류(`classifyError`의 문자열), `print` 프로필의 링크 덮개, `getPageTextLayout`의 run 필드, 쪽 크기 단위를 확인한다.
  3. 편집 API가 바뀌었으면 `node scripts/make-hwp-fixtures.mjs`로 픽스처를 다시 만든다.
  4. `npm run build && npm run check:bundle`로 wasm이 한 벌이고 정적 참조가 없는지 확인한다.
  5. 설치 크기를 다시 재고 desktop workflow를 돌린다.
  6. 편집 모드의 studio를 갱신한다. `vendor/rhwp/UPSTREAM`의 커밋을 새 rhwp-studio로 옮기고 `node scripts/vendor-rhwp-studio.mjs`를 돌린다. `vendor/rhwp/patches/`의 패치가 모두 적용되는지 보고, 안 되면 패치를 새 원본에 맞춰 다시 만들어 `PATCH.md`를 고친다. `scripts/check-bundle.mjs`의 `STUDIO_HOSTS`가 새 studio의 외부 호스트 참조와 맞는지 확인하고, 새 호스트는 무엇인지 검토한 뒤에만 목록에 넣는다. 그 뒤 `npm run build && npm run check:bundle`을 다시 돌린다.
  7. 초안 스키마를 확인한다. `src/office/hwp/edit/recovery.ts`의 `DraftRecord`(studio의 IndexedDB `rhwpStudioAutosave`/`drafts` 행)와 저장소 이름이 새 studio와 같은지 본다. 다르면 `va.hwp.drafts.v1:` 키의 버전을 올리거나 읽는 쪽을 고친다.

### v0.3 포인트클라우드 구현 결정

- PCD ASCII/binary/LZF binary_compressed를 읽고 binary로 저장한다. PLY ASCII/LE/BE의 점 scalar/list 속성을 읽고 LE로 저장한다. face PLY는 기존 메시 경로, 지원하지 않는 비점 요소가 있으면 읽기 전용이다.
- 원본 레코드·f64 좌표는 Rust에 보관하고, 화면에만 원점 이동한 f32를 사용한다. VIEWPOINT를 자동 적용하지 않는다. NaN/Inf는 원본에는 유지하되 표시·처리에서 제외하고, 첫 정리 적용 시 제거됨을 안내한다.
- 박스는 화면 좌표계의 축 정렬 영역, 다각형은 앞뒤 관통 선택이다. 단면과 경계를 포함하며 Esc 또는 카메라/창 크기 변경으로 다각형 입력을 취소한다.
- Voxel은 파일 원점 기준 셀 중심에 가장 가까운 **원본점**을 남기고 동률은 원본 ID순이다. SOR은 정확 kNN의 평균 거리와 모표준편차, 반경 필터는 자신을 제외한 이웃 수를 사용한다. Open3D/PCL을 내장하지 않는다.
- 원본 ID 집합으로 미리보기·20회 이력을 공유한다. 실패·취소·오래된 revision은 작업본에 반영하지 않는다. 원자적 저장 완료 직후의 늦은 취소는 저장 완료로 취급한다.
- 미리보기 중에는 적용/취소가 우선이다. 저장 대화상자와 HTML 내보내기 중에는 클라우드 편집을 잠근다. 네이티브 처리 후 화면 갱신 실패 시 오래된 그림을 숨기고, 같은 revision을 재표시하는 복구 버튼을 제공한다.
- 원본 파일을 덮어쓰지 않고 동일 형식으로만 저장한다. 변경 없는 organized PCD는 WIDTH/HEIGHT 유지, 점 집합 변경 시 HEIGHT=1. 신규 저장은 원자적 no-replace, 기존 대상 교체는 확인 후 원자적 rename이다. 파일시스템이 원자적 연산을 지원하지 않으면 안전하게 실패한다.
- 장면 원본 점 합계 1천만, 디코딩 2GiB/세션, 예상 작업 메모리 8GiB/앱. 숨김/편집 후에도 원본 예약을 유지한다. OS·드라이버 메모리의 강제 상한은 아니다. SOR/반경 좌표 절댓값은 overflow 방지를 위해 1e150 이하, f32로 표시 불가능한 범위는 거부한다.
- HTML에는 현재 표시 점의 좌표·색상·픽셀 크기만 담는다. 원본 속성/선택 ID/편집/네이티브 API는 내보내지 않는다. 앱의 다크·라이트·시스템 제목 표시줄은 HTML에는 넣지 않는다.

## 아키텍처 (빌더 판단에 맡긴 부분은 [제안]으로 표시)
- **진입점:** `view-anything.exe <path>`를 실행하면 확장자로 뷰어 모듈을 고른다.
  - 뷰어는 확장자 → 모듈 레지스트리로 연결해서, 이후 형식은 모듈만 추가하면 되게 한다.
  - 인자 없이 실행하면 "파일 열기 / 여기에 드롭" 화면을 보여준다.
- **프런트엔드:** [제안] Vite + TypeScript + Svelte 또는 vanilla. 초기 로드를 가볍게 하려고 React는 쓰지 않는다. 뷰어 모듈은 lazy import한다(md를 열 때 three.js를 로드하지 않음).
- **md**
  - [제안] 편집은 Milkdown(ProseMirror + remark 기반)을 쓴다. 원문 보존 요구 때문에 remark-stringify 옵션을 원문 스타일에 맞추고, 저장 전 diff 검증 테스트를 둔다.
  - 읽기 모드는 같은 문서를 readonly로 렌더링한다.
  - 하이라이트는 Shiki 또는 highlight.js, 여기에 mermaid와 katex를 더한다.
- **3D**
  - three.js와 three의 로더(STL/OBJ/PLY/GLTF)를 쓰고, STEP/IGES는 occt-import-js(wasm)로 읽는다.
  - 장면 패널에 파일별 객체 목록을 둔다(표시/숨김, 제거, 이름). append한 객체는 원래 좌표 값을 변환 없이 그대로 쓴다.
  - 카메라 조작: 회전/팬/줌, 전체 맞춤, 표준 뷰.
- **HTML 내보내기**
  - 장면 전체를 GLB로 직렬화하고(three GLTFExporter, meshopt/draco 압축은 [제안]), 템플릿 HTML 안에 three.js 번들과 함께 base64로 넣는다.
  - 결과물은 외부 요청이 없는 단일 파일이어야 한다.
- **Rust 측:**
  - 파일 읽기와 쓰기(md 저장)
  - 인자 처리
  - 파일 드롭 이벤트
  - 외부 링크를 기본 브라우저로 열기
  - 파일 연결 등록: tauri.conf의 `fileAssociations`

## 저장소와 버전 관리 (multi-cli-work 방식)
- **버전 체계:** SemVer `vX.Y.Z`, 0.1.0부터 시작한다. 기능 추가는 minor, 수정은 patch를 올린다.
- **버전 위치:** `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` 세 곳을 함께 올린다. [제안] multi-cli-work와 달리 버전이 세 곳에 있어 불일치를 막아야 하므로 `scripts/bump-version.mjs`를 둔다.
- **릴리스 커밋:**
  - 커밋 메시지는 `chore: prepare vX.Y.Z release`로 한다.
  - 이 커밋에서 위 세 파일을 수정하고, `docs/release/vX.Y.Z.md`를 새로 만들고, README의 최신 릴리스 노트 링크를 갱신한다.
- **릴리스 노트 형식:** `# vX.Y.Z — 한 줄 요약`, 요약 문단, `- **항목**: 설명` 목록 순으로 쓴다(한국어).
- **태그:** 경량 태그 `vX.Y.Z`를 릴리스 커밋에 붙인다.
- **CI**
  - `.github/workflows/ci.yml`: PR과 main 푸시에서 lint, test, build를 돌린다.
  - `.github/workflows/release.yml`: `v*` 태그에서 실행한다. 순서는 verify-version(세 파일 모두 비교) → windows-2022(NSIS)·ubuntu-22.04(deb, AppImage) 빌드 → softprops/action-gh-release로 **draft** 릴리스.
- **커밋 규칙:** Conventional Commits, scope 없이, 영어 소문자 명령문으로 쓴다. main에 바로 커밋한다.
- **프로젝트 문서:** AGENTS.md가 source of truth이고, CLAUDE.md는 `@AGENTS.md` 한 줄만 둔다.

## 1차 실행 범위 (이 계획 승인 후)
1. **저장소 만들기**
   - `git init`을 하고 Tauri 2 골격을 생성한다(`npm create tauri-app`).
   - AGENTS.md, CLAUDE.md, README, `.gitignore`를 만든다.
   - 설계 문서를 `docs/superpowers/specs/2026-10-26-view-anything-design.md`로 커밋한다.
2. **GitHub public 레포 만들기:** `gh repo create rafaam11/view-anything --public`로 만들고 push한다. ※ 외부에 공개되는 작업이라 실행 직전에 한 번 더 확인한다.
3. **v0.1.0 구현 계획:** superpowers:writing-plans로 v0.1.0(md 뷰어와 편집기, 파일 연결, CI와 릴리스)의 상세 구현 계획을 작성한 뒤 구현한다.

## 검증
- `npm run tauri dev`로 띄운 뒤, 샘플 md(표, 코드, mermaid, katex, 상대 이미지 포함)가 정상 렌더링되는지 확인한다.
- 편집 모드에서 아무것도 바꾸지 않고 저장했을 때 원문과 바이트 단위로 같은지 확인하고, 이를 자동 테스트로 둔다.
- NSIS 설치 후 탐색기에서 `.md`를 더블클릭해 창이 뜨는지, 콜드 스타트 시간이 얼마인지 측정한다.
- 태그를 푸시하면 release.yml이 draft 릴리스를 만드는지 확인한다(버전 불일치 시 실패하는지도 확인).
- v0.2 이후: STL과 STEP을 순서대로 드롭했을 때 append되는지 확인한다. 내보낸 HTML을 네트워크를 끈 브라우저에서 열어 확인한다.
