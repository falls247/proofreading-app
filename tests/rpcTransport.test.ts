import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { RpcTransport } from "../src/server/rpcTransport";

describe("行区切り RPC 通信", () => {
  it("順不同の応答と通知を振り分ける", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const events: unknown[] = [];
    const rpc = new RpcTransport(input, output, (event) => events.push(event));
    const first = rpc.request("one", {});
    const second = rpc.request("two", {});
    input.write('{"id":2,"result":"second"}\n{"method":"event","params":{"n":1}}\n{"id":1,"result":"first"}\n');
    await expect(first).resolves.toBe("first");
    await expect(second).resolves.toBe("second");
    expect(events).toEqual([{ method: "event", params: { n: 1 } }]);
    rpc.close();
  });

  it("不正な応答と接続終了で待機中の要求を失敗させる", async () => {
    const input = new PassThrough();
    const rpc = new RpcTransport(input, new PassThrough());
    const first = rpc.request("one", {});
    const second = rpc.request("two", {});
    input.write('invalid\n');
    await expect(first).rejects.toThrow("応答形式");
    await expect(second).rejects.toThrow("応答形式");
    await expect(rpc.request("three", {})).rejects.toThrow("応答形式");
  });
});
