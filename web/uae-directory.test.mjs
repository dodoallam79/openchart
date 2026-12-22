import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const read = (path) => readFileSync(path, "utf8");
const html = read("web/index.html");

function loadDirectoryItems(source) {
  const match = source.match(/const directoryItems = (\[[\s\S]*?\n\]);/);
  assert.ok(match, "directoryItems must remain a literal, reviewable data set");
  return vm.runInNewContext(match[1]);
}

test("UAE directory contains 12 DFM and 12 ADX issuers", () => {
  const items = loadDirectoryItems(html);
  assert.equal(items.length, 24);
  assert.equal(items.filter((item) => item.venue === "DFM").length, 12);
  assert.equal(items.filter((item) => item.venue === "ADX").length, 12);
});

test("directory symbols are unique within each exchange and have complete labels", () => {
  const items = loadDirectoryItems(html);
  const keys = items.map((item) => item.venue + ":" + item.symbol);
  assert.equal(new Set(keys).size, keys.length);
  for (const item of items) {
    assert.ok(["DFM", "ADX"].includes(item.venue));
    assert.match(item.symbol, /^[A-Z0-9]+$/);
    assert.ok(item.name.trim().length > 1);
    assert.deepEqual(Object.keys(item).sort(), ["name", "symbol", "venue"]);
  }
});

test("directory search and exchange filter are wired to the rendered directory", () => {
  for (const id of ["directory-venue", "directory-search", "directory-results"]) {
    assert.match(html, new RegExp('id="' + id + '"'));
  }
  assert.match(html, /directory-venue["']\)\.addEventListener\("change",renderDirectory\)/);
  assert.match(html, /directory-search["']\)\.addEventListener\("input",renderDirectory\)/);
  assert.match(html, /renderDirectory\(\);/);
});

test("dashboard copies stay synchronized", () => {
  assert.equal(read("web/uae.html"), html);
  assert.equal(read("docs/uae.html"), html);
});
