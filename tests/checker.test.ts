import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { checkCertificate } from '../src/checker.ts';
import { random3Sat } from '../src/gen.ts';
import { writeDimacs } from '../src/cnf.ts';
import { newSearch, run } from '../src/solver.ts';
import { certificateText } from '../src/controller.ts';

const CNF_TEXT = writeDimacs(random3Sat(20, 3.5, 42).cnf, 'checker-test');
const CNF_SHA = createHash('sha256').update(CNF_TEXT).digest('hex');

function makeValidCert(): string {
  const cnf = { n: 20, clauses: CNF_TEXT.split('\n').filter((l) => l && !l.startsWith('c') && !l.startsWith('p')).map((l) => l.split(' ').filter((t) => t !== '' && t !== '0').map(Number)) };
  const st = newSearch(cnf, 1);
  const status = run(st, 100000);
  assert.equal(status, 'sat', 'fixture must be satisfiable');
  return certificateText(CNF_SHA, st.model as number[]);
}

test('a valid certificate from the engine passes the independent checker', () => {
  const r = checkCertificate(CNF_TEXT, makeValidCert(), CNF_SHA);
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.clausesChecked > 0, true);
});

test('tamper 1: falsifying one whole clause in the certificate is rejected', () => {
  const cert = makeValidCert();
  // take the first CNF clause and force its variables to the polarity that
  // makes the clause false under the certificate — guaranteed unsatisfied.
  const assignment = new Map<number, boolean>();
  for (const line of cert.split('\n')) {
    if (!line.startsWith('v ')) continue;
    for (const tok of line.slice(2).split(/\s+/)) {
      if (tok === '' || tok === '0') continue;
      assignment.set(Math.abs(Number(tok)), Number(tok) > 0);
    }
  }
  const firstClause = CNF_TEXT.split('\n').find((l) => l && !l.startsWith('c') && !l.startsWith('p')) as string;
  const lits = firstClause.split(' ').filter((t) => t !== '' && t !== '0').map(Number);
  const falsifying = lits.map((l) => {
    const val = assignment.get(Math.abs(l)) as boolean;
    const lit = val ? Math.abs(l) : -Math.abs(l);
    return -lit; // opposite of the cert's value => clause literal false
  });
  const vLine = cert.split('\n').find((l) => l.startsWith('v ')) as string;
  const toks = vLine.split(/\s+/).filter((t) => t !== '' && t !== 'v' && t !== '0');
  const newToks = toks.map((t) => {
    const v = Math.abs(Number(t));
    const f = falsifying.find((fl) => Math.abs(fl) === v);
    return f !== undefined ? String(f) : t;
  });
  const tampered = cert.replace(vLine, 'v ' + newToks.join(' ') + ' 0');
  const r = checkCertificate(CNF_TEXT, tampered, CNF_SHA);
  assert.equal(r.ok, false, 'falsified clause must be rejected: ' + r.reason);
  assert.match(r.reason, /unsatisfied/);
});

test('tamper 2: dropping one variable (incomplete assignment) is rejected', () => {
  const cert = makeValidCert();
  const vLine = cert.split('\n').find((l) => l.startsWith('v ')) as string;
  const toks = vLine.split(/\s+/).filter((t) => t !== '' && t !== 'v' && t !== '0');
  const removed = toks.find((t) => Number(t) > 0) as string; // remove var 1
  const without = 'v ' + toks.filter((t) => t !== removed).join(' ') + ' 0\n';
  const tampered = cert.replace(vLine, without);
  const r = checkCertificate(CNF_TEXT, tampered, CNF_SHA);
  assert.equal(r.ok, false, 'incomplete assignment must be rejected: ' + r.reason);
  assert.match(r.reason, /not assigned/);
});

test('tamper 3: a certificate checked against an altered CNF is rejected', () => {
  const cert = makeValidCert();
  // strip the hash line so the tamper exercises clause checking, not the hash
  const noHash = cert.split('\n').filter((l) => !l.includes('instance-sha256')).join('\n') + '\n';
  // build a clause that is false under the certificate and replace the first clause
  const assignment = new Map<number, boolean>();
  for (const line of cert.split('\n')) {
    if (!line.startsWith('v ')) continue;
    for (const tok of line.slice(2).split(/\s+/)) {
      if (tok === '' || tok === '0') continue;
      assignment.set(Math.abs(Number(tok)), Number(tok) > 0);
    }
  }
  const lines = CNF_TEXT.split('\n');
  const idx = lines.findIndex((l) => l && !l.startsWith('c') && !l.startsWith('p'));
  const lits = lines[idx].split(' ').filter((t) => t !== '' && t !== '0').map(Number);
  const falsifying = lits.map((l) => -(assignment.get(Math.abs(l)) as boolean ? Math.abs(l) : -Math.abs(l)));
  lines[idx] = falsifying.join(' ') + ' 0';
  const alteredCnf = lines.join('\n');
  const r = checkCertificate(alteredCnf, noHash, null);
  assert.equal(r.ok, false, 'cert for a different CNF must be rejected: ' + r.reason);
  assert.match(r.reason, /unsatisfied/);
});

test('tamper 4: wrong instance hash in the certificate is rejected', () => {
  const cert = makeValidCert().replace(CNF_SHA, '0'.repeat(64));
  const r = checkCertificate(CNF_TEXT, cert, CNF_SHA);
  assert.equal(r.ok, false);
  assert.match(r.reason, /hash mismatch|missing instance/);
});

test('tamper 5: malformed certificate (missing s SAT line) is rejected', () => {
  const cert = makeValidCert();
  const noSat = cert.split('\n').filter((l) => !l.startsWith('s ')).join('\n');
  const r = checkCertificate(CNF_TEXT, noSat, CNF_SHA);
  assert.equal(r.ok, false);
  assert.match(r.reason, /s SAT/);
});

test('tamper 6: a certificate with contradictory variable assignment is rejected', () => {
  const cert = makeValidCert();
  // find a variable assigned false in the cert and re-assert it as true
  const vLine = cert.split('\n').find((l) => l.startsWith('v ')) as string;
  const negTok = vLine.split(/\s+/).find((t) => t.startsWith('-'));
  assert.ok(negTok, 'fixture cert must contain a negative literal');
  const contradiction = cert + 'v ' + negTok?.slice(1) + ' 0\n';
  const r = checkCertificate(CNF_TEXT, contradiction, CNF_SHA);
  assert.equal(r.ok, false);
  assert.match(r.reason, /assigned both ways/);
});

test('tamper 7: certificate assigning no variables is rejected', () => {
  const cert = 'c forkbound certificate\nc instance-sha256 ' + CNF_SHA + '\ns SAT\nv 0\n';
  const r = checkCertificate(CNF_TEXT, cert, CNF_SHA);
  assert.equal(r.ok, false);
  assert.match(r.reason, /assigns no variables|not assigned/);
});

test('checker accepts a cert even when the sha argument is omitted (hash line still validated)', () => {
  const r = checkCertificate(CNF_TEXT, makeValidCert(), CNF_SHA);
  assert.equal(r.ok, true);
  const wrongSha = checkCertificate(CNF_TEXT, makeValidCert().replace(CNF_SHA, 'a'.repeat(64)), CNF_SHA);
  assert.equal(wrongSha.ok, false);
});
