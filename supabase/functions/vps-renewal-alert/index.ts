import { denoSmtpTransport } from "../_shared/mail.ts";
import { resolveRegionAlertConfig } from "../_shared/region-alerts.ts";
import { sendSmtpMail } from "../_shared/smtp.ts";
import { DEFAULT_VPS_MANAGER_URL } from "../_shared/vps-manager-api.ts";
import { createVpsRenewalAlertHandler, vpsAlertMessage } from "../_shared/vps-renewal-alert.ts";
import { createVpsAlertLoader } from "../_shared/vps-renewal-sources.ts";
import { REGION_ALERTS } from "../my-servers/alerts.ts";

declare const Deno: {
    env: { get(name: string): string | undefined };
    serve(handler: (request: Request) => Response | Promise<Response>): void;
};

// Operator alerts share the region alert recipients and site mail account; SMTP_PASS is the only mail secret.
const alertConfig = resolveRegionAlertConfig(REGION_ALERTS, (name) => Deno.env.get(name));
if (alertConfig === null) throw new Error("SMTP_PASS is required");
const publishableKey = (JSON.parse(required("SUPABASE_PUBLISHABLE_KEYS")) as Record<string, unknown>).default;
if (typeof publishableKey !== "string") throw new Error("Default Supabase publishable key is unavailable");

// The dedicated alert administrator's sign-in (API2) is the only new secret; the manager URL defaults to production.
Deno.serve(createVpsRenewalAlertHandler({
    syncSecret: required("PATREON_SYNC_SECRET"),
    load: createVpsAlertLoader({
        fetch,
        supabaseUrl: required("SUPABASE_URL"),
        publishableKey,
        managerUrl: Deno.env.get("VPS_MANAGER_URL")?.trim() || DEFAULT_VPS_MANAGER_URL,
        credentials: { email: required("VPS_RENEWAL_ALERT_EMAIL"), password: required("VPS_RENEWAL_ALERT_PASSWORD") },
    }),
    alert: (check, now) => sendSmtpMail(denoSmtpTransport, alertConfig.smtp, vpsAlertMessage(check, now, alertConfig)),
}));

// Reads a required function secret or fails at boot.
function required(name: string) {
    const value = Deno.env.get(name)?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
}
