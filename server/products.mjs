// Shared between the catalog, server search and the browser's US price feed.
// Words and numbers stay separate so "Ark" doesn't match "Dark" or "2" match "20".
const series = new Map([
  ["gta", "Grand Theft Auto"],
  ["rdr", "Red Dead Redemption"],
  ["bg3", "Baldur's Gate 3"],
  ["cod", "Call of Duty"],
  ["cs2", "Counter-Strike 2"],
  ["csgo", "Counter-Strike Global Offensive"],
  ["gow", "God of War"],
  ["nfs", "Need for Speed"],
  ["tlou", "The Last of Us"],
  ["dbd", "Dead by Daylight"],
  ["ets2", "Euro Truck Simulator 2"],
  ["tboi", "The Binding of Isaac"],
]);

function expand(title) {
  return title
    .trim()
    .replace(/[®™©]/g, "")
    .replace(/^(gta|rdr|cod)(?=\d|iv\b|vi?\b)/i, "$1 ")
    .replace(/^[a-z0-9]+\b/i, (token) => series.get(token.toLowerCase()) || token)
    .replace(
      /^grand theft auto\s+([3456])\b/i,
      (_, n) => "Grand Theft Auto " + ["III", "IV", "V", "VI"][n - 3],
    )
    .replace(/\s+/g, " ")
    .trim();
}

export function searchTerm(raw) {
  const title = expand(String(raw || "").slice(0, 80));
  const dlc = /\S{2,}\s+dlcs?$/i.test(title);
  const query = dlc ? title.replace(/\s+dlcs?$/i, "") : title;
  return { query: query.slice(0, 80), dlc };
}

const roman = [
  "",
  "i",
  "ii",
  "iii",
  "iv",
  "v",
  "vi",
  "vii",
  "viii",
  "ix",
  "x",
  "xi",
  "xii",
  "xiii",
  "xiv",
  "xv",
  "xvi",
];
export function productKey(title) {
  const words =
    expand(title)
      .normalize("NFKD")
      .toLowerCase()
      .replace(/[\p{M}’']/gu, "")
      .replace(/&/g, " and ")
      .replace(/\+/g, " plus ")
      .match(/\p{L}+|\p{N}+/gu) || [];
  return words
    .map((word, i) => {
      const n = roman.indexOf(word);
      return i > 0 && n > 1 ? String(n) : word;
    })
    .join(" ");
}

export function sameProduct(a, b) {
  const steam = (value) => value.appId || value.id?.match(/^steam-(\d+)(?:-|$)/)?.[1];
  const left = steam(a),
    right = steam(b);
  if (left && right && String(left) !== String(right)) return false;
  if (a.edition && b.edition && a.edition !== b.edition) return false;
  if (a.productType && b.productType && a.productType !== b.productType) return false;
  return productKey(a.title) === productKey(b.title);
}

export function relevance(title, query) {
  const value = productKey(title);
  const term = productKey(query);
  if (!term || !value) return Infinity;
  if (value === term) return 0;
  if (value.startsWith(term + " ")) return 1;
  if ((" " + value + " ").includes(" " + term + " ")) return 2;
  const terms = term.split(" ").filter((w) => !["a", "the", "of", "and"].includes(w));
  if (!terms.length) return Infinity;
  const words = value.split(" ");
  let next = 0;
  for (const [index, part] of terms.entries()) {
    // Allow autocompletion on the final word only. A number must always match in full.
    const prefix = index === terms.length - 1 && part.length >= 3 && !/^\p{N}/u.test(part);
    const match = words.findIndex(
      (word, i) => i >= next && (word === part || (prefix && word.startsWith(part))),
    );
    if (match < 0) return Infinity;
    next = match + 1;
  }
  return 3;
}

export function productType(title, kind = "") {
  const name = title.replace(/[®™©]/g, "").trim();
  if (kind === "music" || /\b(?:sound\s?track|ost|original score)\b/i.test(name)) return "Soundtrack";
  if (
    kind === "mod" ||
    (/\b(?:modification|redmod|mod kit|mod tools)\b|\bmod$/i.test(name) && !/[’']s mod$/i.test(name))
  )
    return "Mod";
  if (
    kind === "bundle" ||
    /\b(?:bundles?|anthology|trilogy|duology|complete collection|collection of games|shark card)\b/i.test(
      name,
    )
  )
    return "Bundle";
  if (
    kind === "pack" ||
    (/\b(?:packs?|gamepack|skin pack|expansion pass|season pass|starter kit)\b/i.test(name) &&
      !/\bjackbox party pack\b/i.test(name))
  )
    return "Pack";
  if (
    kind === "dlc" ||
    /\b(?:dlc|add[ -]?on|expansion|bonus content|upgrade|additional content)\b/i.test(name)
  )
    return "DLC";
  if (kind === "demo" || /\bdemo$/i.test(name)) return "Demo";
  if (kind === "guide" || /\b(?:art\s?book|interactive map|strategy guide|digital comic)\b/i.test(name))
    return "Extra";
  if (kind === "software") return "Software";
  return "Game";
}

export function edition(title) {
  const name = title.replace(/[®™©]/g, "");
  if (/\b(?:game of the year|goty)\b/i.test(name)) return "Game of the Year";
  const word = name.match(
    /\b(standard|deluxe|ultimate|digital deluxe|premium|definitive|complete|gold|special|collector['’]?s|anniversary|legendary|platinum|enhanced|director['’]?s cut|remastered)\b(?:\s+edition)?\s*$/i,
  );
  if (word) return word[1].toLowerCase().replace(/(^| )\w/g, (c) => c.toUpperCase());
  if (/\bedition\s*$/i.test(name)) return "Other edition";
  return "";
}

// Keep the vote count paired with its own percentage. Steam and CheapShark
// may report different samples of Steam reviews for the same product.
export function reviewStats(count, positive) {
  const reviewCount = Number(count), rating = Number(positive);
  if (!Number.isSafeInteger(reviewCount) || reviewCount < 1 ||
      positive == null || positive === "" || !Number.isFinite(rating) || rating < 0 || rating > 100) return {};
  return { reviewCount, rating };
}

export function steamReviews(item) {
  const summary = item.reviews?.summary_filtered || item.reviews?.summary_unfiltered;
  return reviewStats(summary?.review_count, summary?.percent_positive);
}

// Log scale gives well-reviewed smaller games a chance without letting a
// handful of perfect reviews outrank a popular release.
export function popularity(game) {
  const { reviewCount, rating } = reviewStats(game.reviewCount, game.rating);
  return reviewCount ? Math.log10(reviewCount + 1) * (0.5 + rating / 100) : 0;
}

function rank(game, query) {
  const match = query ? relevance(game.title, query) : 1;
  const gameType = game.productType || productType(game.title, game.kind);
  const priority = gameType !== "Game" || game.requiresBase ? 1 : 0;
  // Exact titles always lead. Within whole-phrase matches a popular title
  // like "The Witcher 3" can outrank a less relevant "Witcher ..." prefix.
  const tier = match === 2 ? 1 : match;
  const score = popularity(game) - (match === 2 ? 1.75 : 0) - (game.edition || edition(game.title) ? 0.5 : 0);
  return { tier, priority, score, game };
}

function compareRank(a, b) {
  return a.tier - b.tier || a.priority - b.priority || b.score - a.score ||
    (b.game.offers?.length || 0) - (a.game.offers?.length || 0) ||
    a.game.title.localeCompare(b.game.title);
}

export function compareProducts(a, b, query = "") {
  return compareRank(rank(a, query), rank(b, query));
}

export function rankProducts(games, query = "") {
  return games.map((game) => rank(game, query)).sort(compareRank).map(({ game }) => game);
}
