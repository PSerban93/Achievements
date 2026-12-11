"use strict";

function findRelease({ repo, tag, run }) {
  // The releases-by-tag endpoint does not reliably return unpublished drafts.
  // The authenticated list includes drafts; inspect every page and reject
  // duplicate tags instead of creating another draft or choosing arbitrarily.
  const pages = JSON.parse(run(["api", `repos/${repo}/releases?per_page=100`, "--paginate", "--slurp"]));
  if (!Array.isArray(pages) || pages.some(page => !Array.isArray(page))) {
    throw Error("GitHub returned an invalid release list");
  }
  const matches = pages.flat().filter(release => release?.tag_name === tag);
  if (matches.length > 1) {
    throw Error(`Multiple releases use ${tag}: ${matches.map(release => release.html_url || `ID ${release.id}`).join(", ")}. Keep the intended release and remove only the unwanted duplicate draft before retrying. No release was changed.`);
  }
  if (!matches.length) return null;
  const release = matches[0];
  if (!Number.isSafeInteger(release.id) || release.id <= 0 || typeof release.draft !== "boolean" || !Array.isArray(release.assets)) {
    throw Error("GitHub returned invalid release details");
  }
  return release;
}

module.exports = { findRelease };
