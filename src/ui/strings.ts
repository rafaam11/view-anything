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
/** The same in HWP edit mode, which has no 다시 읽기: 편집 끝내기 shows the file as it is on disk. */
export const CONFLICT_EDIT_MODE = "파일이 외부에서 바뀌었거나 삭제되어 저장하지 않았습니다. 편집 내용은 그대로 있습니다. 다른 이름으로 저장하거나, 편집을 끝낸 뒤 다시 여세요.";

/** Why a Markdown file opens read-only (the banner over the read view). */
export const MD_READ_ONLY_CP949 = "한국어 CP949 파일이라 읽기 전용입니다. 보기 메뉴의 '원문 텍스트로 보기'에서 고칠 수 있습니다.";
export const MD_READ_ONLY_MIXED = "줄바꿈 방식이 섞여 있어 읽기 전용입니다.";
export const MD_READ_ONLY_ENCODING = "글자 인코딩을 알 수 없어 일부 글자가 깨져 보일 수 있습니다. 읽기 전용입니다.";
/** The text viewer's status line for a Markdown file it recognised as CP949. */
export const CP949_KEPT = "한국어 CP949 · 저장해도 이 인코딩을 유지합니다";

/** The app's commands at the top of the HWP editor's file menu (studio-ext/host.ts). */
export const HWP_OPEN = "열기…";
export const HWP_SAVE = "저장";
export const HWP_SAVE_AS = "다른 이름으로 저장…";
export const HWP_PRINT = "인쇄…";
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
/** Why 저장 turns into 다른 이름으로 저장 (an alert before the dialog). */
export const HWP_LOSS_SAVE_AS = "내용 손실이 있어 다른 이름으로 저장만 할 수 있습니다";
export const HWP_RECOVERED_HWP_SAVE_AS = "복구한 편집 내용은 HWP로 보관되어 다른 이름으로 저장만 할 수 있습니다";
export const HWP_RECOVERED_CHANGED_SAVE_AS = "복구한 뒤 원본 파일이 바뀌어 다른 이름으로 저장만 할 수 있습니다";
/** A save that stopped before writing (alerts). */
export const HWP_EXPORT_FAILED = "문서를 내보내지 못했습니다.";
export const HWP_LOSS_UNREADABLE = "내용 손실 보고를 읽지 못해 저장하지 않았습니다.";
export const HWP_VERIFY_FAILED = "저장할 내용을 다시 열어 확인하지 못했습니다. 파일은 그대로입니다.";
export const HWP_PAGES_DIFFER = (a: number, b: number) => `다시 연 문서의 쪽 수가 다릅니다(편집 ${a}쪽, 확인 ${b}쪽). 파일은 그대로입니다.`;
export const HWP_BACKUP_FAILED = "원본을 백업하지 못해 덮어쓰지 않았습니다. 다른 이름으로 저장하세요.";
/** Written, but the file read back otherwise: the edits stay unsaved. */
export const HWP_REREAD_DIFFERS = "저장한 파일을 다시 읽은 내용이 다릅니다. 다른 이름으로도 저장해 두세요.";
/** 다른 이름으로 저장 of a document that did not open again: a confirmDanger, then the path. */
export const HWP_UNVERIFIED = "확인하지 못한 파일입니다";
/** Losses to accept before a save: a confirmDanger, then one line per kind of loss. */
export const HWP_LOSS_CONFIRM = "다음 내용이 빠진 채 저장됩니다.";
export const HWP_SAVE_ANYWAY = "그래도 저장";
export const HWP_SAVE_AS_TYPE = "HWP 또는 HWPX 파일로만 저장할 수 있습니다.";
/** The 다른 이름으로 저장 dialog's title, and the name of its file type. */
export const HWP_SAVE_AS_TITLE = "다른 이름으로 저장";
export const HWP_FILE_TYPE = "한글 문서";
/** A save that still needed the editor after it was closed. */
export const HWP_EDIT_CLOSED = "편집 화면이 닫혔습니다.";
/** Why the editor failed, by the studio error's reason or code; its English detail goes to the console only. */
export const HWP_STUDIO_TIMEOUT = "편집기가 제시간에 응답하지 않았습니다.";
export const HWP_STUDIO_LOAD = "편집기 화면을 불러오지 못했습니다.";
export const HWP_STUDIO_REJECTED = "편집기가 연결을 거부했습니다.";
export const HWP_STUDIO_NO_HOST = "편집기에 앱 연결 기능이 없습니다.";
export const HWP_STUDIO_FAILED = "편집기가 요청을 처리하지 못했습니다.";
/** Why the editor's save and finish commands wait. */
export const HWP_SAVING = "저장하는 중입니다";
/** A draft edit mode left unsaved: the read view's banner and the question before 편집. */
export const HWP_DRAFT_FOUND = (time: string, changed: boolean) =>
  `저장하지 않은 편집 내용이 있습니다(${time}).${changed ? " 그 뒤 파일이 바뀌었습니다." : ""}`;
export const HWP_RECOVER = "복구";
export const HWP_DISCARD_EDIT = "버리고 편집";
/** The banner's 버리기 asks this first (confirmDiscard, 버리기). */
export const HWP_DRAFT_DISCARD = "저장하지 않은 편집 내용을 버릴까요? 버리면 복구할 수 없습니다.";
/** The editor's caption command (studio-ext/keys.ts), Ctrl+N,C. */
export const HWP_CAPTION = "캡션 넣기";
/** Ctrl+F1 toolbox cycling (studio-ext/toolbox.ts): the name follows the next step. */
export const HWP_TOOLBOX_HIDE_BASIC = "기본 도구 상자 접기";
export const HWP_TOOLBOX_HIDE_FORMAT = "서식 도구 상자 접기";
export const HWP_TOOLBOX_SHOW = "도구 상자 펴기";
/** Studio menu tabs added by studio-ext/menus.ts (the 표 tab keeps the studio's own title). */
export const HWP_TAB_REVIEW = "검토";
export const HWP_TAB_PICTURE = "그림";
/** Why a studio menu item is gray (studio-ext/menu-state.ts). */
export const HWP_UNSUPPORTED = "이 버전에서는 지원하지 않습니다";
export const HWP_FORM_MODE = "양식 모드에서는 쓸 수 없습니다";
export const HWP_NO_DOCUMENT = "문서를 먼저 여세요";
export const HWP_NOT_HERE = "지금 위치에서는 쓸 수 없습니다";

/** An error as a sentence: its message, without the "Error: " prefix String(e) adds. */
export function errorMessage(e: unknown): string {
  const text = (e instanceof Error ? e.message : String(e)).replace(/^Error: /, "").trim();
  return text || "알 수 없는 오류";
}

/** The edit module itself could not be loaded (its English import error goes to the console). */
export const HWP_EDIT_LOAD_FAILED = "편집 기능을 불러오지 못했습니다.";
