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
  dir = await mkdtemp(join(tmpdir(), "incident-lab-search-client-"));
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

describe("search client", () => {
  test("builds a search URL with the q parameter expected by the server", () => {
    const url = new URL(searchUrl("книга"), "http://localhost");
    expect(url.pathname).toBe("/api/search");
    expect(url.searchParams.get("q")).toBe("книга");
    expect(url.searchParams.has("query")).toBe(false);
  });

  test("encodes special characters in the search term", () => {
    const url = new URL(searchUrl("а&б = в?"), "http://localhost");
    expect(url.searchParams.get("q")).toBe("а&б = в?");
    expect(url.searchParams.size).toBe(1);
  });

  test("URL produced by the client finds the matching product on the running server", async () => {
    const response = await fetch(`${base}${searchUrl("книга")}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      products: [{ id: 1, name: "Книга об архитектуре" }],
    });
  });

  test("client URL matches case-insensitively by part of the name", async () => {
    const response = await fetch(`${base}${searchUrl("АРХИТЕК")}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      products: [{ id: 1, name: "Книга об архитектуре" }],
    });
  });
});
