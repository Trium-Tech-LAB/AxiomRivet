import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type Server } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { translate } from "../../src/i18n";
import { passSecondFactor } from "./second-factor";

// R125 (Done when): a fabricated drop of about 200 MB in some thirty files is staged through a
// proxy that refuses request bodies above 64 MB, as the reference deployment's Caddy does
// (deploy/caddy/proxy.Caddyfile, `request_body max_size 64MB`). Before R125 the screen sent the
// whole drop as one request, which such a proxy refuses.

const LIMIT = 64 * 1024 * 1024;
const PORT = 3064;

/** Forwards to the application and refuses any request whose body exceeds LIMIT. */
function bodyLimitProxy(stats: { largest: number; refused: number }) {
  const server = createServer((incoming, outgoing) => {
    const declared = Number(incoming.headers["content-length"] ?? 0);
    if (declared > LIMIT) {
      stats.refused++;
      outgoing.writeHead(413).end();
      incoming.resume();
      return;
    }
    let seen = 0;
    const forward = request(
      {
        host: "localhost",
        port: 3000,
        path: incoming.url,
        method: incoming.method,
        headers: { ...incoming.headers, host: `localhost:${PORT}` },
      },
      (answer) => {
        outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(outgoing);
      },
    );
    forward.on("error", () => outgoing.writeHead(502).end());
    incoming.on("data", (chunk: Buffer) => {
      seen += chunk.length;
      stats.largest = Math.max(stats.largest, seen);
      if (seen > LIMIT) {
        stats.refused++;
        forward.destroy();
        outgoing.writeHead(413).end();
        incoming.destroy();
        return;
      }
      forward.write(chunk);
    });
    incoming.on("end", () => forward.end());
  });
  // The development server's own websocket (hot reload) passes as it is.
  server.on("upgrade", (incoming, socket, head) => {
    const upstream = connect(3000, "localhost", () => {
      const lines = [`${incoming.method} ${incoming.url} HTTP/1.1`];
      for (let i = 0; i < incoming.rawHeaders.length; i += 2)
        lines.push(`${incoming.rawHeaders[i]}: ${incoming.rawHeaders[i + 1]}`);
      upstream.write(`${lines.join("\r\n")}\r\n\r\n`);
      upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  return server;
}

/** A fabricated drawing as a PDF carrying `padding` bytes of filler in an attachment. */
async function drawing(i: number, padding: number) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText(`PLN CVC ${i} - Indice A - Echelle 1/100 (projet fictif)`, {
    x: 50,
    y: 780,
    size: 11,
    font,
  });
  await doc.attach(randomBytes(padding), "remplissage.bin", {
    mimeType: "application/octet-stream",
  });
  doc.setCreationDate(new Date("2026-01-01"));
  doc.setModificationDate(new Date("2026-01-01"));
  return doc.save({ useObjectStreams: false });
}

async function signUp(page: Page, base: string) {
  const t = (key: Parameters<typeof translate>[1]) => translate("en", key);
  await page.context().clearCookies();
  await page.goto(`${base}/login`);
  const language = page.getByLabel(t("language.label"));
  await expect(language).toBeEnabled();
  await page.getByLabel(t("auth.email")).fill(`e2e-${randomUUID()}@example.test`);
  await page.getByLabel(t("auth.password")).fill(`pw-${randomUUID()}`);
  await page.getByRole("button", { name: t("auth.signUp") }).click();
  await passSecondFactor(page, "en");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(t("projects.title"));
}

let proxy: Server;
const stats = { largest: 0, refused: 0 };
let folder: string;

test.beforeAll(async () => {
  proxy = bodyLimitProxy(stats);
  await new Promise<void>((resolve) => proxy.listen(PORT, "127.0.0.1", resolve));
  folder = mkdtempSync(join(tmpdir(), "axr-upload-"));
});

test.afterAll(async () => {
  await new Promise((resolve) => proxy.close(resolve));
  rmSync(folder, { recursive: true, force: true });
});

test("a drop of about 200 MB passes a proxy that refuses bodies above 64 MB", async ({ page }) => {
  test.setTimeout(600_000);
  const base = `http://localhost:${PORT}`;
  // The proxy itself refuses what the old single request would have been.
  const refused = await fetch(`${base}/`, { method: "POST", body: new Uint8Array(LIMIT + 1) });
  expect(refused.status).toBe(413);
  stats.refused = 0;
  stats.largest = 0;

  // Thirty files: four of about 30 MB (several parts each) and twenty-six of about 3 MB.
  const paths: string[] = [];
  let total = 0;
  for (let i = 0; i < 30; i++) {
    const bytes = await drawing(i, i < 4 ? 30 * 1024 * 1024 : 3 * 1024 * 1024);
    const path = join(folder, `PLN-CVC-${String(i).padStart(2, "0")}-ind A.pdf`);
    writeFileSync(path, bytes);
    paths.push(path);
    total += bytes.length;
  }
  expect(total).toBeGreaterThan(190 * 1024 * 1024);
  expect(total).toBeLessThan(250 * 1024 * 1024);

  const t = (key: Parameters<typeof translate>[1], values?: Record<string, string | number>) =>
    translate("en", key, values);
  await signUp(page, base);
  await page.getByLabel(t("projects.name")).fill(`E2E ${randomUUID().slice(0, 8)}`);
  await page.getByRole("button", { name: t("projects.create") }).click();
  const panel = page.getByRole("region", { name: t("specification.title") });
  await panel.getByLabel(t("intake.files")).setInputFiles(paths);

  const table = panel.getByRole("table", { name: t("intake.table") });
  await expect(table.getByRole("row")).toHaveCount(31, { timeout: 540_000 });
  await expect(panel.getByTestId("intake-counts")).toHaveText(
    t("intake.counts", { files: 30, duplicates: 0, superseded: 0, unreadable: 0, unclassified: 0 }),
  );
  await expect(panel.getByTestId("intake-gaps")).toHaveCount(0);
  // Nothing went through as one large request; no request was refused.
  expect(stats.refused).toBe(0);
  expect(stats.largest).toBeLessThan(10 * 1024 * 1024);
});
