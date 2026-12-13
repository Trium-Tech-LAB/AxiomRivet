import { unzipSync } from "fflate";
import { MAX_OFFICE_ENTRIES, officeExpandedLimit, officeMemory } from "./office-memory";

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
  | "officeFileTooLarge"
  | "archiveTooDeep"
  | "archivePathTooLong"
  | "dropTooLarge";

/**
 * Caps on what a BCF archive may declare it expands to; the archive is untrusted. An Office file
 * (.xlsx, .docx) has its own cap, which follows the application's memory (office-memory.ts).
 */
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
 * Refuses an Office file whose central directory declares more entries, or more expanded bytes in
 * all, than the application's memory allows (office-memory.ts), and returns the declared expanded
 * size. Nothing is inflated: the filter rejects every entry, only the declared sizes are read.
 * Used before a zip is handed to a library that would inflate it (exceljs, mammoth).
 */
export function requireZipWithinLimits(bytes: Uint8Array): number {
  const limit = officeExpandedLimit();
  let entries = 0;
  let declared = 0;
  try {
    unzipSync(bytes, {
      filter: (file) => {
        entries++;
        declared += file.originalSize;
        return false;
      },
    });
  } catch {
    throw new ImportError("unsupportedFormat");
  }
  if (entries > MAX_OFFICE_ENTRIES || declared > limit) throw new ImportError("officeFileTooLarge");
  return declared;
}

/**
 * Checks an Office file against the caps, then runs `use`, which reads it into memory (exceljs,
 * mammoth), while the file's share of the memory cap is held: a large file opened while others
 * are held waits for them (office-memory.ts). What `use` loads must not outlive it.
 */
export function withOfficeFile<T>(bytes: Uint8Array, use: () => Promise<T>): Promise<T> {
  return officeMemory.run(requireZipWithinLimits(bytes), use);
}
