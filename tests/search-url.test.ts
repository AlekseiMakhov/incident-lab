import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { searchUrl } from "../public/api.js";

let child: ChildProcess;
let dir: string;
let base: string;
let logs = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "incident-lab-search-"));
  child = spawn(process.execPath, ["src/server.ts"], {
    env: {
      ...process.env,
      DATA_DIR: dir,
      PORT: "0",
      HOST: "127.0.0.1",
      RELEASE: "test-sha",
      RUN_ID: "search-test",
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

describe("client search url", () => {
  test("uses the q parameter expected by the server", () => {
    const url = new URL(searchUrl("книга"), "http://localhost");
    expect(url.pathname).toBe("/api/search");
    expect(url.searchParams.has("q")).toBe(true);
    expect(url.searchParams.has("query")).toBe(false);
    expect(url.searchParams.get("q")).toBe("книга");
  });

  test("encodes the term so it round-trips unchanged", () => {
    const term = "Книга & A+B 100%";
    const url = new URL(searchUrl(term), "http://localhost");
    expect(url.searchParams.get("q")).toBe(term);
  });

  test("request built by the client finds the product on the running server", async () => {
    const response = await fetch(`${base}${searchUrl("книга")}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      products: [{ id: 1, name: "Книга об архитектуре" }],
    });
  });

  test("request built by the client with a different term returns matching products", async () => {
    const response = await fetch(`${base}${searchUrl("КНИГА")}`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.products.length).toBeGreaterThan(0);
    for (const product of body.products) {
      expect(product.name.toLowerCase()).toContain("книга");
    }
  });
});
