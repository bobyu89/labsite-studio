// Matching information stays in the private Worker database. A draft may be renamed
// or removed long before a teacher releases it. Keep each distinct, previously written
// version so the live tree and a restored version can still be checked independently.
export function rememberEntry(previous, next) {
  if (!previous) return next;
  const { history = [], sig, gone, ...old } = previous;
  const versions = [old, ...history];
  const { sig: currentSignature, ...current } = next;
  const unique = new Map(versions.map(v => [JSON.stringify(v),v]));
  unique.delete(JSON.stringify(current));
  return unique.size ? { ...next, history:[...unique.values()] } : next;
}

export function knownPlaces(rec) {
  const byPath = new Map();
  for (const version of [rec, ...(rec.history || [])]) {
    for (const place of version.places || []) {
      const key = place.page || place.file;
      if (!byPath.has(key)) byPath.set(key,[]);
      byPath.get(key).push({ version,place });
    }
  }
  return byPath;
}

// Candidates from two revisions can point to the same HTML item or JSON row.
// Match one location, with at least one complete fingerprint for that location.
// Missing entries are fine, ambiguous or hand-edited ones need review.
export function identify(onlyAtThisPath, candidates) {
  const found = new Map();
  for (const {version,place} of onlyAtThisPath) {
    for (const {key,valid,hit} of candidates(version,place)) {
      if (!found.has(key) || valid) found.set(key,valid ? hit : false);
    }
  }
  if (found.size === 0) return null;
  if (found.size !== 1) return false;
  return found.values().next().value;
}
