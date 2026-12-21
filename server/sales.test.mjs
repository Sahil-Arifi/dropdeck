import assert from "node:assert/strict";
import test from "node:test";
import { calendarFile, sales } from "./sales.mjs";

test("the announced schedule is chronological, sourced and skips the cancelled February Next Fest", () => {
  let previous = 0;
  assert.deepEqual(new Set(sales.map((s) => s.store)), new Set(["Steam", "GOG", "Ubisoft", "Epic Games"]));
  for (const sale of sales) {
    const start = Date.parse(sale.startsAt);
    assert.ok(start >= previous && start < Date.parse(sale.endsAt));
    previous = start;
    assert.ok(["Sale", "Fest", "Demos"].includes(sale.kind));
    assert.equal(new URL(sale.source).protocol, "https:");
    assert.equal(new URL(sale.url).protocol, "https:");
    assert.ok(!sale.startsAt.startsWith("2027-02-22"));
  }
});

test("the Pacific clock change within Rhythm Fest and the winter year boundary are correct", () => {
  const rhythm = calendarFile(sales.find((s) => s.title === "Rhythm Fest"));
  assert.match(rhythm, /DTSTART:20270308T180000Z/);
  assert.match(rhythm, /DTEND:20270315T170000Z/);
  const winter = calendarFile(sales.find((s) => s.title === "Winter Sale" && s.store === "Steam"));
  assert.match(winter, /DTSTART:20261217T180000Z/);
  assert.match(winter, /DTEND:20270104T180000Z/);
});

test("iCalendar exports include one event, a stable unique ID and an advance display alarm", () => {
  const ids = new Set();
  for (const sale of sales) {
    const raw = calendarFile(sale);
    assert.ok(raw.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
    assert.ok(raw.endsWith("END:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"));
    assert.ok(raw.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
    const text = raw.replaceAll("\r\n ", "");
    assert.ok(text.includes("SUMMARY:" + sale.store + " " + sale.title));
    assert.ok(text.includes("URL:" + sale.url));
    assert.ok(text.includes("DESCRIPTION:" + sale.source));
    assert.match(text, /BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-P1D\r\n/);
    const id = text.match(/^UID:(.+)$/m)[1];
    assert.ok(calendarFile(sale).includes(id));
    ids.add(id);
  }
  assert.equal(ids.size, sales.length);
});

test("calendar text preserves Unicode and escapes delimiters and newlines", () => {
  const title = "🕹".repeat(30) + ", news; notes\r\nextra";
  const raw = calendarFile({ ...sales[0], title });
  assert.ok(raw.split("\r\n").every((line) => Buffer.byteLength(line) <= 75));
  assert.ok(raw.replaceAll("\r\n ", "").includes("🕹".repeat(30) + "\\, news\\; notes\\nextra"));
});
