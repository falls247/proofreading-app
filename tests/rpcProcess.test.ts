import { describe, expect, it } from "vitest";
import { RpcProcess } from "../src/server/rpcProcess";

describe("RPC 子プロセス", () => {
  it("標準入出力で要求と応答を交換する", async () => {
    const code = `require('readline').createInterface({input:process.stdin}).on('line', line => {const req=JSON.parse(line); process.stdout.write(JSON.stringify({id:req.id,result:req.params})+'\\n')})`;
    const rpc = new RpcProcess(process.execPath, ["--input-type=commonjs", "-e", code], process.cwd(), new AbortController().signal);
    try { await expect(rpc.transport.request("test", { value: 42 })).resolves.toEqual({ value: 42 }); }
    finally { rpc.close(); }
  });
  it("中断すると待機中の要求を終了する", async () => {
    const controller = new AbortController();
    const rpc = new RpcProcess(process.execPath, ["-e", "process.stdin.resume()"], process.cwd(), controller.signal);
    const pending = rpc.transport.request("test", {});
    controller.abort();
    await expect(pending).rejects.toThrow("中断");
  });
});
