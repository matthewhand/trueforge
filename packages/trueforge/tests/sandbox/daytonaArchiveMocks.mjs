import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import { mock } from 'node:test';

export const state = {};

export function resetMocks() {
  Object.assign(state, {
    clients: [],
    commands: [],
    uploads: [],
    archive: null,
    exists: false,
    constructorError: null,
    uploadError: null,
    networkCalls: 0,
  });
}

resetMocks();

function denyNetwork() {
  state.networkCalls += 1;
  throw new Error('Network access is forbidden in the archive compatibility fixture');
}

mock.method(net.Socket.prototype, 'connect', denyNetwork);
mock.method(http, 'request', denyNetwork);
mock.method(https, 'request', denyNetwork);
mock.method(globalThis, 'fetch', denyNetwork);

function ListObjectsV2Command(input) {
  this.input = input;
}

class S3Client {
  constructor(config) {
    state.clients.push(config);
  }

  async send(command) {
    assert.ok(command instanceof ListObjectsV2Command);
    state.commands.push(command.input);
    return { Contents: state.exists ? [{ Key: 'already-present' }] : [] };
  }
}

class Upload {
  constructor(options) {
    assert.ok(options.client instanceof S3Client);
    assert.ok(options.params.Body instanceof Readable);
    this.body = options.params.Body;
    state.uploads.push(options.params);
    if (state.constructorError) {
      throw state.constructorError;
    }
  }

  async done() {
    if (state.uploadError) {
      throw state.uploadError;
    }
    const chunks = [];
    let bytes = 0;
    for await (const chunk of this.body) {
      assert.ok(chunk instanceof Uint8Array);
      bytes += chunk.byteLength;
      assert.ok(bytes <= 131072, 'Fixture archive exceeded its bounded size');
      chunks.push(chunk);
    }
    state.archive = Buffer.concat(chunks);
  }
}

// Preloading installs mocks before either published SDK module is evaluated.
const sdkUrl = import.meta.resolve('@daytona/sdk');
mock.module(import.meta.resolve('@aws-sdk/client-s3', sdkUrl), {
  cache: false,
  namedExports: { S3Client, ListObjectsV2Command },
});
mock.module(import.meta.resolve('@aws-sdk/lib-storage', sdkUrl), {
  cache: false,
  namedExports: { Upload },
});
