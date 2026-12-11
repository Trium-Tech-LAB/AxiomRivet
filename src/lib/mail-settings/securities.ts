/** How the application connects to the SMTP server; mirrors the enum public.mail_security. */
export const MAIL_SECURITIES = ["tls", "starttls", "none"] as const;
export type MailSecurity = (typeof MAIL_SECURITIES)[number];
