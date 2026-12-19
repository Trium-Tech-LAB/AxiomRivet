// Tesseract and the pdf.js renderer read files that outside parties upload: both run in the
// sandbox of the checks, with no network and nothing of the host readable but what they need.
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { PDFDocument, PDFName } from "pdf-lib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  runSandboxed,
  SANDBOX,
  type Sandbox,
  type SandboxOptions,
  SandboxUnavailable,
} from "@/lib/checks/sandbox.server";
import {
  calloutFor,
  calloutLines,
  MAX_IMAGE_PIXELS,
  ocr,
  renderZone,
  usableWords,
  zoneOf,
} from "@/lib/ocr/zone";
import { DRAWING_FIXTURE } from "../fixtures/drawing";

const BYTES = new Uint8Array(
  readFileSync(join(import.meta.dirname, "../fixtures/files", DRAWING_FIXTURE.file)),
);

async function remarkZone() {
  const remark = DRAWING_FIXTURE.remarks[0];
  const zone = zoneOf(
    [...remark.rect],
    calloutFor(await calloutLines(BYTES), DRAWING_FIXTURE.page, [...remark.rect]),
  );
  if (!zone) throw new Error("the fixture's remark has no zone");
  return { remark, zone };
}

/** The sandbox of this machine, recording every command it confines and the options given. */
function recording(sandbox: Sandbox) {
  const calls: { command: string; args: string[]; options: SandboxOptions }[] = [];
  const recorder: Sandbox = {
    ...sandbox,
    wrap: (command, args, options) => {
      calls.push({ command, args, options });
      return sandbox.wrap(command, args, options);
    },
  };
  return { recorder, calls };
}

describe("without a sandbox, no uploaded drawing is rendered or read", () => {
  it("refuses to run the renderer or Tesseract unconfined", async () => {
    const { zone } = await remarkZone();
    await expect(
      renderZone(BYTES, DRAWING_FIXTURE.page, zone, 20_000, null),
    ).rejects.toBeInstanceOf(SandboxUnavailable);
    await expect(ocr(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), null)).rejects.toBeInstanceOf(
      SandboxUnavailable,
    );
  });
});

describe.runIf(SANDBOX?.kind === "bwrap")("rendering and OCR confined by bubblewrap", () => {
  const sandbox = SANDBOX as Sandbox;
  let server: Server;
  let url = "";
  let dir = "";
  let secret = "";
  beforeAll(async () => {
    server = createServer((_, response) => response.end("ok"));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // A fabricated file outside the private /tmp and every system path.
    dir = mkdtempSync(join(homedir(), ".axiomrivet-ocr-read-"));
    secret = join(dir, "server.conf");
    writeFileSync(secret, "fabricated setting\n");
  });
  afterAll(() => {
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  });

  /** What a command run with the same confinement as a recorded call can reach. */
  async function reach(options: SandboxOptions) {
    const limits = { ...options, input: "" };
    const curl = await runSandboxed("/usr/bin/curl", ["-s", "--max-time", "3", url], limits);
    const reads = await Promise.all(
      [secret, "/etc/passwd", "/etc/hostname", join(process.cwd(), "package.json")].map((path) =>
        runSandboxed("/bin/cat", [path], limits),
      ),
    );
    return {
      network: curl.code === 0 || curl.stdout !== "",
      read: reads.filter((run) => run.code === 0 || run.stdout !== "").length,
    };
  }

  it("says so when Tesseract is installed where the sandbox does not show it", async () => {
    // A copy of the system's Tesseract outside every system path, first on PATH.
    const bin = join(dir, "bin");
    mkdirSync(bin);
    copyFileSync("/usr/bin/tesseract", join(bin, "tesseract"));
    const path = process.env.PATH;
    process.env.PATH = `${bin}:${path ?? ""}`;
    try {
      // A sandbox of its own, so that no earlier check of the languages is reused.
      const { recorder } = recording(sandbox);
      await expect(ocr(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), recorder)).rejects.toThrow(
        "Tesseract is installed outside the system paths the sandbox shows",
      );
    } finally {
      process.env.PATH = path;
    }
  });

  it("renders when the server process has no HOME", async () => {
    // The canvas module asks for the home directory as it loads; inside the sandbox the password
    // file is not there to give one.
    const { zone } = await remarkZone();
    const home = process.env.HOME;
    delete process.env.HOME;
    try {
      const png = await renderZone(BYTES, DRAWING_FIXTURE.page, zone, 20_000, sandbox);
      expect(Buffer.from(png.subarray(1, 4)).toString("latin1")).toBe("PNG");
    } finally {
      if (home !== undefined) process.env.HOME = home;
    }
  }, 60_000);

  /**
   * A one-page PDF drawing one image over the page, with the stream, size and decoding
   * parameters given.
   */
  async function pageWithImage(
    data: Uint8Array,
    side: number,
    filter: string,
    { width = 600, height = 600, parameters = {} } = {},
  ) {
    const doc = await PDFDocument.create();
    const page = doc.addPage([width, height]);
    const image = doc.context.stream(data, {
      Type: "XObject",
      Subtype: "Image",
      Width: side,
      Height: side,
      ColorSpace: "DeviceRGB",
      BitsPerComponent: 8,
      Filter: filter,
      DecodeParms: doc.context.obj(parameters),
    });
    page.node.setXObject(PDFName.of("Im0"), doc.context.register(image));
    page.node.set(
      PDFName.of("Contents"),
      doc.context.register(doc.context.stream(`q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`)),
    );
    return doc.save();
  }
  const middle = { box: [100, 100, 500, 500], origin: "rectangle" as const };

  it("refuses a zone whose image pdf.js could not decode instead of returning it blank", async () => {
    // A JPEG image whose bytes are not a JPEG: pdf.js warns and draws the page without it, and
    // the zone would come back white, read as a zone without text.
    const bytes = await pageWithImage(new Uint8Array(4096).fill(7), 400, "DCTDecode");
    await expect(renderZone(bytes, 1, middle, 20_000, sandbox)).rejects.toThrow(
      "an image of the page was not drawn",
    );
  }, 60_000);

  it("draws a scanned A0 sheet just under the image size pdf.js decodes", async () => {
    // RGB rows behind a PNG predictor, as scanners write them: pdf.js holds the compressed
    // stream, the rows it unpredicts and the decoded pixels at once. With Node's own reservations
    // (Node 26 counts about 570 MiB before any work) they must fit the process's data limit.
    const side = Math.floor(Math.sqrt(MAX_IMAGE_PIXELS)) - 1;
    const bytes = await pageWithImage(
      deflateSync(Buffer.alloc(side * (1 + side * 3))),
      side,
      "FlateDecode",
      { width: 2384, height: 3370, parameters: { Predictor: 15, Colors: 3, Columns: side } },
    );
    const zone = { box: [1000, 1500, 1600, 2100], origin: "rectangle" as const };
    const png = await renderZone(bytes, 1, zone, 60_000, sandbox);
    expect(png.subarray(1, 4)).toEqual(new Uint8Array([0x50, 0x4e, 0x47]));
  }, 120_000);

  it("reads the label through a confined renderer and a confined Tesseract", async () => {
    const { remark, zone } = await remarkZone();
    const { recorder, calls } = recording(sandbox);
    const png = await renderZone(BYTES, DRAWING_FIXTURE.page, zone, 20_000, recorder);
    const words = usableWords(await ocr(png, recorder))
      .map((w) => w.text.toUpperCase())
      .join(" ");
    for (const word of remark.words) expect(words).toContain(word);

    const renderer = calls.find((call) => call.command === process.execPath);
    const reader = calls.find(
      (call) => call.command.endsWith("/tesseract") && call.args.includes("stdin"),
    );
    expect(renderer?.args.at(-1)).toMatch(/render-worker\.mjs$/);
    expect(renderer?.options.dataMb).toBeGreaterThan(0);
    expect(renderer?.options.writable).toEqual([]);
    expect(reader?.options.memoryMb).toBeGreaterThan(0);
    expect(reader?.options.writable).toEqual([]);
    // The image goes on stdin: no file of the server is named to Tesseract.
    expect(reader?.args).toEqual(["stdin", "stdout", "-l", "fra+eng", "--psm", "11", "tsv"]);
    for (const call of [renderer, reader]) {
      expect(call).toBeDefined();
      if (!call) continue;
      expect(call.options.env).not.toHaveProperty("SUPABASE_SERVICE_ROLE_KEY");
      expect(await reach(call.options)).toEqual({ network: false, read: 0 });
    }
  }, 60_000);
});
