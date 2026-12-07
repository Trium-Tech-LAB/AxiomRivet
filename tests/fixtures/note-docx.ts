// A fabricated calculation note generated in memory (R19a), one value per paragraph: nothing is
// written to disk, so no binary fixture is added to the manifest.
import { Document, Packer, Paragraph } from "docx";

export async function noteDocx(lines: string[]) {
  const doc = new Document({
    sections: [{ children: lines.map((text) => new Paragraph({ text })) }],
  });
  return new Uint8Array(await Packer.toBuffer(doc));
}
