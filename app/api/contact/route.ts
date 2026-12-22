import nodemailer from "nodemailer";
import { buildMessage, contactGet, contactPost, type Inquiry } from "../../../lib/contact";

export const runtime = "nodejs";

async function sendWithResend(inquiry: Inquiry) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  const to = process.env.CONTACT_TO || "sales@epotek.com.tw";
  if (!apiKey || !from) return false;

  const message = buildMessage(inquiry);
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from,
      to: [to],
      reply_to: inquiry.email,
      ...message,
      ...(inquiry.attachments.length
        ? {
            attachments: inquiry.attachments.map((file) => ({
              filename: file.filename,
              content: file.content.toString("base64")
            }))
          }
        : {})
    }),
    signal: AbortSignal.timeout(20_000)
  });

  if (!response.ok) {
    throw new Error(`Resend rejected the message (${response.status})`);
  }
  return true;
}

async function sendWithSmtp(inquiry: Inquiry) {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.MAIL_FROM;
  const to = process.env.CONTACT_TO || "sales@epotek.com.tw";
  if (!host || !user || !pass || !from) return false;

  const port = Number(process.env.SMTP_PORT || 465);
  const secure = process.env.SMTP_SECURE
    ? process.env.SMTP_SECURE === "true"
    : port === 465;
  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
    connectionTimeout: 8_000,
    greetingTimeout: 8_000,
    socketTimeout: 12_000
  });

  await transporter.sendMail({
    from,
    to,
    replyTo: inquiry.email,
    ...buildMessage(inquiry),
    attachments: inquiry.attachments
  });
  return true;
}

function contactEnvironment() {
  return {
    TURNSTILE_SITE_KEY: process.env.TURNSTILE_SITE_KEY,
    TURNSTILE_SECRET: process.env.TURNSTILE_SECRET,
    TURNSTILE_ALLOWED_HOSTNAMES: process.env.TURNSTILE_ALLOWED_HOSTNAMES,
    TURNSTILE_TESTING: process.env.TURNSTILE_TESTING
  };
}

export async function GET() {
  return contactGet(contactEnvironment());
}

export async function POST(request: Request) {
  return contactPost(request, contactEnvironment(), async (inquiry) =>
    (await sendWithResend(inquiry)) || (await sendWithSmtp(inquiry))
  );
}
