import { getSupabaseServerViewer } from "@/app/lib/supabase/server";
import { createServerLogDownloadHandler } from "@/app/lib/hosting/server-log-download";

export const dynamic = "force-dynamic";

export const GET = createServerLogDownloadHandler({ getViewer: getSupabaseServerViewer });
