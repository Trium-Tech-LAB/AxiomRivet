export type ImportErrorCode =
  | "pdfWithoutText"
  | "legacyWordFormat"
  | "unsupportedFormat"
  | "emptyDocument"
  | "unknownSheet"
  | "bcfVersion"
  | "invalidBcf"
  | "unsafeArchive"
  | "archiveTooLarge";

/** A refusal whose code maps to a localized message (`import.errors.<code>`). */
export class ImportError extends Error {
  constructor(readonly code: ImportErrorCode) {
    super(code);
  }
}

const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP = [0x50, 0x4b, 0x03, 0x04];

export function startsWith(bytes: Uint8Array, signature: number[]) {
  return signature.every((byte, i) => bytes[i] === byte);
}

/** Office Open XML files are zips; legacy .doc/.xls are OLE2 and are refused with a reason. */
export function requireZip(bytes: Uint8Array) {
  if (startsWith(bytes, OLE2)) throw new ImportError("legacyWordFormat");
  if (!startsWith(bytes, ZIP)) throw new ImportError("unsupportedFormat");
}
