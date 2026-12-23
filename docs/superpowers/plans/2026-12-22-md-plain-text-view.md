# Markdown 원문 텍스트 보기 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 보던 md를 같은 창에서 메모장처럼 원문 텍스트로 보고, 다시 Markdown 화면으로 돌아온다.

**Architecture:** 기존 `?file=…&text=1` 주소와 텍스트 뷰어를 그대로 쓴다. 주소를 만들고 이동하는 코드를 `src/view-mode.ts` 하나로 모으고, 두 뷰어의 보기 메뉴에서 부른다.

**Tech Stack:** TypeScript, Vitest + happy-dom

**Spec:** `docs/superpowers/specs/2026-12-22-md-plain-text-view-design.md`

## Global Constraints

- 대상 버전은 v0.27.0이다. v0.26.0의 앱 커밋이 끝난 뒤에 시작한다.
- 메뉴 이름은 `원문 텍스트로 보기`와 `Markdown으로 보기`다.
- 처음에는 읽기 전용으로 열고, md 원문에는 색 강조를 넣지 않는다.
- 항상 원문으로 여는 설정과 스크롤 위치 맞추기는 넣지 않는다.
- 메뉴 항목은 `documentBar`의 `view`로만 더한다.
- 커밋과 push는 사용자가 지시한 뒤에 한다.

## Review Focus

- 저장하지 않은 수정이 있을 때 전환을 취소: 화면과 수정 내용이 그대로 남아야 한다(Task 2, 3).
- 버리기로 한 뒤 전환: `beforeunload`가 다시 막지 않아야 한다(Task 2, 3).
- 경로에 `&`, `#`, 한글, 공백이 있음: 같은 파일이 열려야 한다(Task 1).
- `README.MD`, `.markdown`: 텍스트 화면에 돌아가는 메뉴가 있어야 한다(Task 1).
- 저장이 진행 중일 때 전환: 저장이 끝나기 전에 창이 이동하면 안 된다(Task 3).

---

### Task 1: 화면 전환 주소

**Files:**
- Create: `src/view-mode.ts`
- Modify: `src/main.ts:82` (`textFallback`이 `openAs`를 쓴다)
- Test: `tests/view-mode.test.ts`

**Interfaces:**
- Produces: `isMarkdown(path: string): boolean`, `viewUrl(path: string, text: boolean): string`(쿼리 문자열), `openAs(path: string, text: boolean): void`(`location.assign`으로 이동해 `#제목`을 버린다)

- [ ] **Step 1: 실패하는 시험 작성**

```ts
import { expect, test } from "vitest";
import { isMarkdown, viewUrl } from "../src/view-mode";

test("the address keeps the exact path in both views", () => {
  const path = "D:\\문서 모음\\a&b #1.md";
  const text = new URLSearchParams(viewUrl(path, true)), md = new URLSearchParams(viewUrl(path, false));
  expect([text.get("file"), text.get("text")]).toEqual([path, "1"]);
  expect([md.get("file"), md.get("text")]).toEqual([path, null]);
});
test("only markdown files count as markdown, whatever the case", () => {
  expect(["D:\\a.md", "D:\\README.MD", "D:\\b.markdown"].every(isMarkdown)).toBe(true);
  expect(["D:\\a.txt", "D:\\md", "D:\\x.md\\note"].some(isMarkdown)).toBe(false);
});
```

- [ ] **Step 2:** `npx vitest run tests/view-mode.test.ts` → 모듈이 없어 FAIL
- [ ] **Step 3:** `src/view-mode.ts`를 만들고 `main.ts`의 `textFallback`을 `openAs(path, true)`로 바꾼다. 뷰어 모듈은 import하지 않는다(진입 청크에 들어간다).
- [ ] **Step 4:** `npx vitest run tests/view-mode.test.ts tests/main-drop.test.ts` → PASS

### Task 2: 텍스트 화면의 `Markdown으로 보기`

**Files:**
- Modify: `src/text/viewer.ts` (`documentBar`의 `view`)
- Test: `tests/text-viewer.test.ts` (`vi.mock("../src/view-mode")`로 `openAs`만 가짜로 바꾼다)

**Interfaces:**
- Consumes: Task 1의 `isMarkdown`, `openAs`

- [ ] **Step 1: 실패하는 시험 작성**
  - `"only markdown files offer the way back"`: `test.txt`에는 `Markdown으로 보기`가 없고 `note.md`에는 있다.
  - `"a markdown source opens read-only without colours"`: `note.md`의 `textarea`는 `readOnly`가 `true`이고 `.text-stack`에 `data-highlight`가 없다.
  - `"cancelling the switch keeps the edits"`: 편집 뒤 `confirmDiscard`가 `false`면 `openAs`를 부르지 않고 `source().value`가 그대로다.
  - `"an approved switch is not blocked again"`: `confirmDiscard`가 `true`면 `openAs`가 `("note.md", false)`로 한 번 불리고, 이어 보낸 cancelable `beforeunload`의 `defaultPrevented`가 `false`다.
- [ ] **Step 2:** `npx vitest run tests/text-viewer.test.ts` → 새 시험만 FAIL
- [ ] **Step 3:** 처리 중(`busy`)이면 무시하고, `discard()`가 참이면 `approved = true`로 둔 뒤 `openAs(path, false)`를 부른다. `exclusive`로 감싸면 `beforeunload`가 `busy`를 보므로 `approved`를 먼저 세운다.
- [ ] **Step 4:** 같은 명령 → PASS

### Task 3: Markdown 화면의 `원문 텍스트로 보기`

**Files:**
- Modify: `src/md/viewer.ts:157` (`documentBar`의 `view` 끝, 구분선 다음)
- Modify: `AGENTS.md` (Markdown 절에 한 줄)
- Test: `tests/viewer.test.ts`

**Interfaces:**
- Consumes: Task 1의 `openAs`, 기존 `confirmLeave()`와 `tasks.user()`

- [ ] **Step 1: 실패하는 시험 작성**
  - `"read mode switches to the source at once"`: 메뉴를 누르면 `confirmDiscard` 없이 `openAs(path, true)`가 불린다.
  - `"cancelling the switch keeps the editor"`: 수정한 편집 모드에서 `confirmDiscard`가 `false`면 `openAs`를 부르지 않고 편집 내용이 남는다.
  - `"the switch waits for a running save"`: `writeFileChecked`가 끝나기 전에는 `openAs`를 부르지 않는다.
- [ ] **Step 2:** `npx vitest run tests/viewer.test.ts` → 새 시험만 FAIL
- [ ] **Step 3:** `tasks.user` 안에서 `confirmLeave()`가 참일 때 `openAs(path, true)`를 부른다.
- [ ] **Step 4:** 같은 명령 → PASS

### Task 4: 전체 검사와 실제 앱 확인

- [ ] **Step 1:** `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, `npm run check:bundle` → 모두 exit 0
- [ ] **Step 2:** 개발 앱에서 md를 열어 전환하고 일부를 복사한다. 클립보드 형식에 HTML이 없고 텍스트만 있는지 확인한 뒤 Markdown 화면으로 돌아온다.
