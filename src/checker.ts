/**
 * STANDALONE certificate checker — deliberately shares NO code with the
 * search engine. It re-implements CNF parsing and verification from scratch
 * so that a bug in the engine (or its parser) cannot validate a wrong
 * certificate. The only thing it reads is the CNF file and the certificate
 * file, both as opaque text.
 *
 * Certificate format (forkbound-cert/1):
 *   c forkbound certificate
 * c instance-sha256 <hex>          (must match the CNF file's SHA-256)
 *   s SAT
 *   v 1 -2 3 ... 0                 (one or more v-lines, 0-terminated)
 *
 * Any parse failure, hash mismatch, out-of-range literal, unassigned
 * variable, or unsatisfied clause is a rejection. The checker is the only
 * judge: search results are claims until this says "VERIFIED".
 */

export interface CheckResult {
  ok: boolean;
  reason: string;
  /** clauses checked */
  clausesChecked: number;
  /** variables assigned in the certificate */
  varsAssigned: number;
}

export interface CertParse {
  ok: boolean;
  reason: string;
  instanceSha256: string | null;
  /** assignment: var number (1-based) -> boolean */
  assignment: Map<number, boolean>;
}

export function parseCertificate(text: string): CertParse {
  const lines = text.split(/\r?\n/);
  const assignment = new Map<number, boolean>();
  let instanceSha256: string | null = null;
  let sawSat = false;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const line = raw.trim();
    if (line === '') continue;
    if (line.toLowerCase().startsWith('c instance-sha256')) {
      const parts = line.split(/\s+/);
      instanceSha256 = parts[2] ?? null;
      continue;
    }
    if (line.startsWith('c')) continue;
    if (line.startsWith('s')) {
      const v = line.split(/\s+/)[1];
      if (v !== 'SAT') {
        return { ok: false, reason: `line ${i + 1}: expected 's SAT', got '${line}'`, instanceSha256, assignment };
      }
      sawSat = true;
      continue;
    }
    if (line.startsWith('v')) {
      const toks = line.slice(1).trim().split(/\s+/).filter((t) => t !== '');
      for (const tok of toks) {
        const n = Number(tok);
        if (!Number.isInteger(n) || n === 0) {
          if (tok === '0') continue; // 0-terminated style tolerated
          return { ok: false, reason: `line ${i + 1}: bad literal token '${tok}'`, instanceSha256, assignment };
        }
        const varNum = Math.abs(n);
        const val = n > 0;
        if (assignment.has(varNum) && assignment.get(varNum) !== val) {
          return {
            ok: false,
            reason: `line ${i + 1}: variable ${varNum} assigned both ways`,
            instanceSha256,
            assignment,
          };
        }
        assignment.set(varNum, val);
      }
      continue;
    }
    return { ok: false, reason: `line ${i + 1}: unrecognized line '${line.slice(0, 40)}'`, instanceSha256, assignment };
  }
  if (!sawSat) {
    return { ok: false, reason: "missing 's SAT' line", instanceSha256, assignment };
  }
  if (assignment.size === 0) {
    return { ok: false, reason: 'certificate assigns no variables', instanceSha256, assignment };
  }
  return { ok: true, reason: 'parsed', instanceSha256, assignment };
}

/** Verify a certificate against CNF text. Fully independent of the engine. */
export function checkCertificate(cnfText: string, certText: string, expectedSha256: string | null): CheckResult {
  // --- independent DIMACS parse (no shared code with src/cnf.ts) ---
  const clauses: number[][] = [];
  let numVars = -1;
  let current: number[] = [];
  const cnfLines = cnfText.split(/\r?\n/);
  for (let i = 0; i < cnfLines.length; i++) {
    const line = cnfLines[i].trim();
    if (line === '' || line.startsWith('c') || line.startsWith('%')) continue;
    if (line.startsWith('p')) {
      const parts = line.split(/\s+/);
      if (parts.length < 4 || parts[1] !== 'cnf') {
        return fail(`CNF line ${i + 1}: bad problem line`);
      }
      numVars = Number(parts[2]);
      if (!Number.isInteger(numVars) || numVars <= 0) return fail(`CNF line ${i + 1}: bad var count`);
      continue;
    }
    if (line.startsWith('v') || line.startsWith('s')) continue;
    for (const tok of line.split(/\s+/)) {
      if (tok === '') continue;
      const lit = Number(tok);
      if (!Number.isInteger(lit)) return fail(`CNF line ${i + 1}: bad literal '${tok}'`);
      if (lit === 0) {
        if (current.length > 0) {
          clauses.push(current);
          current = [];
        }
        continue;
      }
      if (numVars > 0 && Math.abs(lit) > numVars) return fail(`CNF line ${i + 1}: literal ${lit} out of range`);
      current.push(lit);
    }
  }
  if (current.length > 0) clauses.push(current);
  if (numVars < 0) return fail('CNF has no p cnf header');

  // --- certificate parse ---
  const cert = parseCertificate(certText);
  if (!cert.ok) return fail(cert.reason);
  if (expectedSha256 !== null && cert.instanceSha256 === null) {
    return fail('certificate missing instance-sha256 line');
  }
  if (cert.instanceSha256 !== null && expectedSha256 !== null && cert.instanceSha256 !== expectedSha256) {
    return fail(`instance hash mismatch: cert says ${cert.instanceSha256}, expected ${expectedSha256}`);
  }

  // --- completeness: every variable must be assigned ---
  for (let v = 1; v <= numVars; v++) {
    if (!cert.assignment.has(v)) {
      return fail(`variable ${v} not assigned in certificate`);
    }
  }

  // --- satisfaction: every clause must contain a true literal ---
  for (let ci = 0; ci < clauses.length; ci++) {
    const c = clauses[ci];
    let sat = false;
    for (const lit of c) {
      const v = Math.abs(lit);
      const val = cert.assignment.get(v);
      if (val === undefined) {
        return fail(`clause ${ci + 1} uses variable ${v} not assigned in certificate`);
      }
      if (val === lit > 0) {
        sat = true;
        break;
      }
    }
    if (!sat) {
      const shown = c.join(' ');
      return fail(`clause ${ci + 1} unsatisfied by certificate: (${shown})`);
    }
  }

  return {
    ok: true,
    reason: `VERIFIED: all ${clauses.length} clauses satisfied by ${cert.assignment.size} assigned variables`,
    clausesChecked: clauses.length,
    varsAssigned: cert.assignment.size,
  };
}

function fail(reason: string): CheckResult {
  return { ok: false, reason, clausesChecked: 0, varsAssigned: 0 };
}
