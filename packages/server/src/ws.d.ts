// The few parts of `ws` (8.x) the live classes use. The package ships no types and @types/ws is not
// installed (offline), so they are declared here.
declare module 'ws' {
  import type { IncomingMessage } from 'node:http';
  import type { Duplex } from 'node:stream';
  import { EventEmitter } from 'node:events';
  export class WebSocket extends EventEmitter {
    static readonly OPEN: 1;
    readonly readyState: 0 | 1 | 2 | 3;
    readonly bufferedAmount: number;
    constructor(address: string, options?: { maxPayload?: number });
    send(data: string): void;
    close(code?: number, reason?: string): void;
    terminate(): void;
    on(event: 'message', fn: (data: Buffer, isBinary: boolean) => void): this;
    on(event: 'close', fn: (code: number) => void): this;
    on(event: 'open', fn: () => void): this;
    on(event: 'error', fn: (e: Error) => void): this;
  }
  export class WebSocketServer extends EventEmitter {
    constructor(options: { noServer: true; maxPayload?: number });
    handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer, cb: (ws: WebSocket) => void): void;
    close(): void;
  }
  export default WebSocket;
}
