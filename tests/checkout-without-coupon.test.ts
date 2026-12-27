import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";

let child: ChildProcess;
let dir: string;
let base: string;
let logs = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "incident-lab-checkout-"));
  child = spawn(process.execPath, ["src/server.ts"], {
    env: {
      ...process.env,
      DATA_DIR: dir,
      PORT: "0",
      HOST: "127.0.0.1",
      RELEASE: "test-sha",
      RUN_ID: "test-run",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stderr?.on("data", (chunk) => {
    logs += chunk.toString();
  });
  const startup = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server startup timed out: ${logs}`)), 10000);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited ${code}: ${logs}`));
    });
    child.stdout?.on("data", (chunk) => {
      for (const line of chunk.toString().trim().split("\n")) {
        const message = JSON.parse(line);
        if (message.listening) {
          base = `http://127.0.0.1:${message.listening.port}`;
          clearTimeout(timer);
          resolve();
        }
      }
    });
  });
  await startup;
});

afterAll(async () => {
  if (child && child.exitCode === null) {
    const stopped = once(child, "exit");
    child.kill("SIGTERM");
    await stopped;
  }
  if (dir) await rm(dir, { recursive: true, force: true });
});

async function placeOrder(payload: unknown) {
  return fetch(`${base}/api/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

describe("order without a coupon", () => {
  test("is accepted at full price when the coupon field is absent", async () => {
    const response = await placeOrder({ items: [{ productId: 1, quantity: 1 }] });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ total: 240000 });
  });

  test("is counted as a persisted order", async () => {
    const before = await fetch(`${base}/api/orders/count`).then((r) => r.json());
    const response = await placeOrder({ items: [{ productId: 1, quantity: 1 }] });
    expect(response.status).toBe(201);
    const after = await fetch(`${base}/api/orders/count`).then((r) => r.json());
    expect(after.count).toBe(before.count + 1);
  });

  test("still applies WELCOME when the coupon is provided in lowercase with spaces", async () => {
    const response = await placeOrder({
      items: [{ productId: 1, quantity: 1 }],
      coupon: " welcome ",
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ total: 216000 });
  });
});
