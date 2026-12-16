// The type a deposited file is stored with, from its name's extension: never the type the
// browser or the caller declared, so no stored object is served as anything but these.
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

export function depositContentType(name: string) {
  const extension = /\.([^./]{1,5})$/.exec(name)?.[1]?.toLowerCase() ?? "";
  return TYPES[extension] ?? "application/octet-stream";
}
