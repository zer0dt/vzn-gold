#!/usr/bin/env node
/**
 * Compile Rúnar `.runar.ts` contracts in `src/contracts/` into `artifacts/<Name>.json`.
 *
 * Requires `icellan/runar` >= 1.0.0-rc.1 (pre-1.0 releases such as 0.4.6 lack the
 * BUG-100 OP_PUSH_TX preimage binding fix, R-010 `_codePart` authentication, W1 unsigned
 * `extractSequence`, and `@sighash` directives and are refused).
 *
 * Usage:
 *   RUNAR_REPO=/path/to/icellan/runar node scripts/compile-runar.mjs
 *   # or once runar-compiler >= 1.0.0 is published & installed:
 *   node scripts/compile-runar.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const DEFAULT_SOURCE = path.join(ROOT, 'src/contracts/LockLikeMint1ColorParallelRunar.runar.ts');
const ARTIFACTS_DIR = path.join(ROOT, 'artifacts');

async function loadRunarCompiler() {
  if (process.env.RUNAR_REPO) {
    const compilerEntry = path.resolve(
      process.env.RUNAR_REPO,
      'packages/runar-compiler/dist/index.js',
    );
    if (!fs.existsSync(compilerEntry)) {
      throw new Error(
        `RUNAR_REPO compiler build not found at ${compilerEntry}. Build it with:\n` +
          `  cd ${process.env.RUNAR_REPO} && pnpm install && pnpm --filter runar-compiler... build`,
      );
    }
    return import(pathToFileURL(compilerEntry).href);
  }

  try {
    return await import('runar-compiler');
  } catch (err) {
    throw new Error(
      'runar-compiler is not installed. Clone https://github.com/icellan/runar, build packages/runar-compiler, ' +
        'and run:\n  RUNAR_REPO=/path/to/runar node scripts/compile-runar.mjs',
      { cause: err },
    );
  }
}

async function main() {
  const sourcePath = path.resolve(process.argv[2] ?? DEFAULT_SOURCE);
  const fileName = path.basename(sourcePath);
  const source = fs.readFileSync(sourcePath, 'utf8');

  const compiler = await loadRunarCompiler();
  const result = compiler.compile(source, { fileName });

  if (!result.success || !result.artifact) {
    console.error('Rúnar compilation failed:');
    for (const d of result.diagnostics ?? []) {
      console.error(`  [${d.severity}] ${d.message}`);
    }
    process.exit(1);
  }

  const version = String(result.artifact.compilerVersion ?? '');
  if (version.startsWith('0.')) {
    throw new Error(
      `Refusing pre-1.0 runar-compiler (${version}): requires icellan/runar >= 1.0.0-rc.1 ` +
        '(with BUG-100 OP_PUSH_TX binding, R-010 _codePart authentication, W1 unsigned sequence, and @sighash).',
    );
  }

  const warnings = (result.diagnostics ?? []).filter((d) => d.severity === 'warning');
  if (warnings.length > 0) {
    console.warn('Rúnar compiler warnings:');
    for (const w of warnings) console.warn(`  [warning] ${w.message}`);
  }

  const { sourceMap: _sourceMap, anf: _anf, ...slimArtifact } = result.artifact;
  const outPath = path.join(ARTIFACTS_DIR, `${slimArtifact.contractName}.json`);
  const json = `${JSON.stringify(
    slimArtifact,
    (_, v) => (typeof v === 'bigint' ? `${v.toString()}n` : v),
    2,
  )}\n`;

  fs.mkdirSync(ARTIFACTS_DIR, { recursive: true });
  fs.writeFileSync(outPath, json, 'utf8');

  console.log(
    `Compiled ${fileName} -> ${path.relative(ROOT, outPath)} ` +
      `(${slimArtifact.script.length / 2} script bytes, compiler ${version})`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
