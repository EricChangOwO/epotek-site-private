import nodemailer from "nodemailer";
import { z } from "zod";

export const runtime = "nodejs";

const inquirySchema = z.object({
  name: z.string().trim().min(1, "請填寫姓名").max(80),
  company: z.string().trim().max(120).default(""),
  email: z.email("請填寫有效的 Email").max(254),
  message: z.string().trim().min(10, "需求說明至少需要 10 個字").max(4000),
  boardType: z
    .enum(["", "rigid", "flex", "rigid-flex", "metal-core", "layout", "assembly", "other"])
    .optional()
    .default(""),
  layers: z
    .enum(["", "1L", "2L", "4L", "6L", "8L", "10-20L", "20L+", "unsure"])
    .optional()
    .default(""),
  quantity: z.string().trim().max(120).optional().default(""),
  finish: z
    .enum(["", "enig", "immersion-silver", "osp", "hasl-lf", "other"])
    .optional()
    .default(""),
  source: z.string().trim().max(300).optional(),
  language: z.enum(["zh-Hant", "en"]).default("zh-Hant"),
  turnstileToken: z.string().min(1, "Verification required").max(2048),
  website: z.string().max(0, "Spam detected").optional().default("")
});

type Attachment = { filename: string; content: Buffer };
type Inquiry = z.infer<typeof inquirySchema> & { attachments: Attachment[] };

const MAX_JSON_BYTES = 20_000;
// Vercel rejects function request bodies above 4.5MB.
const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
const MAX_MULTIPART_BYTES = MAX_ATTACHMENT_BYTES + 200_000;
const MAX_ATTACHMENTS = 3;
const ALLOWED_EXTENSIONS = new Set([
  "zip", "rar", "7z", "tgz", "pdf",
  "gbr", "ger", "gtl", "gbl", "gts", "gbs", "gto", "gbo", "gtp", "gbp",
  "gko", "gml", "gm1", "drl", "xln", "nc"
]);

class AttachmentError extends Error {
  constructor(readonly zh: string, readonly en: string) {
    super(en);
  }
}

function sanitizeFilename(name: string) {
  const base = name.split(/[\\/]/).pop() || "attachment";
  return base.replace(/[\u0000-\u001f"<>|:*?]/g, "_").slice(-120) || "attachment";
}

async function readAttachments(files: FormDataEntryValue[]) {
  const uploads = files.filter(
    (entry): entry is File => typeof entry !== "string" && entry.size > 0
  );
  if (uploads.length > MAX_ATTACHMENTS) {
    throw new AttachmentError(
      `最多可附加 ${MAX_ATTACHMENTS} 個檔案。`,
      `You can attach up to ${MAX_ATTACHMENTS} files.`
    );
  }

  const total = uploads.reduce((sum, file) => sum + file.size, 0);
  if (total > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentError(
      "附件合計不可超過 4MB,較大的檔案請直接寄至 sales@epotek.com.tw。",
      "Attachments must total 4MB or less. Please email larger files to sales@epotek.com.tw."
    );
  }

  return Promise.all(
    uploads.map(async (file) => {
      const filename = sanitizeFilename(file.name);
      const extension = filename.includes(".")
        ? filename.split(".").pop()!.toLowerCase()
        : "";
      if (!ALLOWED_EXTENSIONS.has(extension)) {
        throw new AttachmentError(
          `不支援的檔案格式:${filename}。請上傳 Gerber(建議壓縮為 .zip)或 PDF。`,
          `Unsupported file type: ${filename}. Please upload Gerber files (preferably zipped) or a PDF.`
        );
      }
      return { filename, content: Buffer.from(await file.arrayBuffer()) };
    })
  );
}

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX = 5;
const rateLimits = new Map<string, number[]>();

type TurnstileResult = {
  success: boolean;
  hostname?: string;
  action?: string;
  "error-codes"?: string[];
};

function getClientIp(request: Request) {
  return (
    request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

function isRateLimited(key: string) {
  const now = Date.now();
  const recent = (rateLimits.get(key) || []).filter(
    (timestamp) => now - timestamp < RATE_LIMIT_WINDOW_MS
  );

  if (recent.length >= RATE_LIMIT_MAX) {
    rateLimits.set(key, recent);
    return true;
  }

  recent.push(now);
  rateLimits.set(key, recent);
  return false;
}

async function verifyTurnstile(token: string, remoteIp: string) {
  const secret = process.env.TURNSTILE_SECRET;
  if (!secret) {
    console.error("TURNSTILE_SECRET is not configured");
    return { ok: false as const, status: 503 as const };
  }

  try {
    const body = new URLSearchParams({
      secret,
      response: token,
      remoteip: remoteIp === "unknown" ? "" : remoteIp
    });
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded"
        },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(8_000)
      }
    );

    if (!response.ok) {
      console.error(`Turnstile Siteverify failed (${response.status})`);
      return { ok: false as const, status: 503 as const };
    }

    const result = (await response.json()) as TurnstileResult;
    const allowedHostnames = (process.env.TURNSTILE_ALLOWED_HOSTNAMES || "")
      .split(",")
      .map((hostname) => hostname.trim().toLowerCase())
      .filter(Boolean);
    const testing = process.env.TURNSTILE_TESTING === "true";
    const validHostname =
      testing ||
      allowedHostnames.length === 0 ||
      (Boolean(result.hostname) &&
        allowedHostnames.includes(result.hostname!.toLowerCase()));
    const validAction =
      testing || result.action === "turnstile-spin-v2";

    if (!result.success || !validHostname || !validAction) {
      console.warn("Turnstile verification rejected", {
        errorCodes: result["error-codes"] || [],
        hostname: result.hostname || null,
        action: result.action || null
      });
      return { ok: false as const, status: 403 as const };
    }

    return { ok: true as const, status: 200 as const };
  } catch (error) {
    console.error("Turnstile verification unavailable", error);
    return { ok: false as const, status: 503 as const };
  }
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      "\u0022": "&quot;",
      "'": "&#039;"
    };
    return entities[character] || character;
  });
}

const BOARD_TYPE_LABELS: Record<string, string> = {
  rigid: "硬板 Rigid PCB",
  flex: "軟板 Flex PCB",
  "rigid-flex": "軟硬結合板 Rigid-Flex PCB",
  "metal-core": "金屬基板 Metal Core PCB",
  layout: "線路佈局設計 PCB Layout",
  assembly: "組裝代工 PCB Assembly",
  other: "其他 / 不確定 Other"
};

const LAYER_LABELS: Record<string, string> = {
  "10-20L": "10–20L",
  "20L+": "20L 以上",
  unsure: "不確定 Not sure"
};

const FINISH_LABELS: Record<string, string> = {
  enig: "ENIG 化金",
  "immersion-silver": "化銀 Immersion silver",
  osp: "OSP (Entek)",
  "hasl-lf": "無鉛噴錫 Lead-free HASL",
  other: "其他 / 不確定 Other"
};

function buildMessage(inquiry: Inquiry) {
  const boardType = BOARD_TYPE_LABELS[inquiry.boardType] || "";
  const layers = LAYER_LABELS[inquiry.layers] || inquiry.layers;
  const finish = FINISH_LABELS[inquiry.finish] || "";
  const summary = [boardType.split(" ")[0], layers].filter(Boolean).join(" / ");
  const subject = `[網站詢價] ${inquiry.company || inquiry.name}${summary ? ` · ${summary}` : ""}`;
  const rows = [
    ["姓名", inquiry.name],
    ["公司", inquiry.company || "—"],
    ["Email", inquiry.email],
    ["產品類型", boardType || "—"],
    ["層數", layers || "—"],
    ["數量", inquiry.quantity || "—"],
    ["表面處理", finish || "—"],
    ["附件", inquiry.attachments.map((file) => file.filename).join(", ") || "—"],
    ["語言", inquiry.language],
    ["來源頁面", inquiry.source || "—"]
  ];
  const htmlRows = rows
    .map(
      ([label, value]) =>
        `<tr><th style="padding:8px 12px;text-align:left;border:1px solid #d7e0d5;background:#ebf0e9">${escapeHtml(label)}</th><td style="padding:8px 12px;border:1px solid #d7e0d5">${escapeHtml(value)}</td></tr>`
    )
    .join("");

  return {
    subject,
    text: `${rows.map(([label, value]) => `${label}: ${value}`).join("\n")}\n\n需求說明:\n${inquiry.message}`,
    html: `<h2 style="color:#0f2e20">Epotek 網站詢價</h2><table style="border-collapse:collapse">${htmlRows}</table><h3 style="margin-top:24px;color:#0f2e20">需求說明</h3><p style="white-space:pre-wrap">${escapeHtml(inquiry.message)}</p>`
  };
}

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

export async function GET() {
  const siteKey = process.env.TURNSTILE_SITE_KEY;
  if (!siteKey) {
    return Response.json(
      { ok: false, error: "Turnstile is not configured" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  return Response.json(
    { ok: true, siteKey },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  const isMultipart = (request.headers.get("content-type") || "").includes(
    "multipart/form-data"
  );
  if (contentLength > (isMultipart ? MAX_MULTIPART_BYTES : MAX_JSON_BYTES)) {
    return Response.json(
      {
        ok: false,
        error: "附件過大,請直接來信 sales@epotek.com.tw。 / Attachments are too large. Please email sales@epotek.com.tw."
      },
      { status: 413 }
    );
  }

  let payload: unknown;
  let files: FormDataEntryValue[] = [];
  try {
    if (isMultipart) {
      const formData = await request.formData();
      files = formData.getAll("attachments");
      const fields: Record<string, string> = {};
      formData.forEach((value, key) => {
        if (key !== "attachments" && typeof value === "string") fields[key] = value;
      });
      payload = fields;
    } else {
      payload = await request.json();
    }
  } catch {
    return Response.json({ ok: false, error: "Invalid request body" }, { status: 400 });
  }

  const wantsEnglish =
    typeof payload === "object" &&
    payload !== null &&
    "language" in payload &&
    payload.language === "en";

  let attachments: Attachment[];
  try {
    attachments = await readAttachments(files);
  } catch (error) {
    if (!(error instanceof AttachmentError)) throw error;
    return Response.json(
      { ok: false, error: wantsEnglish ? error.en : error.zh },
      { status: 400 }
    );
  }

  const parsed = inquirySchema.safeParse(payload);
  if (!parsed.success) {
    return Response.json(
      {
        ok: false,
        error: wantsEnglish
          ? "Please check the required fields and try again."
          : parsed.error.issues[0]?.message || "詢價內容格式不正確。"
      },
      { status: 400 }
    );
  }

  const turnstile = await verifyTurnstile(
    parsed.data.turnstileToken,
    getClientIp(request)
  );
  if (!turnstile.ok) {
    return Response.json(
      {
        ok: false,
        error:
          parsed.data.language === "en"
            ? turnstile.status === 503
              ? "Verification service is temporarily unavailable. Please try again later."
              : "Verification failed. Please complete the challenge again."
            : turnstile.status === 503
              ? "驗證服務暫時無法使用，請稍後再試。"
              : "驗證失敗，請重新完成人機驗證。"
      },
      { status: turnstile.status }
    );
  }

  const rateLimitKey = `${getClientIp(request)}:${parsed.data.email.toLowerCase()}`;
  if (isRateLimited(rateLimitKey)) {
    return Response.json(
      {
        ok: false,
        error:
          parsed.data.language === "en"
            ? "Too many inquiries. Please try again later."
            : "詢價送出次數過多，請稍後再試。"
      },
      { status: 429, headers: { "Retry-After": "600" } }
    );
  }

  const inquiry: Inquiry = { ...parsed.data, attachments };

  try {
    const sent =
      (await sendWithResend(inquiry)) || (await sendWithSmtp(inquiry));
    if (!sent) {
      console.error("No email provider is configured");
      return Response.json(
        {
          ok: false,
          error:
            parsed.data.language === "en"
              ? "Email service is not configured. Please email sales@epotek.com.tw directly."
              : "寄信服務尚未設定，請直接來信 sales@epotek.com.tw。"
        },
        { status: 503 }
      );
    }

    return Response.json({ ok: true });
  } catch (error) {
    console.error("Contact email failed", error);
    return Response.json(
      {
        ok: false,
        error:
          parsed.data.language === "en"
            ? "Unable to send your inquiry. Please try again later or email us directly."
            : "目前無法送出詢價，請稍後再試或直接來信。"
      },
      { status: 502 }
    );
  }
}
