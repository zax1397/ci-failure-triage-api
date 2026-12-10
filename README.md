# CI Failure Triage API

A standalone Node.js and Express API that looks up a failed GitHub Actions run, identifies failed jobs and steps, and suggests where to start debugging. It supports public repositories.

## Run locally

Use Node.js 22 or newer.

```sh
npm ci
npm start
```

The server listens on `127.0.0.1:3000`. For optional AI summaries, copy `.env.example` to `.env` and set
`GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey).
The default model is `gemini-3.1-flash-lite`. Restart the server after changes.
The OpenAI integration is also available through `OPENAI_API_KEY`.
Gemini takes precedence when both keys are set. Keep credentials in your local
`.env`.

## Analyze a failed run

```sh
curl -sS http://127.0.0.1:3000/api/v1/analyses \
  -H 'Content-Type: application/json' \
  -d '{"repository":"zax1397/ci-failure-triage-api","runId":"48660178764"}'
```

Use an Actions run ID as a string. If the example run has been removed, replace it with the last segment of any public failed run's URL. The response includes the run URL, failed jobs and their failed steps, and an analysis with a summary, suggested next action, and source.

The default source is `workflow_metadata`. Successful AI calls report `gemini` or `openai` as the source. The AI sees a bounded set of public job and step names. Detailed logs are excluded, so inspect the linked run to confirm the failure cause. If the provider is unavailable, the API returns the metadata summary.

Invalid requests return 400, missing runs return 404, and runs without a completed failure return 422. GitHub limits unauthenticated requests. The API reads up to 300 jobs per run and reports `jobsTruncated` when more are available.

## Analyze the latest failed run

Send just a public repository name. The API looks for its newest failed run
and returns the same response shape as the explicit run-ID endpoint.

```sh
curl -sS http://127.0.0.1:3000/api/v1/analyses/latest \
  -H 'Content-Type: application/json' \
  -d '{"repository":"zax1397/ci-failure-triage-api"}'
```

A repository with no failed runs returns HTTP 404 and
`{"error":"No failed workflow runs found."}`.

The example uses a deliberate failure on the demo branch. Both endpoints
returned the following excerpt from the live response:

```json
{
  "runId": "48660178764",
  "failedJobs": [
    {
      "name": "Controlled CI failure",
      "url": "https://github.com/zax1397/ci-failure-triage-api/actions/runs/48660178764/job/149558666810",
      "steps": ["Intentionally fail the demo check"]
    }
  ],
  "analysis": {
    "source": "workflow_metadata",
    "summary": "A failure was reported in Controlled CI failure.",
    "nextAction": "Open the job and inspect the logs for \"Intentionally fail the demo check\"."
  }
}
```

## Test

```sh
npm test
```

The HTTP tests use mocked GitHub, Gemini, and OpenAI responses. No credentials are required.
