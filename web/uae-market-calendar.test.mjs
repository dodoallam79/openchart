import test from "node:test";
import assert from "node:assert/strict";
import Calendar from "./uae-market-calendar.js";

const utc = (value) => Date.parse(value);

test("classifies standard UAE weekday session phases in Dubai local time", () => {
  assert.equal(Calendar.getScheduledSession(utc("2026-12-21T05:29:00Z")).phase, "closed");
  assert.equal(Calendar.getScheduledSession(utc("2026-12-21T05:30:00Z")).phase, "pre_open");
  assert.equal(Calendar.getScheduledSession(utc("2026-12-21T06:00:00Z")).phase, "continuous");
  assert.equal(Calendar.getScheduledSession(utc("2026-12-21T10:45:00Z")).phase, "pre_close");
  assert.equal(Calendar.getScheduledSession(utc("2026-12-21T10:55:00Z")).phase, "trade_at_last");
  assert.equal(Calendar.getScheduledSession(utc("2026-12-21T11:00:00Z")).phase, "closed");
});

test("weekends are closed and holiday overrides are explicit", () => {
  const saturday = Calendar.getScheduledSession(utc("2026-12-26T06:30:00Z"));
  assert.equal(saturday.phase, "closed");
  assert.equal(saturday.calendarBasis, "weekday_schedule_only");
  const holiday = Calendar.getScheduledSession(utc("2026-12-21T06:30:00Z"), false);
  assert.equal(holiday.phase, "closed");
  assert.equal(holiday.calendarBasis, "calendar_confirmed");
});

test("invalid timestamps are rejected", () => {
  assert.throws(() => Calendar.getScheduledSession(NaN), /invalid_timestamp/);
});
