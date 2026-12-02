import { createRegionMailHandler } from "../_shared/region-mail.ts";
import { denoSmtpTransport, resolveMailConfig, SITE_MAIL } from "../_shared/mail.ts";
import { sendSmtpMail } from "../_shared/smtp.ts";

declare const Deno: {
    env: { get(name: string): string | undefined };
    serve(handler: (request: Request) => Promise<Response>): void;
};

const mail = resolveMailConfig(SITE_MAIL, name => Deno.env.get(name));
Deno.serve(createRegionMailHandler({
    credential: Deno.env.get("HOSTING_REGION_MAIL_TOKEN"),
    sender: mail,
    send: message => mail === null ? Promise.reject(new Error("SMTP is unavailable")) : sendSmtpMail(denoSmtpTransport, mail.smtp, message),
}));
