import { Inflate, unzipSync } from "fflate";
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

const view = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const u16 = (bytes: Uint8Array, at: number) => view(bytes).getUint16(at, true);
const u32 = (bytes: Uint8Array, at: number) => view(bytes).getUint32(at, true);

const END_OF_DIRECTORY = 0x06054b50;
const DIRECTORY_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;
const STORED = 0;
const DEFLATED = 8;
/** Compressed bytes inflated per step: deflate expands at most 1032 times, so about 16 MB. */
const INFLATE_STEP = 16 * 1024;

type DirectoryEntry = { method: number; compressed: number; declared: number; data: number };

/**
 * The entries of a zip as the libraries that read Office files find them (JSZip, under exceljs
 * and mammoth): from the central directory, each with the sizes it declares there and the place
 * of its bytes. An archive this cannot follow (no directory, a zip64 one, an entry out of the
 * file) is refused.
 */
function directoryOf(bytes: Uint8Array): DirectoryEntry[] {
  let end = -1;
  // The end record is the last 22 bytes, or sits before a comment of up to 65,535 bytes.
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at--)
    if (u32(bytes, at) === END_OF_DIRECTORY) {
      end = at;
      break;
    }
  if (end < 0) throw new ImportError("unsupportedFormat");
  const count = u16(bytes, end + 10);
  const size = u32(bytes, end + 12);
  const offset = u32(bytes, end + 16);
  if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff)
    throw new ImportError("unsupportedFormat");
  // Bytes put before the archive shift every offset it holds, as JSZip allows for.
  const shift = end - size - offset;
  if (shift < 0) throw new ImportError("unsupportedFormat");
  const entries: DirectoryEntry[] = [];
  let at = end - size;
  for (let i = 0; i < count; i++) {
    if (at + 46 > end || u32(bytes, at) !== DIRECTORY_ENTRY)
      throw new ImportError("unsupportedFormat");
    const compressed = u32(bytes, at + 20);
    const declared = u32(bytes, at + 24);
    const local = u32(bytes, at + 42);
    if (compressed === 0xffffffff || declared === 0xffffffff || local === 0xffffffff)
      throw new ImportError("unsupportedFormat");
    const header = local + shift;
    if (header + 30 > bytes.length || u32(bytes, header) !== LOCAL_ENTRY)
      throw new ImportError("unsupportedFormat");
    const data = header + 30 + u16(bytes, header + 26) + u16(bytes, header + 28);
    if (data + compressed > bytes.length) throw new ImportError("unsupportedFormat");
    entries.push({ method: u16(bytes, at + 10), compressed, declared, data });
    at += 46 + u16(bytes, at + 28) + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return entries;
}

/**
 * Inflates one entry in small steps, keeping nothing, and refuses it as soon as it yields more
 * bytes than it declares, or when it ends with another count than declared.
 */
function requireDeclaredSize(bytes: Uint8Array, entry: DirectoryEntry) {
  if (entry.method === STORED) {
    if (entry.compressed !== entry.declared) throw new ImportError("unsafeArchive");
    return;
  }
  // Another method is refused by the library that reads the file; nothing is inflated for it.
  if (entry.method !== DEFLATED) return;
  let inflated = 0;
  const inflate = new Inflate((chunk) => {
    inflated += chunk.length;
    if (inflated > entry.declared) throw new ImportError("unsafeArchive");
  });
  const stop = entry.data + entry.compressed;
  try {
    for (let at = entry.data; at < stop; at += INFLATE_STEP)
      inflate.push(
        bytes.subarray(at, Math.min(at + INFLATE_STEP, stop)),
        at + INFLATE_STEP >= stop,
      );
    if (entry.compressed === 0) inflate.push(new Uint8Array(0), true);
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError("unsupportedFormat");
  }
  if (inflated !== entry.declared) throw new ImportError("unsafeArchive");
}

/**
 * Refuses an Office file whose central directory declares more entries, or more expanded bytes in
 * all, than the application's memory allows (office-memory.ts), and returns the declared expanded
 * size. Used before a zip is handed to a library that would inflate it (exceljs, mammoth).
 *
 * The declared sizes are the file's own word, and those libraries inflate an entry whole before
 * they compare its size with the declared one: an entry declared at a thousand bytes that
 * expands to gigabytes would stop the server. So every entry is inflated once here, in steps of
 * bounded size and without being kept, and the file is refused (`unsafeArchive`) when an entry
 * does not expand to exactly what it declares. The cost is one more decompression of a file
 * already capped.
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
  const directory = directoryOf(bytes);
  if (directory.length > MAX_OFFICE_ENTRIES) throw new ImportError("officeFileTooLarge");
  let listed = 0;
  for (const entry of directory) listed += entry.declared;
  if (listed > limit) throw new ImportError("officeFileTooLarge");
  for (const entry of directory) requireDeclaredSize(bytes, entry);
  return Math.max(declared, listed);
}

/**
 * Checks an Office file against the caps, then runs `use`, which reads it into memory (exceljs,
 * mammoth), while the file's share of the memory cap is held: a large file opened while others
 * are held waits for them (office-memory.ts). What `use` loads must not outlive it.
 */
export function withOfficeFile<T>(bytes: Uint8Array, use: () => Promise<T>): Promise<T> {
  return officeMemory.run(requireZipWithinLimits(bytes), use);
}
