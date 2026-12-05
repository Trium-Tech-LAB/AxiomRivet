import { execFileSync } from "node:child_process";

// The local stack's mail catcher (Mailpit): its ports change at each start, so they are read
// from `supabase status`. Only addresses on example.test are ever sent to it.

let urls: { http: string; smtp: string } | undefined;

export function mailCatcher() {
  if (urls) return urls;
  const stack = process.env.SUPABASE_STACK;
  const out = execFileSync(
    "supabase",
    ["status", "--output-format", "json", ...(stack ? ["--stack", stack] : [])],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  const status = JSON.parse(out.slice(out.indexOf("{"))) as {
    services?: { service: string; endpoints: Record<string, { url: string }> }[];
  };
  const mail = status.services?.find((s) => s.service === "mail");
  if (!mail?.endpoints.http || !mail.endpoints.smtp)
    throw new Error("No mail catcher in `supabase status`: is the local stack running?");
  urls = {
    http: mail.endpoints.http.url,
    smtp: mail.endpoints.smtp.url.replace(/^tcp:/, "smtp:"),
  };
  return urls;
}

/** The environment that turns the application's e-mail on, towards the mail catcher. */
export const mailEnv = (publicUrl: string) => ({
  AXR_SMTP_URL: mailCatcher().smtp,
  AXR_MAIL_FROM: "AxiomRivet <noreply@example.test>",
  AXR_PUBLIC_URL: publicUrl,
});

type Message = { Subject: string; Text: string; To: { Address: string }[] };

/** Every message the catcher holds for one address, oldest first. */
export async function messagesTo(address: string): Promise<Message[]> {
  const { http } = mailCatcher();
  const found = (await (
    await fetch(`${http}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`)
  ).json()) as { messages: { ID: string }[] };
  const messages = await Promise.all(
    found.messages.map(async (m) => (await fetch(`${http}/api/v1/message/${m.ID}`)).json()),
  );
  return messages.reverse() as Message[];
}

/** Waits for the `count`-th message to an address (sending runs after the answer). */
export async function waitForMessage(address: string, count = 1, timeout = 15_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const messages = await messagesTo(address);
    if (messages.length >= count) return messages[count - 1] as Message;
    if (Date.now() > until) throw new Error(`no e-mail to ${address}`);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}
