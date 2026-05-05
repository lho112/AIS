// Standard BM25, k1=1.5, b=0.75. Tokenizer = lowercase + camelCase split.
export function tokenize(s: string): string[] {
  return s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
          .split(/[^a-z0-9]+/).filter(Boolean);
}

export interface BM25 {
  docs: { id: string; len: number }[];
  df: Record<string, number>;
  postings: Record<string, { d: number; tf: number }[]>;
  avgdl: number;
}

export function build(docs: { id: string; text: string }[]): BM25 {
  const idx: BM25 = { docs: [], df: {}, postings: {}, avgdl: 0 };
  let total = 0;
  docs.forEach((doc, d) => {
    const toks = tokenize(doc.text);
    idx.docs.push({ id: doc.id, len: toks.length });
    total += toks.length;
    const tfMap = new Map<string, number>();
    toks.forEach(t => tfMap.set(t, (tfMap.get(t) ?? 0) + 1));
    for (const [t, tf] of tfMap) {
      (idx.postings[t] ??= []).push({ d, tf });
      idx.df[t] = (idx.df[t] ?? 0) + 1;
    }
  });
  idx.avgdl = total / Math.max(1, docs.length);
  return idx;
}

export function search(idx: BM25, q: string, k = 10) {
  const k1 = 1.5, b = 0.75, N = idx.docs.length;
  const scores = new Map<number, number>();
  for (const t of tokenize(q)) {
    const post = idx.postings[t]; if (!post) continue;
    const idf = Math.log(1 + (N - (idx.df[t] ?? 0) + 0.5) / ((idx.df[t] ?? 0) + 0.5));
    for (const { d, tf } of post) {
      const dl = idx.docs[d]?.len ?? 0;
      const denom = tf + k1 * (1 - b + b * dl / idx.avgdl);
      scores.set(d, (scores.get(d) ?? 0) + idf * (tf * (k1 + 1)) / denom);
    }
  }
  return [...scores].sort((a, b) => b[1] - a[1]).slice(0, k)
    .map(([d, s]) => ({ id: idx.docs[d]?.id ?? '', score: s }));
}