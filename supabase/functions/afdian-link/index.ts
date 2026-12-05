import { createAfdianLinkHandler } from "../_shared/afdian-link.ts";

declare const Deno: {
    env: { get(name: string): string | undefined };
    serve(handler: (request: Request) => Promise<Response>): void;
};

/** Reads a required, non-blank function secret. */
function required(name: string) {
    const value = Deno.env.get(name)?.trim();
    if (!value) throw new Error(`${name} is required`);
    return value;
}

// Authentication is checked against Supabase Auth inside the handler.
Deno.serve(createAfdianLinkHandler({
    supabaseUrl: required("SUPABASE_URL"),
    serviceRoleKey: required("SUPABASE_SERVICE_ROLE_KEY"),
    clientId: required("AFDIAN_CLIENT_ID"),
    clientSecret: required("AFDIAN_CLIENT_SECRET"),
    redirectUri: required("AFDIAN_REDIRECT_URI"),
}));
