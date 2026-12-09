import { unzipSync } from "fflate";
import { ImportError, startsWith } from "../import-error";
import { MAX_UPLOAD_BYTES } from "../specification/import.server";
import { cleanText } from "../text";

/**
 * Limits of one drop (files, a folder or .zip archives, all counted after unpacking). An archive
 * inside an archive is not unpacked: it is listed as an unsupported file.
 */
export const INTAKE_LIMITS = {
  maxFiles: 300,
  maxFileBytes: MAX_UPLOAD_BYTES,
  maxTotalBytes: 250 * 1024 * 1024,
  /** Folders inside an archive. */
  maxDepth: 8,
};

export type DroppedFile = { path: string; bytes: Uint8Array };

const ZIP = [0x50, 0x4b, 0x03, 0x04];
const S_IFMT = 0o170000;
const S_IFLNK = 0o120000;

/** Operating-system leftovers of a folder or an archive, never contract pieces. */
export const isJunk = (path: string) =>
  path.split("/").some((part) => part === "__MACOSX" || part.startsWith("."));

/**
 * The Unix mode of each central directory entry, in directory order (null when the archive was
 * not made on Unix). fflate does not expose it, and a symbolic link is told only by it.
 */
function unixModes(bytes: Uint8Array): (number | null)[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new ImportError("unsupportedFormat");
  let count = view.getUint16(end + 8, true);
  let offset = view.getUint32(end + 16, true);
  if (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
    const zip64 = view.getUint32(end - 12, true);
    if (view.getUint32(zip64, true) === 0x06064b50) {
      count = view.getUint32(zip64 + 32, true);
      offset = view.getUint32(zip64 + 48, true);
    }
  }
  const modes: (number | null)[] = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new ImportError("unsupportedFormat");
    const host = view.getUint16(offset + 4, true) >> 8;
    modes.push(host === 3 ? view.getUint32(offset + 38, true) >>> 16 : null);
    offset +=
      46 +
      view.getUint16(offset + 28, true) +
      view.getUint16(offset + 30, true) +
      view.getUint16(offset + 32, true);
  }
  return modes;
}

/**
 * The files of a .zip, under "<archive>/<path>". The whole archive is refused when an entry is
 * absolute, climbs out of it (..), is a symbolic link or repeats a name (unsafeArchive), or when
 * it declares more files, bytes or folders than INTAKE_LIMITS (archiveTooLarge, archiveTooDeep),
 * or more than what is left of the drop's budget (dropTooLarge). Only the declared sizes are read
 * before inflating, and inflating never writes past them; a stored entry is copied, not inflated,
 * so an entry whose content is not its declared size is refused (unsafeArchive).
 * Nothing in the archive is executed: entries are bytes handed to the readers.
 */
export function unpackZip(
  archivePath: string,
  bytes: Uint8Array,
  budget = { files: INTAKE_LIMITS.maxFiles, bytes: INTAKE_LIMITS.maxTotalBytes },
): DroppedFile[] {
  if (!startsWith(bytes, ZIP)) throw new ImportError("unsupportedFormat");
  let modes: (number | null)[];
  try {
    modes = unixModes(bytes);
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError("unsupportedFormat");
  }
  const names = new Set<string>();
  const declared = new Map<string, number>();
  let entry = -1;
  let files = 0;
  let total = 0;
  let inflated: Record<string, Uint8Array>;
  try {
    inflated = unzipSync(bytes, {
      filter: (file) => {
        entry++;
        const name = file.name.replace(/\\/g, "/");
        const parts = name.split("/");
        if (
          name.startsWith("/") ||
          /^[A-Za-z]:/.test(name) ||
          name.includes("\0") ||
          parts.includes("..") ||
          ((modes[entry] ?? 0) & S_IFMT) === S_IFLNK ||
          names.has(name)
        )
          throw new ImportError("unsafeArchive");
        names.add(name);
        if (name.endsWith("/") || isJunk(name)) return false;
        if (parts.length - 1 > INTAKE_LIMITS.maxDepth) throw new ImportError("archiveTooDeep");
        files++;
        total += file.originalSize;
        if (
          files > INTAKE_LIMITS.maxFiles ||
          file.originalSize > INTAKE_LIMITS.maxFileBytes ||
          total > INTAKE_LIMITS.maxTotalBytes
        )
          throw new ImportError("archiveTooLarge");
        if (files > budget.files || total > budget.bytes) throw new ImportError("dropTooLarge");
        declared.set(file.name, file.originalSize);
        return true;
      },
    });
  } catch (error) {
    if (error instanceof ImportError) throw error;
    throw new ImportError("unsupportedFormat");
  }
  for (const [name, content] of Object.entries(inflated))
    if (content.length !== declared.get(name)) throw new ImportError("unsafeArchive");
  return Object.entries(inflated).map(([name, content]) => ({
    path: `${archivePath}/${name.replace(/\\/g, "/")}`,
    bytes: content,
  }));
}

/**
 * The files of one drop, archives unpacked within the drop's budget, operating-system leftovers
 * left out. Throws the ImportError of an unsafe or oversized archive, or `dropTooLarge`. A file
 * over the size cap stays listed, with `fileTooLarge`: it is shown, never read.
 */
export function expandDrop(
  dropped: DroppedFile[],
): (DroppedFile & { error: "fileTooLarge" | null })[] {
  const files: (DroppedFile & { error: "fileTooLarge" | null })[] = [];
  let total = 0;
  for (const item of dropped) {
    const path =
      cleanText(item.path).replace(/\\/g, "/").replace(/^\/+/, "").slice(0, 1000) || "file";
    if (isJunk(path)) continue;
    // An archive is unpacked within what is left of the drop's budget, never past it.
    const entries = /\.zip$/i.test(path)
      ? unpackZip(path, item.bytes, {
          files: INTAKE_LIMITS.maxFiles - files.length,
          bytes: INTAKE_LIMITS.maxTotalBytes - total,
        })
      : [{ path, bytes: item.bytes }];
    for (const entry of entries) {
      total += entry.bytes.length;
      files.push({
        ...entry,
        error: entry.bytes.length > INTAKE_LIMITS.maxFileBytes ? "fileTooLarge" : null,
      });
    }
    if (files.length > INTAKE_LIMITS.maxFiles || total > INTAKE_LIMITS.maxTotalBytes)
      throw new ImportError("dropTooLarge");
  }
  return files;
}
