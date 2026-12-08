/** A refused or failed `control-plane-admin` request, shared by the browser client and Edge Functions that read the CP. */
export class ControlPlaneAdminError extends Error {
    constructor(
        readonly code: string,
        message: string,
        readonly retryable = false,
        readonly requestId?: string,
        readonly operationId?: string,
        readonly retryAfterMilliseconds?: number,
    ) {
        super(message);
        this.name = "ControlPlaneAdminError";
    }
}
