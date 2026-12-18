/**
 * CNF representation + DIMACS I/O for the SEARCH ENGINE side.
 *
 * NOTE: the certificate checker (src/checker.ts) deliberately re-implements
 * DIMACS parsing on its own. Sharing this parser with the checker would let a
 * parser bug validate a wrong certificate. Keep them separate.
 */

export interface Cnf {
  /** number of variables */
  n: number;
  /** clauses over literals in DIMACS encoding: +v / -v, v in 1..n */
  clauses: number[][];
}

export class DimacsError extends Error {}

/** Parse DIMACS CNF. Throws on malformed input. */
export function parseDimacs(text: string): Cnf {
  const clauses: number[][] = [];
  let n = 0;
  let declaredM: number | null = null;
  let current: number[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (line === '' || line.startsWith('c') || line.startsWith('%')) continue;
    if (line.startsWith('p')) {
      const parts = line.split(/\s+/);
      if (parts.length < 4 || parts[1] !== 'cnf') {
        throw new DimacsError(`line ${i + 1}: bad problem line: ${raw}`);
      }
      n = parseInt(parts[2], 10);
      declaredM = parseInt(parts[3], 10);
      if (!Number.isFinite(n) || n <= 0) throw new DimacsError(`line ${i + 1}: bad var count`);
      continue;
    }
    if (line.startsWith('v') || line.startsWith('s')) continue; // cert-style lines: not CNF
    for (const tok of line.split(/\s+/)) {
      if (tok === '') continue;
      const lit = parseInt(tok, 10);
      if (!Number.isFinite(lit)) throw new DimacsError(`line ${i + 1}: bad literal "${tok}"`);
      if (lit === 0) {
        if (current.length > 0) {
          clauses.push(current);
          current = [];
        }
        continue;
      }
      const v = Math.abs(lit);
      if (v < 1 || v > (n || Number.MAX_SAFE_INTEGER)) {
        throw new DimacsError(`line ${i + 1}: literal ${lit} out of range (n=${n})`);
      }
      current.push(lit);
    }
  }
  if (current.length > 0) clauses.push(current);
  if (declaredM !== null && declaredM !== clauses.length) {
    throw new DimacsError(`problem line declares ${declaredM} clauses but file has ${clauses.length}`);
  }
  if (n === 0) throw new DimacsError('missing p cnf header');
  // Normalize: sort literals within each clause for canonical form.
  for (const c of clauses) c.sort((a, b) => a - b);
  return { n, clauses };
}

export function writeDimacs(cnf: Cnf, comment?: string): string {
  const out: string[] = [];
  if (comment) for (const l of comment.split('\n')) out.push(`c ${l}`);
  out.push(`p cnf ${cnf.n} ${cnf.clauses.length}`);
  for (const c of cnf.clauses) out.push([...c].sort((a, b) => a - b).join(' ') + ' 0');
  return out.join('\n') + '\n';
}

/** Canonical SHA-256 of the CNF content (of the exact bytes given). */
export async function sha256Hex(data: string | Buffer): Promise<string> {
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(data).digest('hex');
}
