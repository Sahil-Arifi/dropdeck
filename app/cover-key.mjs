/** Normalize punctuation for image lookup only. This does not determine ownership.
 * @param {string} title */
export const coverKey = title => title.replace(/[™©®]/g,"").normalize("NFKD").toLowerCase()
  .replace(/[\p{M}'’]/gu,"").replace(/\+/g," plus ").replace(/&/g," and ")
  .replace(/[^\p{L}\p{N}]+/gu," ").trim();
