/** The browser's WebSocket, driven by the test. */
export class FakeSocket {
    static readonly OPEN = 1;
    static opened: FakeSocket[] = [];
    readyState = 1;
    sent: string[] = [];
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { reason: string }) => void) | null = null;
    constructor(readonly url: string) { FakeSocket.opened.push(this); }
    send(data: string) { this.sent.push(data); }
    close() { this.readyState = 3; }
    say(message: object) { this.onmessage?.({ data: JSON.stringify(message) }); }
    get requests() { return this.sent.map((data) => JSON.parse(data)).filter(({ type }) => type !== "received"); }
    drop(reason = "") { this.readyState = 3; this.onclose?.({ reason }); }
}
