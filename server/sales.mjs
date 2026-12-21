const events = "https://partner.steamgames.com/doc/marketing/upcoming_events";
const specials = "https://store.steampowered.com/specials/";
const ubisoft = "https://store.ubisoft.com/us/winter-sale";

// During this schedule Pacific daylight time begins on March 14, 2027.
function steam(title, first, last, kind = "Fest", url = events, source = events) {
  const atTen = (day) => day + "T10:00:00" + (day < "2027-03-14" ? "-08:00" : "-07:00");
  return { title, store: "Steam", startsAt: atTen(first), endsAt: atTen(last), url, source, kind };
}

export const sales = [
  {
    title: "Holiday Sale",
    store: "Epic Games",
    kind: "Sale",
    startsAt: "2026-12-10T11:00:00-05:00",
    endsAt: "2027-01-07T11:00:00-05:00",
    url: "https://store.epicgames.com/sales-and-specials/holiday-sale",
    source: "https://store.epicgames.com/news/epic-games-holiday-sale-2026-buyers-guide",
  },
  {
    title: "Winter Sale",
    store: "GOG",
    kind: "Sale",
    // GOG publishes a launch day only. Use its launch announcement time from the pressroom feed.
    startsAt: "2026-12-11T14:05:01Z",
    endsAt: "2027-01-03T09:00:00+01:00",
    url: "https://www.gog.com/en/winter-sale",
    source:
      "https://www.gog.com/pressroom/three-final-fantasy-adventures-arrive-on-gog-kickstarting-the-gog-winter-sale/",
  },
  {
    title: "Winter Sale",
    store: "Ubisoft",
    kind: "Sale",
    // The winter-sale-2026 promotion on Ubisoft's product pages includes both UTC timestamps.
    startsAt: "2026-12-15T13:00:00Z",
    endsAt: "2027-01-07T10:00:00Z",
    url: ubisoft,
    source: ubisoft,
  },
  steam("Winter Sale", "2026-12-17", "2027-01-04", "Sale", specials, events + "/2026_winter_sale"),
  steam("Desktop Companion Fest", "2027-01-14", "2027-01-18"),
  steam("Shop Keeper Fest", "2027-01-25", "2027-02-01"),
  steam("Sheep Fest", "2027-02-04", "2027-02-08"),
  steam("Couch Co-Op Fest", "2027-02-08", "2027-02-15"),
  // Valve cancelled the February edition of Next Fest.
  steam("Rhythm Fest", "2027-03-08", "2027-03-15"),
  steam("Spring Sale", "2027-03-18", "2027-03-25", "Sale", specials),
  steam("Dinos vs. Robots Fest", "2027-03-29", "2027-04-05"),
  steam("Racing Fest", "2027-04-12", "2027-04-19"),
  steam("Witch Fest", "2027-04-22", "2027-04-26"),
  steam("Fighting Fest", "2027-04-26", "2027-05-03"),
  steam("Real-Time Strategy Fest", "2027-05-10", "2027-05-17"),
  steam("Mountaineering Fest", "2027-05-31", "2027-06-03"),
  steam(
    "Next Fest",
    "2027-06-14",
    "2027-06-21",
    "Demos",
    "https://store.steampowered.com/sale/nextfest",
    events + "/nextfest/june_2027",
  ),
  steam("Summer Sale", "2027-06-24", "2027-07-08", "Sale", specials),
];

function utc(date) {
  return new Date(date)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function escapeText(value) {
  return value.replace(/[\\,;]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");
}

// RFC 5545 permits 75 octets per physical line, including continuation spaces.
function fold(line) {
  const encoder = new TextEncoder();
  let result = "",
    bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (bytes + size > 75) {
      result += "\r\n ";
      bytes = 1;
    }
    result += char;
    bytes += size;
  }
  return result;
}

export function calendarFile(sale) {
  const name = escapeText(sale.store + " " + sale.title);
  const start = utc(sale.startsAt);
  const uid = (sale.store + "-" + sale.title).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Dropdeck//Game Sales//EN",
    "BEGIN:VEVENT",
    "UID:" + uid + "-" + start + "@dropdeck.local",
    "DTSTAMP:" + utc(Date.now()),
    "DTSTART:" + start,
    "DTEND:" + utc(sale.endsAt),
    "SUMMARY:" + name,
    "TRANSP:TRANSPARENT",
    "URL:" + new URL(sale.url).href,
    "DESCRIPTION:" + escapeText(sale.source),
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    "TRIGGER:-P1D",
    "DESCRIPTION:" + name + " starts tomorrow",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ]
    .map(fold)
    .join("\r\n");
}
