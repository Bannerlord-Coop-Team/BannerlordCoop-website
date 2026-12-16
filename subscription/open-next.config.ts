import { defineCloudflareConfig } from '@opennextjs/cloudflare';

// Every page and route is dynamic, so no incremental cache is configured.
export default defineCloudflareConfig({});
