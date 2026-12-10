import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { createApp } from './server.js';

const input = { repository: 'example/project', runId: '123' };
const run = { status: 'completed', conclusion: 'failure', html_url: 'https://github.com/example/project/actions/runs/123' };
const jobs = { total_count: 1, jobs: [{ name: 'Build', conclusion: 'failure', steps: [
  { name: 'Checkout', conclusion: 'success' },
  { name: 'Compile', conclusion: 'failure' },
] }] };

async function request(t, fetcher, body = input, env = {}, suffix = '') {
  const server = createApp({ fetcher, env }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/v1/analyses' + suffix, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test('returns failed steps and a summary without an AI key', async t => {
  const result = await request(t, async url => Response.json(url.includes('/jobs?') ? jobs : run));
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.failedJobs[0].steps, ['Compile']);
  assert.equal(result.body.analysis.source, 'workflow_metadata');
});

test('returns an AI summary when configured', async t => {
  const result = await request(t, async (url, options) => {
    if (url.startsWith('https://api.openai.com/')) {
      assert.equal(options.headers.Authorization, 'Bearer test-key');
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        summary: 'Build failed during Compile.', nextAction: 'Open the Compile step log.',
      }) } }] });
    }
    return Response.json(url.includes('/jobs?') ? jobs : run);
  }, input, { OPENAI_API_KEY: 'test-key' });
  assert.equal(result.status, 200);
  assert.equal(result.body.analysis.source, 'openai');
});

test('rejects invalid repository inputs before requesting upstream data', async t => {
  const result = await request(t, async () => assert.fail('Unexpected upstream request'), { ...input, repository: 'example/..' });
  assert.equal(result.status, 400);
});

test('rejects successful runs', async t => {
  const result = await request(t, async () => Response.json({ ...run, conclusion: 'success' }));
  assert.equal(result.status, 422);
});

test('maps a missing GitHub run to a 404', async t => {
  const result = await request(t, async () => new Response(null, { status: 404 }));
  assert.equal(result.status, 404);
});

test('keeps the metadata summary when the AI provider errors', async t => {
  const result = await request(t, async url => url.startsWith('https://api.openai.com/')
    ? new Response(null, { status: 503 })
    : Response.json(url.includes('/jobs?') ? jobs : run), input, { OPENAI_API_KEY: 'test-key' });
  assert.equal(result.status, 200);
  assert.equal(result.body.analysis.source, 'workflow_metadata');
});

test('analyzes the latest failed run without requiring an ID', async t => {
  const result = await request(t, async url => {
    if (url.endsWith('/runs?status=failure&per_page=1')) {
      return Response.json({ workflow_runs: [{ ...run, id: 123 }] });
    }
    assert.match(url, /runs\/123\/jobs\?/);
    return Response.json(jobs);
  }, { repository: input.repository }, {}, '/latest');
  assert.equal(result.status, 200);
  assert.equal(result.body.runId, '123');
  assert.deepEqual(result.body.failedJobs[0].steps, ['Compile']);
});

test('returns 404 when no failed workflow runs exist', async t => {
  const result = await request(t, async () => Response.json({ workflow_runs: [] }),
    { repository: input.repository }, {}, '/latest');
  assert.equal(result.status, 404);
  assert.equal(result.body.error, 'No failed workflow runs found.');
});

test('uses Gemini when both keys are configured', async t => {
  const result = await request(t, async (url, options) => {
    if (url.startsWith('https://generativelanguage.googleapis.com/')) {
      assert.match(url, /gemini-3\.1-flash-lite:generateContent$/);
      assert.equal(options.headers['x-goog-api-key'], 'gemini-test-key');
      assert.equal(options.headers.Authorization, undefined);
      const prompt = JSON.parse(options.body);
      assert.match(prompt.contents[0].parts[0].text, /Compile/);
      return Response.json({ candidates: [{ content: { parts: [
        { text: '{"summary":"Compile failed.","nextAction":"Inspect the compile log."}' },
      ] } }] });
    }
    assert.ok(url.startsWith('https://api.github.com/'));
    return Response.json(url.includes('/jobs?') ? jobs : run);
  }, input, { GEMINI_API_KEY: 'gemini-test-key', OPENAI_API_KEY: 'unused-test-key' });
  assert.equal(result.status, 200);
  assert.equal(result.body.analysis.source, 'gemini');
});

test('falls back to metadata when Gemini rate limits the request', async t => {
  const result = await request(t, async url => url.startsWith('https://generativelanguage.googleapis.com/')
    ? new Response(null, { status: 429 })
    : Response.json(url.includes('/jobs?') ? jobs : run), input, { GEMINI_API_KEY: 'gemini-test-key' });
  assert.equal(result.status, 200);
  assert.equal(result.body.analysis.source, 'workflow_metadata');
});
