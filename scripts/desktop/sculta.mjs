import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isolated, repo, run, until } from './common.mjs';

// Only download into the disposable runner. Never bundle this CLI in application packages.
export function scultaFixture() {
  const root = isolated(), windows = process.platform === 'win32';
  const archive = windows ? 'sculta-windows-x86_64.zip' : 'sculta-linux-x86_64-musl.tar.gz';
  const sha = windows ? 'e3219806d314595138a8cba5ab9cbee6c8dc3f2d212ceaa5bbff75808eb30eea'
    : '6372c368ff2fd2c5525d400ef1746ea8765617c0c0f701809933027d6d107f29';
  const dir = path.join(root, 'sculta cli'), file = path.join(dir, archive);
  const exe = windows ? 'sculta.exe' : 'sculta';
  fs.mkdirSync(dir, { recursive: true });
  run('curl', ['-fsSL', '--retry', '3', '--max-time', '90', '-o', file,
    'https://github.com/wrong-nebula/sculta/releases/download/v0.4.7/' + archive]);
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'), sha);
  run('tar', ['-xf', file, '-C', dir, exe]);
  const source = fs.readFileSync(path.join(repo, 'examples/bracket.sculta'), 'utf8').replaceAll('\r\n', '\n');
  assert.match(source, /box\(120,/);
  return { dir, cli: path.join(dir, exe), source };
}

export function modelFile(fixture, label) {
  const file = path.join(isolated(), 'files with spaces', label + ' 모델.sculta');
  fs.writeFileSync(file, fixture.source);
  return file;
}

export async function verifyExports(file, save) {
  for (const ext of ['glb', 'stl', 'step']) {
    const out = file.replace(/\.sculta$/, '.' + ext);
    assert(!fs.existsSync(out), 'Export needs a fresh destination');
    await save(ext.toUpperCase());
    await until(() => fs.existsSync(out), 'Sculta native ' + ext + ' export');
    verifyModel(out, ext);
  }
}

function verifyModel(out, ext) {
  const data = fs.readFileSync(out);
  if (ext === 'stl') {
    const count = data.readUInt32LE(80);
    assert.equal(data.length, 84 + count * 50);
    let min = Infinity, max = -Infinity;
    for (let i = 0; i < count; i++) {
      for (const offset of [12, 24, 36]) {
        const x = data.readFloatLE(84 + i * 50 + offset);
        min = Math.min(min, x);
        max = Math.max(max, x);
      }
    }
    assert.deepEqual([min, max], [-75, 75]);
    return;
  }
  if (ext === 'step') {
    const step = data.toString('ascii');
    assert.match(step, /^ISO-10303-21;/);
    assert.match(step, /END-ISO-10303-21;\s*$/);
    assert(step.includes('SI_UNIT(.MILLI.,.METRE.)'));
    for (const part of ['base', 'support']) assert(step.includes("MANIFOLD_SOLID_BREP('" + part + "',"));
    const xs = Array.from(step.matchAll(/CARTESIAN_POINT\('',\(([^,]+),/g), m => Number(m[1]));
    assert.deepEqual([Math.min(...xs), Math.max(...xs)], [-75, 75]);
    return;
  }
  assert.equal(data.toString('ascii', 0, 4), 'glTF');
  assert.equal(data.readUInt32LE(8), data.length);
  const gltf = JSON.parse(data.toString('utf8', 20, 20 + data.readUInt32LE(12)));
  const base = gltf.nodes.find(node => node.name === 'base');
  assert(gltf.nodes.some(node => node.name === 'support'));
  const position = gltf.accessors[gltf.meshes[base.mesh].primitives[0].attributes.POSITION];
  assert(Math.abs(position.max[0] - position.min[0] - 0.15) < 1e-6, 'Edited width must be 150 mm in GLB metres');
}
