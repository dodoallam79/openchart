#!/usr/bin/env node
/**
 * Forward normalized provider events from NDJSON stdin to the UAE gateway.
 * This is a transport bridge only; it does not decode ICE or any vendor feed.
 */

const token = process.env.OPENCHART_INGEST_TOKEN || "";
const gateway = new URL(process.env.OPENCHART_GATEWAY_URL || "http://127.0.0.1:8091");
const endpoint = new URL("/internal/v1/events", gateway);
const maxLineBytes = 32 * 1024;
const maxBatchBytes = 200 * 1024;
const maxBatchEvents = 50;

if (!token) throw new Error("OPENCHART_INGEST_TOKEN is required");
const localGatewayHosts = ["localhost", "127.0.0.1", "[::1]"];
if (!["http:", "https:"].includes(gateway.protocol) || gateway.username || gateway.password || gateway.hash) {
  throw new Error("OPENCHART_GATEWAY_URL must be an HTTP(S) URL without embedded credentials or a fragment");
}
if (gateway.protocol !== "https:" && !localGatewayHosts.includes(gateway.hostname)) {
  throw new Error("OPENCHART_GATEWAY_URL must use HTTPS for non-local destinations");
}

let batch = [];
let batchBytes = 2;
let totalAccepted = 0;

function validateEnvelope(event) {
  return event && typeof event === "object" && !Array.isArray(event)
    && ["instrument", "quote", "trade", "bar"].includes(event.type)
    && ["DFM", "ADX"].includes(event.venue)
    && typeof event.symbol === "string" && event.symbol.length > 0 && event.symbol.length <= 40
    && typeof event.provider === "string" && event.provider.length > 0 && event.provider.length <= 80;
}

async function* readBoundedLines(stream) {
  let pending = Buffer.alloc(0);
  for await (const chunk of stream) {
    pending = Buffer.concat([pending, Buffer.from(chunk)]);
    let newline;
    while ((newline = pending.indexOf(0x0a)) !== -1) {
      const line = pending.subarray(0, newline);
      if (line.length > maxLineBytes) throw new Error("ndjson_line_too_large");
      yield line.toString("utf8").replace(/\r$/, "");
      pending = pending.subarray(newline + 1);
    }
    if (pending.length > maxLineBytes) throw new Error("ndjson_line_too_large");
  }
  if (pending.length) {
    if (pending.length > maxLineBytes) throw new Error("ndjson_line_too_large");
    yield pending.toString("utf8").replace(/\r$/, "");
  }
}

async function flush() {
  if (!batch.length) return;
  const payload = JSON.stringify(batch);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: payload,
    signal: AbortSignal.timeout(5000),
  });
  let result;
  try { result = await response.json(); }
  catch { throw new Error("gateway_returned_invalid_json"); }
  const accepted = Number.isSafeInteger(result.accepted) && result.accepted >= 0
    ? result.accepted : 0;
  const rejectedCount = Array.isArray(result.rejected) ? result.rejected.length : null;
  if (!response.ok || accepted !== batch.length || rejectedCount !== 0) {
    throw new Error("gateway_batch_not_fully_accepted_http_" + response.status
      + "_accepted_" + accepted + "_of_" + batch.length
      + "_rejected_" + (rejectedCount === null ? "unknown" : rejectedCount));
  }
  totalAccepted += accepted;
  batch = [];
  batchBytes = 2;
}

try {
  for await (const line of readBoundedLines(process.stdin)) {
    if (!line.trim()) continue;
    let event;
    try { event = JSON.parse(line); }
    catch { throw new Error("invalid_ndjson_json"); }
    if (!validateEnvelope(event)) throw new Error("invalid_normalized_event_envelope");
    const eventBytes = Buffer.byteLength(JSON.stringify(event), "utf8") + (batch.length ? 1 : 0);
    if (eventBytes + 2 > maxBatchBytes) throw new Error("event_exceeds_batch_size_limit");
    if (batch.length && (batch.length >= maxBatchEvents || batchBytes + eventBytes > maxBatchBytes)) {
      await flush();
    }
    batch.push(event);
    batchBytes += eventBytes;
  }
  await flush();
  process.stdout.write("Accepted " + totalAccepted + " normalized event(s).\n");
} catch (error) {
  process.stderr.write("NDJSON bridge stopped: " + error.message
    + ". Accepted counts in the error include partial acceptance in the current batch; earlier batches may also have been accepted.\n");
  process.exitCode = 1;
}
