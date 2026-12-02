import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { URL } from 'node:url';
import { ObjectStorage as CjsStorage } from '../../node_modules/@daytona/sdk/cjs/ObjectStorage.js';
import { dynamicImport as loadCjs } from '../../node_modules/@daytona/sdk/cjs/utils/Import.js';
import { ObjectStorage as EsmStorage } from '../../node_modules/@daytona/sdk/esm/ObjectStorage.js';
import { dynamicImport as loadEsm } from '../../node_modules/@daytona/sdk/esm/utils/Import.js';
import { resetMocks, state } from './daytonaArchiveMocks.mjs';

const sdkUrl = import.meta.resolve('@daytona/sdk');
const tarMetadata = JSON.parse(await readFile(new URL(import.meta.resolve('tar/package.json', sdkUrl)), 'utf8'));
assert.equal(tarMetadata.version, '8.1.0');

beforeEach(resetMocks);
afterEach(() => assert.equal(state.networkCalls, 0));

async function createFixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'trueforge-daytona-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const context = join(root, 'context');
  await mkdir(join(context, 'nested'), { recursive: true });
  await writeFile(join(context, 'hello.txt'), 'hello fixture\n');
  await writeFile(join(context, 'nested', 'value.txt'), '42\n');
  return { root, context };
}

function storageFor(Storage) {
  return new Storage({
    endpointUrl: 'https://example.invalid',
    accessKeyId: 'fixture-only',
    secretAccessKey: 'fixture-only',
    bucketName: 'fixture-bucket',
    region: 'fixture-region',
  });
}

async function checkArchive({ loadTar, expected }) {
  assert.ok(state.archive?.byteLength > 0);
  const tar = await loadTar('tar');
  const files = new Map();
  for await (const entry of tar.entries(state.archive)) {
    assert.equal(isAbsolute(entry.path), false);
    const path = entry.path.replace(/^\.\//, '');
    if (entry.type === 'File') {
      files.set(path, await entry.text());
    } else {
      assert.equal(entry.type, 'Directory');
    }
  }
  assert.deepEqual([...files.entries()].sort(), Object.entries(expected).sort());
  assert.equal(state.clients.length, 1);
  assert.equal(state.commands.length, 1);
  assert.equal(state.uploads.length, 1);
  assert.equal(state.uploads[0].Bucket, 'fixture-bucket');
  assert.equal(state.uploads[0].Body.destroyed, true);
}

for (const { label, Storage, loadTar } of [
  { label: 'CJS', Storage: CjsStorage, loadTar: loadCjs },
  { label: 'ESM', Storage: EsmStorage, loadTar: loadEsm },
]) {
  test(label + ' uploads a named directory as a complete tar8 archive', { timeout: 10000 }, async t => {
    const fixture = await createFixture(t);
    const hash = await storageFor(Storage).upload(fixture.context, 'fixture-org', 'context');
    assert.match(hash, /^[a-f0-9]{32}$/);
    assert.equal(state.uploads[0].Key, 'fixture-org/' + hash + '/context.tar');
    await checkArchive({
      loadTar,
      expected: { 'context/hello.txt': 'hello fixture\n', 'context/nested/value.txt': '42\n' },
    });
  });

  test(label + ' supports the current-directory archive base', { timeout: 10000 }, async t => {
    const fixture = await createFixture(t);
    await storageFor(Storage).upload(fixture.context, 'fixture-org', '.');
    await checkArchive({ loadTar, expected: { 'hello.txt': 'hello fixture\n', 'nested/value.txt': '42\n' } });
  });

  test(label + ' uploads an individual file and preserves its hash', { timeout: 10000 }, async t => {
    const fixture = await createFixture(t);
    const hash = await storageFor(Storage).upload(join(fixture.context, 'hello.txt'), 'fixture-org', 'hello.txt');
    const expectedHash = createHash('md5').update('hello.txt').update('hello fixture\n').digest('hex');
    assert.equal(hash, expectedHash);
    await checkArchive({ loadTar, expected: { 'hello.txt': 'hello fixture\n' } });
  });

  test(label + ' skips an upload when its content already exists', { timeout: 10000 }, async t => {
    const fixture = await createFixture(t);
    const storage = storageFor(Storage);
    const first = await storage.upload(fixture.context, 'fixture-org', 'context');
    state.exists = true;
    const second = await storage.upload(fixture.context, 'fixture-org', 'context');
    assert.equal(second, first);
    assert.equal(state.commands.length, 2);
    assert.equal(state.uploads.length, 1);
  });

  test(label + ' rejects missing input before any remote operation', { timeout: 10000 }, async t => {
    const fixture = await createFixture(t);
    await assert.rejects(
      storageFor(Storage).upload(join(fixture.root, 'absent'), 'fixture-org', 'absent'),
      /Path does not exist/,
    );
    assert.equal(state.clients.length, 1);
    assert.equal(state.commands.length, 0);
    assert.equal(state.uploads.length, 0);
  });

  for (const failure of ['constructorError', 'uploadError']) {
    test(label + ' closes the source on ' + failure, { timeout: 10000 }, async t => {
      const fixture = await createFixture(t);
      const error = new Error('Synthetic upload failure');
      state[failure] = error;
      await assert.rejects(
        storageFor(Storage).upload(fixture.context, 'fixture-org', 'context'),
        caught => caught === error,
      );
      assert.equal(state.commands.length, 1);
      assert.equal(state.uploads.length, 1);
      assert.equal(state.uploads[0].Body.destroyed, true);
      assert.equal(state.archive, null);
    });
  }
}
