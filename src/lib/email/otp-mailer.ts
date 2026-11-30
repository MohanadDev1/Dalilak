import nodemailer from "nodemailer";

import type { Locale } from "@/types";

export interface SendOtpEmailParams {
  to: string;
  code: string;
  purpose: "signup" | "recovery";
  locale: Locale;
  expiryMinutes: number;
}

export type SendOtpEmailResult =
  | { ok: true; transport: "smtp" | "resend" }
  | { ok: false; code: "MAILER_NOT_CONFIGURED" | "DELIVERY_FAILED"; message: string };

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  fromEmail: string;
  fromName: string;
}

function getSmtpConfig(): SmtpConfig | null {
  const host = (process.env.SMTP_HOST ?? "").trim();
  const user = (process.env.SMTP_USER ?? "").trim();
  const rawPass = (process.env.SMTP_PASS ?? "").trim();
  if (!host || !user || !rawPass) {
    return null;
  }

  // Google App Passwords are displayed with spaces ("abcd efgh ijkl mnop");
  // normalize whitespace automatically for Gmail SMTP hosts.
  const isGmailHost = /^smtp\.(gmail|googlemail)\.com$/i.test(host);
  const pass = isGmailHost ? rawPass.replace(/\s+/g, "") : rawPass;

  const rawPort = Number((process.env.SMTP_PORT ?? "465").trim());
  const port = Number.isInteger(rawPort) && rawPort > 0 ? rawPort : 465;
  const rawSecure = (process.env.SMTP_SECURE ?? "").trim().toLowerCase();
  const secure =
    rawSecure === "true"
      ? true
      : rawSecure === "false"
        ? false
        : port === 465;
  const fromEmail = (process.env.SMTP_FROM_EMAIL ?? user).trim() || user;
  const fromName = (process.env.SMTP_FROM_NAME ?? "دليلك | Dalilak").trim();

  return { host, port, secure, user, pass, fromEmail, fromName };
}

function getResendConfig(): { apiKey: string; from: string } | null {
  const apiKey = (process.env.RESEND_API_KEY ?? "").trim();
  if (!apiKey) {
    return null;
  }

  const rawFrom = (
    process.env.RESEND_FROM_EMAIL ??
    process.env.SMTP_FROM_EMAIL ??
    "onboarding@resend.dev"
  ).trim();
  if (!rawFrom) {
    return null;
  }

  const fromName = (process.env.SMTP_FROM_NAME ?? "دليلك | Dalilak").trim();
  const from = rawFrom.includes("<") ? rawFrom : `${fromName} <${rawFrom}>`;
  return {
    apiKey,
    from,
  };
}

/**
 * Returns `true` when either SMTP credentials (`SMTP_HOST`, `SMTP_USER`, `SMTP_PASS`)
 * or Resend API credentials (`RESEND_API_KEY` + sender email) are configured on the server.
 */
export function isOtpMailerConfigured(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return Boolean(getSmtpConfig() || getResendConfig());
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildOtpEmailContent({
  to,
  code,
  purpose,
  locale,
  expiryMinutes,
}: SendOtpEmailParams): { subject: string; html: string; text: string } {
  const isSignup = purpose === "signup";
  const isArabic = locale === "ar";
  const spacedCode = code.split("").join(" ");
  const safeEmail = escapeHtml(to);

  const subject = isSignup
    ? isArabic
      ? `رمز تفعيل حسابك في دليلك: ${code} | Dalilak`
      : `Your Dalilak verification code: ${code}`
    : isArabic
      ? `رمز استعادة كلمة المرور في دليلك: ${code} | Dalilak`
      : `Your Dalilak password reset code: ${code}`;

  const headingAr = isSignup
    ? "تأكيد بريدك الإلكتروني وتفعيل الحساب"
    : "رمز استعادة كلمة المرور";
  const introAr = isSignup
    ? `مرحباً بك في منصة دليلك. لإتمام تفعيل حسابك المرتبط بالبريد <strong>${safeEmail}</strong>، أدخل رمز التحقق التالي المكوّن من 4 أرقام مباشرة داخل المنصة:`
    : `تلقينا طلباً لإعادة تعيين كلمة المرور لحسابك في دليلك المرتبط بالبريد <strong>${safeEmail}</strong>. عد إلى منصة دليلك وأدخل رمز التحقق التالي المكوّن من 4 أرقام لتعيين كلمة مرور جديدة:`;

  const headingEn = isSignup
    ? "Verify your email address"
    : "Your password reset code";
  const introEn = isSignup
    ? `Welcome to Dalilak. Enter the 4-digit verification code below directly inside Dalilak to activate your account for <strong>${safeEmail}</strong>:`
    : `We received a request to reset the password for <strong>${safeEmail}</strong>. Enter the 4-digit verification code below directly inside Dalilak to set a new password:`;

  const html = `<!doctype html>
<html lang="${isArabic ? "ar" : "en"}" dir="${isArabic ? "rtl" : "ltr"}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(subject)}</title>
  </head>
  <body style="margin:0;padding:24px;background-color:#f4f7f8;font-family:'Segoe UI',Tahoma,Arial,sans-serif;color:#102a36;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;margin:0 auto;background-color:#ffffff;border:1px solid #d5e0e4;border-radius:14px;overflow:hidden;">
      <tr>
        <td style="padding:24px 28px;background-color:#17485a;color:#ffffff;text-align:${isArabic ? "right" : "left"};">
          <div style="font-size:22px;font-weight:700;letter-spacing:0.3px;">دليلك | Dalilak</div>
          <div style="font-size:13px;opacity:0.9;margin-top:4px;">${isArabic ? "سوق المهارات والخدمات المحلية" : "Local Skills & Services Marketplace"}</div>
        </td>
      </tr>
      <tr>
        <td style="padding:28px;text-align:${isArabic ? "right" : "left"};direction:${isArabic ? "rtl" : "ltr"};">
          <h2 style="margin:0 0 12px;font-size:18px;color:#102a36;">${isArabic ? headingAr : headingEn}</h2>
          <p style="margin:0 0 18px;font-size:14px;line-height:1.7;color:#52666f;">
            ${isArabic ? introAr : introEn}
          </p>

          <div style="margin:22px 0;padding:22px;background-color:#eaf0f2;border:1.5px dashed #34798a;border-radius:12px;text-align:center;direction:ltr;">
            <div style="font-size:12px;color:#52666f;margin-bottom:8px;">
              ${isArabic ? "رمز التحقق المكوّن من 4 أرقام | 4-Digit Verification Code" : "4-Digit Verification Code"}
            </div>
            <div style="font-family:'Courier New',Consolas,monospace;font-size:38px;font-weight:800;letter-spacing:10px;color:#102a36;">
              ${escapeHtml(spacedCode)}
            </div>
            <div style="font-size:12px;color:#52666f;margin-top:10px;">
              ${isArabic ? `صالح لمدة ${expiryMinutes} دقائق ويُستخدم لمرة واحدة فقط` : `Valid for ${expiryMinutes} minutes · Single-use code`}
            </div>
          </div>

          <hr style="border:none;border-top:1px solid #e2ecef;margin:20px 0;" />
          <p style="margin:0;font-size:12px;line-height:1.6;color:#627882;">
            ${isArabic ? "لا تشارك هذا الرمز مع أي شخص. إذا لم تطلب هذا الرمز، يمكنك تجاهل الرسالة بأمان وسيبقى حسابك في دليلك محمياً." : "Never share this code with anyone. If you did not request it, you can safely ignore this email."}
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  const text = isArabic
    ? `دليلك | Dalilak\n\nرمز التحقق الخاص بك هو: ${code}\nصالح لمدة ${expiryMinutes} دقائق ويُستخدم لمرة واحدة فقط.\nأدخل الرمز مباشرة داخل منصة دليلك ولا تشاركه مع أي شخص.`
    : `Dalilak\n\nYour 4-digit verification code is: ${code}\nValid for ${expiryMinutes} minutes (single-use).\nEnter this code directly inside Dalilak and never share it with anyone.`;

  return { subject, html, text };
}

/**
 * Delivers a branded Dalilak 4-digit OTP email (no magic links, no external redirects).
 * Never fakes delivery; fails honestly when transport is unconfigured or rejects delivery.
 */
export async function sendDalilakOtpEmail(
  params: SendOtpEmailParams,
): Promise<SendOtpEmailResult> {
  if (typeof window !== "undefined") {
    throw new Error("sendDalilakOtpEmail() can only run on the server.");
  }

  const content = buildOtpEmailContent(params);
  const smtp = getSmtpConfig();

  if (smtp) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: {
          user: smtp.user,
          pass: smtp.pass,
        },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
      });

      await transporter.sendMail({
        from: `"${smtp.fromName}" <${smtp.fromEmail}>`,
        to: params.to,
        subject: content.subject,
        text: content.text,
        html: content.html,
      });

      return { ok: true, transport: "smtp" };
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "SMTP delivery failed";
      console.error("[Dalilak OTP Mailer] SMTP delivery error:", msg);
      return { ok: false, code: "DELIVERY_FAILED", message: msg };
    }
  }

  const resend = getResendConfig();
  if (resend) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resend.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: resend.from,
          to: [params.to],
          subject: content.subject,
          html: content.html,
          text: content.text,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      if (!response.ok) {
        let safeErrorCode = "unknown_error";
        try {
          const errJson = (await response.json()) as {
            name?: unknown;
            code?: unknown;
          } | null;
          const candidate =
            typeof errJson?.name === "string"
              ? errJson.name
              : typeof errJson?.code === "string"
                ? errJson.code
                : null;
          if (candidate) {
            safeErrorCode = candidate
              .replace(/[^a-zA-Z0-9_.-]/g, "")
              .slice(0, 64) || "unknown_error";
          }
        } catch {
          // Intentionally ignore non-JSON bodies; never log raw response text.
        }
        console.error(
          "[Dalilak OTP Mailer] Resend delivery error:",
          `HTTP ${response.status}`,
          safeErrorCode,
        );
        return {
          ok: false,
          code: "DELIVERY_FAILED",
          message: `Resend HTTP ${response.status}`,
        };
      }

      return { ok: true, transport: "resend" };
    } catch (error) {
      const safeErrorName =
        error instanceof Error
          ? error.name.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 64) || "Error"
          : "UnknownError";
      console.error("[Dalilak OTP Mailer] Resend network error:", safeErrorName);
      return {
        ok: false,
        code: "DELIVERY_FAILED",
        message: `Resend ${safeErrorName}`,
      };
    }
  }

  return {
    ok: false,
    code: "MAILER_NOT_CONFIGURED",
    message:
      "Server email transport is not configured (set SMTP_HOST/SMTP_USER/SMTP_PASS or RESEND_API_KEY).",
  };
}
