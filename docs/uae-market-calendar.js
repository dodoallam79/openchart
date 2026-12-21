/* UAE equity standard session schedule.
 * The weekday timetable is not a holiday calendar. Callers must apply an
 * authoritative exchange calendar/exception feed before treating a session
 * phase as an actual trading-day state.
 */
(function (root) {
  "use strict";

  const TIME_ZONE = "Asia/Dubai";
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });

  function getScheduledSession(timestampMs, isTradingDay) {
    if (!Number.isFinite(timestampMs) || timestampMs <= 0) {
      throw new Error("invalid_timestamp");
    }
    const parts = Object.fromEntries(formatter.formatToParts(new Date(timestampMs))
      .map(part => [part.type, part.value]));
    const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri"].includes(parts.weekday);
    if (isTradingDay === false || !weekday) {
      return { phase: "closed", localTime: parts.hour + ":" + parts.minute,
        timeZone: TIME_ZONE, calendarBasis: isTradingDay === false ? "calendar_confirmed" : "weekday_schedule_only" };
    }
    const minutes = Number(parts.hour) * 60 + Number(parts.minute);
    let phase = "closed";
    if (minutes >= 570 && minutes < 600) phase = "pre_open";
    else if (minutes >= 600 && minutes < 885) phase = "continuous";
    else if (minutes >= 885 && minutes < 895) phase = "pre_close";
    else if (minutes >= 895 && minutes < 900) phase = "trade_at_last";
    return { phase, localTime: parts.hour + ":" + parts.minute,
      timeZone: TIME_ZONE, calendarBasis: isTradingDay === true ? "calendar_confirmed" : "weekday_schedule_only" };
  }

  const api = { TIME_ZONE, getScheduledSession };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.UAESessionCalendar = api;
})(typeof globalThis !== "undefined" ? globalThis : window);
