import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (file: string) => fs.readFileSync(file, 'utf8');
const docs = ['README.md', 'TESTING.md', 'ARCHITECTURE.md', 'DEPLOYMENT.md', ...fs.readdirSync('docs').map((f) => `docs/${f}`)];
const { scripts } = JSON.parse(read('package.json'));

describe('BUG-08: documentation matches the repository', () => {
  it.each(docs)('DOC-01/02: every npm script named in %s exists', (file) => {
    const named = [...read(file).matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]);
    for (const name of named) expect(scripts, `npm run ${name}`).toHaveProperty([name]);
  });

  it('DOC-06: both agents support every documented setting', () => {
    const section = read('docs/REMOTE-AGENT.md').split('## Settings')[1].split('\n## ')[0];
    const settings = [...section.matchAll(/^\| (`[A-Z0-9_`, ]+) \|/gm)].flatMap((m) =>
      m[1].replace(/[` ]/g, '').split(',')
    );
    expect(settings).toContain('IP_MODE');
    for (const script of ['scripts/pulsedns-agent.sh', 'scripts/pulsedns-agent.py']) {
      for (const setting of settings) expect(read(script)).toContain(setting);
    }
  });

  it('CI runs the complete Vitest and Playwright suites', () => {
    const ci = read('.github/workflows/ci.yml');
    expect(ci).toContain('run: npm run test:unit');
    expect(ci).toContain('run: npm run test:e2e');
    for (const suite of ['ui', 'responsive', 'a11y', 'visual']) expect(ci).toContain(`run: npm run test:${suite}`);
    // Another browser version would draw differently from the baselines
    expect(ci).toContain(`mcr.microsoft.com/playwright:v${JSON.parse(read('node_modules/@playwright/test/package.json')).version}-noble`);
  });
});
