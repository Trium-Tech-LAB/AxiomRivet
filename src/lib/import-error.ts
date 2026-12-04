import { unzipSync } from "fflate";

export type ImportErrorCode =
  | "pdfWithoutText"
  | "drawingNotRead"
  | "legacyWordFormat"
  | "unsupportedFormat"
  | "emptyDocument"
  | "unknownSheet"
  | "bcfVersion"
  | "invalidBcf"
  | "unsafeArchive"
  | "archiveTooLarge"
  | "archiveTooDeep"
  | "dropTooLarge";

/** Caps on what a zip (BCF, .xlsx, .docx) may declare it expands to; the archive is untrusted. */
export const ZIP_LIMITS = {
  maxEntries: 5000,
  maxEntryBytes: 20 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
};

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

/**
 * Refuses a zip whose central directory declares more entries or bytes than ZIP_LIMITS. Nothing is
 * inflated: the filter rejects every entry, only the declared sizes are read. Used before a zip is
 * handed to a library that would inflate it (exceljs, mammoth).
 */
export function requireZipWithinLimits(bytes: Uint8Array) {
  let entries = 0;
  let declared = 0;
  let tooLarge = false;
  try {
    unzipSync(bytes, {
      filter: (file) => {
        entries++;
        declared += file.originalSize;
        if (
          entries > ZIP_LIMITS.maxEntries ||
          file.originalSize > ZIP_LIMITS.maxEntryBytes ||
          declared > ZIP_LIMITS.maxTotalBytes
        )
          tooLarge = true;
        return false;
      },
    });
  } catch {
    throw new ImportError("unsupportedFormat");
  }
  if (tooLarge) throw new ImportError("archiveTooLarge");
}
