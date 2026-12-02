import { XMLParser } from "fast-xml-parser";
import { unzipSync } from "fflate";
import { ImportError, requireZip, startsWith, ZIP_LIMITS } from "../import-error";
import { cleanText } from "../text";
import { type CommentDraft, type Reconciliation, reconcile, type SkippedEntry } from "./types";

/** The archive is untrusted input: these caps bound what it may expand to. */
export const BCF_LIMITS = ZIP_LIMITS;

/** An entry path is safe when it stays inside the archive. */
export function isSafeEntryPath(path: string): boolean {
  if (path.length === 0 || path.startsWith("/") || path.includes("\\") || path.includes("\0"))
    return false;
  if (/^[a-zA-Z]:/.test(path)) return false;
  return path.split("/").every((segment) => segment !== "..");
}

export function readArchive(bytes: Uint8Array): Map<string, Uint8Array> {
  requireZip(bytes);
  let entries = 0;
  let declared = 0;
  let unsafe = false;
  let tooLarge = false;
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (file) => {
        entries++;
        declared += file.originalSize;
        if (!isSafeEntryPath(file.name)) unsafe = true;
        if (
          entries > BCF_LIMITS.maxEntries ||
          file.originalSize > BCF_LIMITS.maxEntryBytes ||
          declared > BCF_LIMITS.maxTotalBytes
        )
          tooLarge = true;
        // Nothing is inflated once the archive is known to be refused.
        return !unsafe && !tooLarge;
      },
    });
  } catch {
    throw new ImportError("invalidBcf");
  }
  if (unsafe) throw new ImportError("unsafeArchive");
  if (tooLarge) throw new ImportError("archiveTooLarge");
  // Declared sizes can lie: check what was actually inflated.
  const actual = Object.values(files).reduce((sum, data) => sum + data.length, 0);
  if (actual > BCF_LIMITS.maxTotalBytes) throw new ImportError("archiveTooLarge");
  return new Map(Object.entries(files).filter(([name]) => !name.endsWith("/")));
}

const ARRAYS = new Set([
  "Markup.Header.File",
  "Markup.Comment",
  "Markup.Viewpoints",
  "VisualizationInfo.Components.Selection.Component",
]);

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  // No DOCTYPE is accepted (see parseXml), so only the five predefined entities remain.
  processEntities: true,
  htmlEntities: false,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  isArray: (_name, jpath) => ARRAYS.has(String(jpath)),
});

type Xml = Record<string, unknown>;

function parseXml(data: Uint8Array | undefined): Xml {
  if (!data) throw new ImportError("invalidBcf");
  const text = new TextDecoder("utf-8").decode(data);
  // External entities and entity expansion are never resolved: any DTD is refused.
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new ImportError("invalidBcf");
  try {
    return parser.parse(text) as Xml;
  } catch {
    throw new ImportError("invalidBcf");
  }
}

// Every value read from the archive is cleaned here: Postgres refuses NUL in any stored text.
const str = (value: unknown): string =>
  typeof value === "string" || typeof value === "number" ? cleanText(String(value)).trim() : "";
const obj = (value: unknown): Xml => (value && typeof value === "object" ? (value as Xml) : {});
const list = (value: unknown): Xml[] => (Array.isArray(value) ? value.map(obj) : []);

function imageType(bytes: Uint8Array | undefined): "image/png" | "image/jpeg" | null {
  if (!bytes) return null;
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  return null;
}

/**
 * One topic is one source entry. Its text is the title, the description, then the thread
 * comments in date order. The IFC model is never read: its file name and the selected element
 * identifiers are kept as plain references.
 */
export function parseBcf(bytes: Uint8Array): Reconciliation {
  const files = readArchive(bytes);
  // A missing version file is refused like a wrong version: the user is asked for a 2.1 export.
  const versionFile = files.get("bcf.version");
  if (!versionFile) throw new ImportError("bcfVersion");
  const version = obj(parseXml(versionFile).Version);
  if (str(version["@VersionId"]) !== "2.1") throw new ImportError("bcfVersion");

  const markupPaths = [...files.keys()].filter((name) => /^[^/]+\/markup\.bcf$/.test(name));
  // One source entry per topic folder, counted from the archive apart from the loop below.
  const sourceEntries = markupPaths.length;
  const topics = markupPaths
    .map((name) => {
      const folder = name.slice(0, name.indexOf("/"));
      const markup = obj(parseXml(files.get(name)).Markup);
      return { folder, markup, topic: obj(markup.Topic) };
    })
    .sort(
      (a, b) =>
        str(a.topic.CreationDate).localeCompare(str(b.topic.CreationDate)) ||
        a.folder.localeCompare(b.folder),
    );

  const comments: CommentDraft[] = [];
  const skipped: SkippedEntry[] = [];
  for (const { folder, markup, topic } of topics) {
    const guid = str(topic["@Guid"]) || folder;
    const anchor = { kind: "bcf" as const, topic: guid };
    const thread = list(markup.Comment)
      .map((c) => ({ date: str(c.Date), author: str(c.Author), text: str(c.Comment) }))
      .filter((c) => c.text)
      .sort((a, b) => a.date.localeCompare(b.date));
    const parts = [
      str(topic.Title),
      str(topic.Description),
      ...thread.map((c) => `${c.date} ${c.author}: ${c.text}`),
    ].filter(Boolean);
    if (!str(topic.Title) && !str(topic.Description) && thread.length === 0) {
      skipped.push({ anchor, reason: "topicWithoutText" });
      continue;
    }

    const viewpoint = list(markup.Viewpoints)[0];
    const visualization = viewpoint
      ? obj(parseXml(files.get(`${folder}/${str(viewpoint.Viewpoint)}`)).VisualizationInfo)
      : {};
    const selection = obj(obj(visualization.Components).Selection);
    const snapshotBytes = viewpoint ? files.get(`${folder}/${str(viewpoint.Snapshot)}`) : undefined;
    const contentType = imageType(snapshotBytes);
    const modelFiles = [
      ...new Set(
        list(obj(markup.Header).File)
          .map((f) => str(f.Filename))
          .filter(Boolean),
      ),
    ];

    comments.push({
      ordinal: comments.length,
      anchor,
      originalText: cleanText(parts.join("\n\n")),
      author: str(topic.CreationAuthor) || null,
      bcf: {
        status: str(topic["@TopicStatus"]) || null,
        type: str(topic["@TopicType"]) || null,
        modelFile: modelFiles.join(", ") || null,
        elementIds: list(selection.Component)
          .map((c) => str(c["@IfcGuid"]))
          .filter(Boolean),
        snapshot: snapshotBytes && contentType ? { bytes: snapshotBytes, contentType } : null,
      },
    });
  }
  return reconcile(sourceEntries, comments, skipped);
}
