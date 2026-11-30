import { checkZipDirectory, isCompoundFile } from "../zip-guard";

export type HwpContainer = "hwpx" | "hwp" | "hwp3";

const HWP3 = new TextEncoder().encode("HWP Document File");

/**
 * Tells the container from the bytes, not the extension: HWPX is a ZIP (its directory is checked
 * before the engine inflates anything), HWP 5.0 an OLE compound file, HWP 3 a plain signature.
 * Anything else is refused here, so the engine only ever sees one of the three.
 */
export function checkHwpBytes(bytes: Uint8Array): HwpContainer {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    checkZipDirectory(bytes, "한글");
    return "hwpx";
  }
  if (isCompoundFile(bytes)) return "hwp";
  if (HWP3.every((b, i) => bytes[i] === b)) return "hwp3";
  throw new Error("한글 파일이 손상되었거나 올바른 형식이 아닙니다.");
}
