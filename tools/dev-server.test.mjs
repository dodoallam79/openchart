import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const serverPath = path.join(root, "tools", "dev-server.mjs");

async function freePort() {
  const server = net.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("dev server exposes same-origin market-data proxy and fails closed when gateway is offline", async (t) => {
  const port = await freePort();
  const gatewayPort = await freePort();
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, OPENCHART_HOST: "127.0.0.1",
      OPENCHART_PORT: String(port), OPENCHART_GATEWAY_URL: `http://127.0.0.1:${gatewayPort}` },
    stdio: "ignore",
  });
  t.after(() => child.kill("SIGTERM"));

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const response = await fetch(base + "/api/health");
      if (response.ok) { ready = true; break; }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, "dev server did not start");

  const status = await fetch(base + "/api/market-data/status");
  assert.equal(status.status, 503);
  assert.equal((await status.json()).state, "unavailable");

  const health = await fetch(base + "/api/health");
  assert.equal(health.status, 200);

  const uaePage = await fetch(base + "/uae.html");
  assert.equal(uaePage.status, 200);
  assert.match(await uaePage.text(), /UAE EQUITIES/);

  const uaeClient = await fetch(base + "/uae-market-data.js");
  assert.equal(uaeClient.status, 200);
  assert.match(await uaeClient.text(), /getHistory/);

  const sessionCalendar = await fetch(base + "/uae-market-calendar.js");
  assert.equal(sessionCalendar.status, 200);
  assert.match(await sessionCalendar.text(), /getScheduledSession/);
});
