import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  mkdtempSync,
  writeFileSync,
  appendFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
test(
  "partial UTF-8 snapshot, rotation, reconnect, header authentication",
  { timeout: 8000 },
  async () => {
    const dir = mkdtempSync(tmpdir() + "/oilcan-");
    const file = dir + "/log";
    const line = Buffer.from('{"id":"a","label":"Ω"}\n');
    writeFileSync(file, line.subarray(0, -4));
    const proc = spawn(process.execPath, ["bridge/server.mjs"], {
      env: {
        ...process.env,
        OILCAN_EVENTS_PATH: file,
        OILCAN_BRIDGE_PORT: "0",
        OILCAN_POLL_MS: "20",
        OILCAN_REQUIRE_TOKEN: "1",
        OILCAN_BRIDGE_TOKEN: "sentinel",
      },
    });
    try {
      const banner = String((await once(proc.stdout, "data"))[0]);
      assert(!banner.includes("sentinel"));
      const url = banner.trim().split(" ").at(-1) + "/events";
      assert.equal((await fetch(url + "?token=sentinel")).status, 401);
      const headers = { Authorization: "Bearer sentinel" };
      const resp = await fetch(url, {
        headers,
        signal: AbortSignal.timeout(4000),
      });
      appendFileSync(file, line.subarray(-4));
      const reader = resp
        .body!.pipeThrough(new TextDecoderStream())
        .getReader();
      let content = (await reader.read()).value!;
      assert.match(content, /partial/);
      while (!content.includes("Ω")) content += (await reader.read()).value!;
      assert.match(content, /Ω/);
      renameSync(file, file + ".old");
      writeFileSync(file, " ".repeat(400));
      while (!content.includes("rotated")) {
        const part = await reader.read();
        assert.equal(part.done, false);
        content += part.value;
      }
      assert.equal(
        (
          await fetch(url, {
            headers: { ...headers, "Last-Event-ID": "prior" },
          })
        ).status,
        409,
      );
    } finally {
      proc.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);

test(
  "slow reader and reconnect retain 301 events and expose incomplete snapshots",
  { timeout: 20000 },
  async () => {
    const dir = mkdtempSync(tmpdir() + "/oilcan-replay-");
    const file = dir + "/log";
    const lines = Array.from(
      { length: 301 },
      (_, i) =>
        JSON.stringify({
          id: "row-" + i,
          kind: "finding",
          severity: "S2",
          message: "x".repeat(18400),
        }) + "\n",
    );
    writeFileSync(file, lines.join("") + lines[0] + '{"id":');
    const proc = spawn(process.execPath, ["bridge/server.mjs"], {
      env: {
        ...process.env,
        OILCAN_EVENTS_PATH: file,
        OILCAN_BRIDGE_PORT: "0",
        OILCAN_POLL_MS: "4",
      },
    });
    try {
      const base = String((await once(proc.stdout, "data"))[0])
        .trim()
        .split(" ")
        .at(-1)!;
      const snapshot = await (await fetch(base + "/snapshot?n=400")).json();
      assert.equal(snapshot.lines.length, 302);
      assert.equal(snapshot.partial, true);
      assert.equal(snapshot.truncated, false);
      assert.equal(
        (await (await fetch(base + "/snapshot?n=100")).json()).truncated,
        true,
      );
      for (const slow of [true, false]) {
        const response = await fetch(base + "/events", {
          signal: AbortSignal.timeout(8500),
        });
        const reader = response
          .body!.pipeThrough(new TextDecoderStream())
          .getReader();
        if (slow) await new Promise((r) => setTimeout(r, 350));
        let pending = "";
        const ids: string[] = [];
        while (ids.length < 302) {
          const { done, value } = await reader.read();
          assert.equal(done, false);
          pending += value;
          const chunks = pending.split("\n\n");
          pending = chunks.pop()!;
          for (const chunk of chunks) {
            const row = chunk.split("\n").find((x) => x.startsWith("data: "));
            if (row) ids.push(JSON.parse(row.slice(6)).id);
          }
        }
        await reader.cancel();
        assert.deepEqual(
          ids,
          [...lines, lines[0]].map((line) => JSON.parse(line).id),
        );
        assert.equal(new Set(ids).size, 301);
      }
      writeFileSync(file, "bad\n");
      assert.equal((await fetch(base + "/snapshot")).status, 422);
      renameSync(file, file + ".old");
      assert.equal((await fetch(base + "/snapshot")).status, 404);
    } finally {
      proc.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  },
);
