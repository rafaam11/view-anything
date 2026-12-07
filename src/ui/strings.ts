// Wording that several viewers share, so the same event reads the same everywhere.

export const SAVED = "저장했습니다";
export const COPY_SAVED = "복사본을 저장했습니다. 이 창에서는 원본을 계속 편집합니다.";

/** With confirmDiscard's default label 버리기 (leaving edit mode, moving to another file). */
export const DISCARD = "저장하지 않은 변경 내용을 버릴까요?";
/** With the label 닫기 (a close request). */
export const DISCARD_CLOSE = "저장하지 않은 변경 내용을 버리고 닫을까요?";
/** With the label 다시 읽기 (reload, another encoding). */
export const DISCARD_RELOAD = "저장하지 않은 변경 내용을 버리고 파일을 다시 읽을까요?";

/** Save refused because the file changed on disk (text, CSV, JSON/YAML): a warning notice. */
export const CONFLICT_RELOAD = "파일이 외부에서 바뀌었거나 삭제되어 저장하지 않았습니다. 편집 내용은 그대로 있습니다. 다른 이름으로 저장하거나 다시 읽으세요.";
/** The same for Markdown, which reloads from read mode. */
export const CONFLICT_READ_MODE = "파일이 외부에서 바뀌었거나 읽을 수 없어 저장하지 않았습니다. 편집 내용은 그대로 있습니다. 다른 이름으로 저장하거나 읽기 모드에서 다시 여세요.";

/** The app's commands at the top of the HWP editor's file menu (studio-ext/host.ts). */
export const HWP_OPEN = "열기…";
export const HWP_SAVE = "저장";
export const HWP_SAVE_AS = "다른 이름으로 저장…";
export const HWP_OPEN_BACKUPS = "백업 폴더 열기";
export const HWP_FINISH = "편집 끝내기";
/** The editor iframe's accessible name. */
export const HWP_FRAME_TITLE = "한글 편집";
/** The HWP viewer's button into the editor, and its tooltip. */
export const HWP_EDIT = "편집";
export const HWP_EDIT_TITLE = "편집 모드";
/** The editor did not come up; the reason follows, and the read view comes back. */
export const HWP_EDIT_FAILED = "편집 화면을 열지 못했습니다.";
/** A warning banner over the editor for an HWP 3 document. */
export const HWP_HWP3_SAVE_AS = "이전 형식(HWP 3) 문서는 다른 이름으로 저장만 할 수 있습니다.";

/** An error as a sentence: its message, without the "Error: " prefix String(e) adds. */
export function errorMessage(e: unknown): string {
  const text = (e instanceof Error ? e.message : String(e)).replace(/^Error: /, "").trim();
  return text || "알 수 없는 오류";
}
