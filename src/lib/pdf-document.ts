import { getDocumentProxy } from "unpdf";

export type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

/**
 * Opens a PDF for the length of `use`, then destroys it. pdf.js keeps every document it opened,
 * with a copy of its bytes and all it parsed, until its loading task is destroyed: garbage
 * collection never frees it. Measured on a fabricated 2 MB, 300-page PDF read twenty times,
 * about 16 MB stayed held per reading without this, nothing with it; on a server importing
 * hundreds of pieces the process grew by gigabytes and never came back down.
 *
 * Every PDF read in the server's own process goes through here (tests/unit/pdf-document.test.ts
 * checks it). `use` must not keep the document or a page past its return. Known limit: a file
 * pdf.js refuses to open (damaged, password) still leaves its bytes held, because unpdf hands
 * back no loading task when the opening fails.
 */
export async function withPdf<T>(
  bytes: Uint8Array,
  use: (pdf: PdfDocument) => Promise<T>,
): Promise<T> {
  // A copy: pdf.js may detach the buffer it is given, and the caller keeps reading `bytes`.
  const pdf = await getDocumentProxy(new Uint8Array(bytes));
  try {
    return await use(pdf);
  } finally {
    await pdf.loadingTask.destroy();
  }
}
