import { createInterface, type Interface } from "node:readline";
import type { Readable, Writable } from "node:stream";

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
export type RpcNotification = { method: string; params?: unknown };

/** 行区切り JSON の要求と通知を多重化する。ストリームの所有権は呼び出し元に残す。 */
export class RpcTransport {
  private readonly lines: Interface;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private closed?: Error;
  private readonly onReadError = (error: Error) => this.close(error);
  private readonly onWriteError = (error: Error) => this.close(error);
  private readonly onEnd = () => this.close(new Error("通信が終了しました"));

  constructor(private readonly input: Readable, private readonly output: Writable, private readonly onNotification: (event: RpcNotification) => void = () => {}, private readonly onClose: (error: Error) => void = () => {}) {
    this.lines = createInterface({ input });
    this.lines.on("line", (line) => this.handleLine(line));
    input.on("error", this.onReadError);
    output.on("error", this.onWriteError);
    this.lines.on("close", this.onEnd);
  }

  request(method: string, params: unknown, timeoutMs = 30000): Promise<unknown> {
    if (this.closed) return Promise.reject(this.closed);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} がタイムアウトしました`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try { this.output.write(JSON.stringify({ id, method, params }) + "\n"); }
      catch (error) { this.close(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  notify(method: string, params: unknown): void {
    if (this.closed) throw this.closed;
    this.output.write(JSON.stringify({ method, params }) + "\n");
  }

  private handleLine(line: string): void {
    let value: unknown;
    try { value = JSON.parse(line); } catch { this.close(new Error("通信の応答形式が不正です")); return; }
    if (!value || typeof value !== "object" || Array.isArray(value)) { this.close(new Error("通信の応答形式が不正です")); return; }
    const message = value as Record<string, unknown>;
    if (typeof message.method === "string") {
      if (typeof message.id === "number" || typeof message.id === "string") {
        this.output.write(JSON.stringify({ id: message.id, error: { code: -32601, message: "Method not supported" } }) + "\n");
      } else this.onNotification({ method: message.method, params: message.params });
      return;
    }
    if (typeof message.id !== "number") return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error !== undefined) {
      const error = message.error as { message?: unknown } | null;
      pending.reject(new Error(typeof error?.message === "string" ? error.message : "要求に失敗しました"));
    } else if ("result" in message) pending.resolve(message.result);
    else pending.reject(new Error("通信の応答形式が不正です"));
  }

  close(error = new Error("通信が終了しました")): void {
    if (this.closed) return;
    this.closed = error;
    this.onClose(error);
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
    this.lines.close();
    this.input.removeListener("error", this.onReadError);
    this.output.removeListener("error", this.onWriteError);
  }
}
