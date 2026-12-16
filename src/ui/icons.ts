const paths = {
  hand: '<path d="M6 13V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7c0 4-2 6-6 6H9c-2 0-3-1-4-3l-3-5c-1-2 1-3 2-2Z"/>',
  move3d: '<path d="M12 2v20M2 12h20M9 5l3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>',
  scale3d: '<rect x="3" y="13" width="8" height="8" rx="1"/><rect x="3" y="3" width="18" height="18" rx="1" stroke-dasharray="3 3"/><path d="m11 13 9-9M14 4h6v6"/>',
  viewCube: '<path d="m12 2 9 5v10l-9 5-9-5V7Zm0 20V12L3 7m9 5 9-5"/>',
  eye: '<path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M2 12Q12 -3 22 12Q12 27 2 12ZM3 3L21 21"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0"/>',
  previous: '<path d="m15 5-7 7 7 7"/>', next: '<path d="m9 5 7 7-7 7"/>',
  plus: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5M7 10h6m-3-3v6"/>',
  minus: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5M7 10h6"/>',
  fit: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/><rect x="7" y="7" width="10" height="10" rx="1"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  edit: '<path d="m4 16 12-12 4 4L8 20H4Z"/>',
  rotate: '<path d="M20 9a8 8 0 1 0 0 7M20 3v6h-6"/>',
  "rotate-left": '<path d="M4 9a8 8 0 1 1 0 7M4 3v6h6"/>',
  flip: '<path d="M12 2v20M3 6l5 6-5 6Zm18 0-5 6 5 6Z"/>',
  "flip-vertical": '<path d="M2 12h20M6 3l6 5 6-5Zm0 18 6-5 6 5Z"/>',
  crop: '<path d="M6 2v16h16M2 6h16v16"/>',
  undo: '<path d="M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v3"/>',
  redo: '<path d="m15 4 6 6-6 6m6-6H10a7 7 0 0 0-7 7v3"/>',
  save: '<path d="M4 3h13l4 4v14H3V3Zm3 0v6h9V3M7 21v-7h10v7"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
} as const;
export type ButtonVariant = "primary" | "secondary" | "danger" | "ghost";

/** A labelled command button with the shared look (base.css). `shortcut` only describes the key; the caller handles it. */
export function textButton(label: string, variant: ButtonVariant = "secondary", options: { shortcut?: string; title?: string } = {}): HTMLButtonElement {
  const b = document.createElement("button"); b.type = "button";
  b.className = variant === "secondary" ? "va-btn" : `va-btn va-btn-${variant}`;
  b.textContent = label;
  if (options.shortcut) b.setAttribute("aria-keyshortcuts", options.shortcut);
  const title = options.title ?? (options.shortcut ? `${label} (${options.shortcut})` : "");
  if (title) b.title = title;
  return b;
}

/** A file-menu command; the shortcut shows on the right through CSS, so the text stays the label. */
export function menuButton(label: string, shortcut?: string): HTMLButtonElement {
  const b = document.createElement("button"); b.type = "button"; b.className = "va3d-menu-item";
  b.textContent = label;
  if (shortcut) { b.dataset.shortcut = shortcut; b.setAttribute("aria-keyshortcuts", shortcut); }
  return b;
}

export function iconButton(label: string, icon: keyof typeof paths, shortcut?: string): HTMLButtonElement {
  const b = document.createElement("button"); b.type = "button"; b.className = "va-icon-button";
  b.title = shortcut ? `${label} (${shortcut})` : label; b.setAttribute("aria-label", label);
  if (shortcut) b.setAttribute("aria-keyshortcuts", shortcut);
  b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[icon]}</svg>`;
  return b;
}
