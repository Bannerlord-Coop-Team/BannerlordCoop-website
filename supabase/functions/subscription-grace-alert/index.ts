import { denoSmtpTransport, resolveMailConfig, SITE_MAIL } from "../_shared/mail.ts";
import { sendSmtpMail } from "../_shared/smtp.ts";
import { createSubscriptionGraceAlertHandler, createSubscriptionGraceStore } from "../_shared/subscription-grace-alert.ts";
import { createScheduledRegionMail } from "../_shared/scheduled-region-mail.ts";

declare const Deno: {
    env: { get(name: string): string | undefined };
    serve(handler: (request: Request) => Response | Promise<Response>): void;
};
declare const EdgeRuntime: { waitUntil(task: Promise<void>): void };

const PUBLIC_SITE_URL = "https://bannerlordcoop.com";

// Owner removal warnings use the shared site mail account; SMTP_PASS is the only mail secret.
const mailConfig = resolveMailConfig(SITE_MAIL, (name) => Deno.env.get(name));
if (mailConfig === null) throw new Error("SMTP_PASS is required");

const supabaseUrl = required("SUPABASE_URL");
const serviceKey = required("SUPABASE_SERVICE_ROLE_KEY");
const sender = {
    from: mailConfig.from,
    ...(mailConfig.fromName === undefined ? {} : { fromName: mailConfig.fromName }),
    siteUrl: PUBLIC_SITE_URL,
    send: (message: Parameters<typeof sendSmtpMail>[2]) => sendSmtpMail(denoSmtpTransport, mailConfig.smtp, message),
};
Deno.serve(createSubscriptionGraceAlertHandler({
    ...sender,
    syncSecret: required("PATREON_SYNC_SECRET"),
    store: createSubscriptionGraceStore(fetch, supabaseUrl, serviceKey),
    regionNotifications: {
        run: createScheduledRegionMail({ ...sender, supabaseUrl, serviceKey, fetch }),
        waitUntil: task => EdgeRuntime.waitUntil(task),
    },
}));

// Reads a required function secret or fails at boot.
function required(name: string) {
    const value = Deno.env.get(name)?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
}
