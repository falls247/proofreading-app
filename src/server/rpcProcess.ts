import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { RpcTransport, type RpcNotification } from "./rpcTransport";

/** 子プロセスと通信部品の寿命を管理する。呼び出し元が実行ファイルと作業ディレクトリを指定する。 */
export class RpcProcess {
  readonly transport: RpcTransport;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly onAbort = () => this.close(new Error("中断されました"));

  constructor(command: string, args: string[], cwd: string, private readonly signal: AbortSignal, onNotification?: (event: RpcNotification) => void, onClose?: (error: Error) => void) {
    this.child = spawn(command, args, { cwd, stdio: "pipe" });
    this.transport = new RpcTransport(this.child.stdout, this.child.stdin, onNotification, onClose);
    this.child.stderr.resume();
    this.child.on("error", (error) => this.close(error));
    this.child.on("exit", () => this.close(new Error("子プロセスが終了しました")));
    signal.addEventListener("abort", this.onAbort, { once: true });
    if (signal.aborted) this.onAbort();
  }

  close(reason?: Error): void {
    this.signal.removeEventListener("abort", this.onAbort);
    this.transport.close(reason);
    this.child.kill();
  }
}
