# TraceGate

TraceGate tests an agent through its HTTP endpoint. A **checkpoint** holds a URL, method, JSON body, timeout and rules. A **run** records a single request, the response, the timing trace and a verdict for each rule. Change a checkpoint without rewriting its past runs.

## Upgrade an existing copy

Stop the old server first. Back up your project, including `.env` and the hidden `.data` directory. Extract this release into a separate folder. If you use local PostgreSQL, copy your old `.data` directory into the new project root **before** starting it. Keep the original untouched. For Neon, reuse your existing `.env` connection settings. Use the same browser profile and exact address as before, including the port. At startup TraceGate adds any missing tables for connections, suites and reports. Keep the same database and workspace key to see your existing checkpoints, suites and history. Suites that used the older project-specific sign-in open with manual bearer authentication. Create a connection for the same endpoint, open the suite's **Settings**, choose that connection and save.

## Start on Windows

Install Node.js 22.13+ (Node 24 also works), npm and Python 3.11 or newer. Python uses only its standard library. Extract the ZIP, open the folder containing `package.json` in VS Code and run these commands in PowerShell.

```powershell
npm ci
npm run dev
```

Open [http://127.0.0.1:4100](http://127.0.0.1:4100). Keep that terminal open. Press Ctrl+C to stop the dashboard and sample agent. The same commands work on Linux and macOS. If PowerShell blocks npm.ps1, run `npm.cmd ci` and `npm.cmd run dev`.

The first launch can take a few seconds while the local PostgreSQL database starts. No paid API or model key is needed. You can configure Neon before launching if you want your first run saved there.

## Run a test suite

1. Open **Test suites**. Choose **Orbit Transit** for four offline cases, **Chat endpoint** for three editable chat cases, or **Custom suite** for your own JSON POST route. Once you have saved a suite, use **New suite** to access the starters again. **From console** copies the current POST body, checks and any selected connection reference. Manual tokens stay in the console.
2. Review the name, endpoint, authentication method and timeout. For the chat template, enter the prompt field your API reads and the response path containing its answer. For example, if the agent expects `{"prompt":"Hello"}` and replies with `{"data":{"result":"Hi"}}`, set **Prompt field** to `prompt` and **Answer JSON path** to `data.result`. Leave the answer path blank for a plain text reply. Select **Create suite**. The app saves the suite in your browser's workspace in PostgreSQL. Creation sends no requests to the agent.
3. Use **Add case** or the pencil icon. Edit the prompt, or supply the complete JSON body for a different schema. Select **Edit checks** to specify your expected output. All checks must pass. Save each case.
4. Use **Run all** to execute sequentially, or select the play icon beside one case. Requests share the same target account. Earlier cases can affect later cases on stateful agents. Use a dedicated test account. If a request returns 401 or 403, remaining cases are skipped.
5. Select a result to see the response, expected and actual checks and timing. Under **Run reports**, click a past run to inspect its snapshot or **Export JSON**. Changing a case creates a new suite version. Deleting a whole suite also deletes its reports. Console runs have a separate history.

Each workspace supports 30 suites, 20 cases per suite and 12 checks per case. The latest 20 reports per suite are kept in `tg_reports`. Suite definitions live in `tg_suites`. One suite runs at a time per workspace. Keep the page open for the entire run. If the browser disconnects, pending requests are skipped when the server detects it. The server sends progress as newline-delimited JSON. Make sure any reverse proxy allows long responses and disables buffering for this route.

## Connect a project

Create a separate connection for each protected endpoint you test. Public APIs work with **No authentication**. Only give credentials to a TraceGate server you trust. Use a test account on your own service.

1. Open **Connections → New connection**. Name it and enter the full agent URL, such as `http://localhost:8000/chat` or `https://agent.example.com/api/chat`. Use the endpoint you will test, even if the login route is different.
2. Choose the method your API accepts and configure the fields below. **Save connection** stores the settings in your workspace. It does not sign you in.
3. Choose **Connect**, check the destination and enter the test credentials. Direct tokens, API keys and Basic credentials are checked by your agent when you send the first request. For a login flow, TraceGate sends a JSON POST to your configured login path.
4. Choose **Open console**. Adapt the body and checks to the API, then click **Run test**. To use the same sign-in in a suite, enter the same endpoint and select the connection under **Authentication**. You can also create a connection from the console or suite editor.
5. Use **Disconnect** when finished. A reload, server restart, credential rejection, expiry or change to the connection settings requires a new connection session.

| Method | Configuration |
| --- | --- |
| Bearer token | Enter an access token with or without the Bearer prefix. TraceGate sends it in the Authorization header. |
| API key | Enter the header your project expects, such as `X-Project-Key`. Supply the key only when you connect. |
| HTTP Basic | Enter the test username and password when you connect. |
| JSON sign-in | Set the login path, user and password field names, and the token response path such as `data.access_token`. The returned token authorizes the agent request as a bearer token. |
| JSON sign-in + OTP | Also set the challenge response path, verification path, challenge request field and code field. Enter your code when prompted. |
| Session cookie | Set a login path, user and password fields and one cookie name. The login response must issue a matching cookie via `Set-Cookie` that is valid for the agent URL. |

For example, a service might accept **POST** `/api/login` with `email` and `password`, return a string at `challenge`, and accept **POST** `/api/verify` with `challenge` and `code`. For that contract, choose **JSON sign-in + OTP** and use `token` as the token response path if verification returns `{"token":"…"}`. Use your project's own routes and field names. These login and verification paths must be on the same origin as the agent. The verification attempt expires in five minutes.

TraceGate cannot infer credentials from a URL or inherit a browser's logged-in session. If your API requires an external identity provider or interactive OAuth flow, supply an authorized bearer token from that provider if your agent accepts one. Browser redirect flows, multi-cookie logins and automatic token refresh are unsupported. For a 401, verify the method, field mapping and credential expiry. For a 403, also review account permissions. TraceGate stops the remaining tests if access is denied.

Each workspace can save up to 50 connection settings in `tg_connections`. Credentials entered in **Connect** stay out of the saved settings and reports. The server holds session credentials in memory for up to one hour. Your tab holds a temporary reference. The same connection can only authorize requests in its original workspace at the exact configured agent URL. Choose a separate connection when switching paths or projects. Disconnecting TraceGate clears its session and does not revoke your credentials with the provider.

### Streamed replies

For finite NDJSON or SSE responses, TraceGate waits for completion and combines recognized text fragments into `answer`. Examples include `delta`, `choices.0.delta.content`, `message.content`, `response` and `text`. It collects recognized tool names in `tools` and exposes the last `tool` and a `done` value when provided. Streams with no recognized text or tool field appear under `events`. Checks use the assembled JSON in **Response**. Use **Raw** to review the original events. Long-lived streams, live token-by-token rendering and WebSockets are unsupported.

## Try the example

The first visit in a new local browser workspace runs **Orbit Transit**, a Python agent that looks up departures from a small fictional timetable. It answers using the supplied lookup function. It does not use a language model.

1. Click **Run test**. The default request asks for the next train to Harbor. Expect HTTP 200, at most 2,000 ms, `answer` containing `09:15`, and `tool` equal to `lookup_departure`.
2. Replace Harbor with Airport in the JSON body. Run again. The agent answers with 09:30. The request succeeds but the answer check fails. Select that check for the actual value.
3. Choose **Edit checks**, change 09:15 to 09:30 and apply. Run again, then select **Save** to keep the change.
4. Inspect **Trace** to see resolution, connection, time waiting for the first response headers and body transfer. Use **Run history** to filter, export JSON, open a copy or delete a run.
5. Choose **Quick guide → Load example** to reopen the original request as a draft.

The sample accepts `POST http://localhost:8765/chat` and `GET http://localhost:8765/health`. Harbor, Airport and University are the available destinations. The lookup includes a short simulated delay. All displayed timings are measured.

## Test your own agent

1. Click **New checkpoint**, name it and open it in the console.
2. Choose a target and paste the full API endpoint. A website's home page usually returns HTML. Use the route your agent accepts.
3. Choose POST and supply the exact JSON your agent expects. For a health route, choose GET. A simple example is `{"message":"Hello!"}`.
4. Click **No auth** or **Choose connection** to select a saved connection, enter a temporary bearer token or X-API-Key, or change the timeout.
5. Edit the checks, click **Run test** or press Ctrl/⌘+Enter. Save to reuse the checkpoint. Running also works without saving.

| Target | URL format | What happens |
| --- | --- | --- |
| Localhost | `http://localhost:8000/chat` | The local Python process connects to loopback. Explicit ports 1024–65535 are accepted. Use 127.0.0.1 for IPv4 or [::1] for IPv6. |
| Live URL | `https://agent.example.com/api/chat` | Replace the placeholder with your own public HTTPS endpoint. The Python process uses port 443 and checks the server certificate. |

Run TraceGate directly on your computer to test **both** types. A hosted instance runs in a different network and disables loopback checks. For an agent running in a container, publish its port to the loopback interface of the computer running TraceGate. The agent does not need browser CORS support.

### Response checks

All checks must pass. A failed assertion means TraceGate received a response. An error means it could not evaluate a complete response. An invalid target or malformed request may be rejected before a run starts.

| Check | Interpretation |
| --- | --- |
| HTTP status | Exact status code, for example 200 |
| Response time | Total network time in milliseconds, up to and including the configured limit |
| Valid JSON | Response parses as JSON |
| Contains / Does not contain | Case-insensitive text match |
| Equals | Exact text, case-sensitive. Numbers and booleans use their JSON spelling. |
| Field exists | A field is present, including a field set to null |

For text comparisons, leave the path blank for the whole response, assembled first for NDJSON or SSE. Use dot-separated paths for JSON fields, such as `answer`, `tool` or `choices.0.message.content`. A missing path fails the check, including a negative check. Dots in field names and wildcards are unsupported. A tool check tests what an agent reports in its response. TraceGate cannot observe hidden calls.

## Connect to Neon PostgreSQL

1. Create or choose a project in [Neon](https://console.neon.tech/). Copy the PostgreSQL connection string for your database and role. A pooled connection is suitable.
2. From the project root, run `Copy-Item .env.example .env` once. If you already have a .env, edit it directly. On macOS/Linux use `cp .env.example .env`.
3. Set the server-side variable in the root .env file.

```dotenv
DATABASE_URL=postgresql://USER:PASSWORD@YOUR-HOST.neon.tech/neondb?sslmode=require
```

4. Restart the app. The sidebar should show **PostgreSQL · Neon**. The role needs permission to create tables and indexes on first startup. TraceGate creates its schema automatically. It stops on a database connection error so a broken Neon configuration is visible.
5. To verify a saved run in the Neon SQL editor, query the recent results.

```sql
SELECT spec->>'name' AS checkpoint, outcome, status, elapsed, passed, total, created_at
FROM tg_runs
ORDER BY created_at DESC
LIMIT 10;
```

With an empty DATABASE_URL the app runs PGlite, embedded PostgreSQL, in `.data/postgres/`. The two databases are independent. Changing the connection string does not migrate existing data. Avoid using local disk storage on an ephemeral deployment. Never commit credentials, .env or .data.

## How the components fit together

| Component | Responsibility |
| --- | --- |
| React + Vite in `web/` | Console, JSON editor, assertions, history and JSON export |
| Node.js + Express in `server/` | Validates specs, scopes workspaces, starts Python jobs and serves the UI |
| Python in `python/runner.py` | Sends one bounded request per job and evaluates the response |
| PostgreSQL in `server/schema.sql` | Stores workspaces, connection settings, versioned checkpoints and suites, run snapshots and reports |
| Python in `python/example.py` | Provides the bundled test agent on loopback |

The browser calls Express on the same origin. Express passes a validated job to a short-lived Python process on standard input, receives the result on standard output, then writes the snapshot to PostgreSQL. No separate Python server is needed for checking your own agents.

## Operational notes

- Test only endpoints you control. Each run sends a real request, which may incur API charges or trigger business actions. Use a test environment for agents that change data.
- The console supports JSON POST and GET. Suites use POST. Return UTF-8 JSON, plain text or finite NDJSON or SSE. Query strings, redirects and compressed bodies are unsupported.
- Live checks require a public address. The runner validates DNS answers and connects to the selected IP while preserving the hostname for TLS. Set `LIVE_HOSTS` to a comma-separated list of exact allowed hostnames to restrict destinations.
- Manually entered tokens stay in tab memory and go to the runner separately from stored specs. Changing the target clears manual credentials. Saved connections use temporary server sessions. The runner masks literal token echoes, but transformed or unrelated secrets may remain. Request bodies, expected values and responses are stored. Use synthetic test data.
- A browser-local random key identifies your workspace. Changing browsers, changing origin (including localhost vs 127.0.0.1), private browsing or clearing site data can change the workspace. There is no account recovery. Export any runs you need to keep.
- A workspace keeps 50 checkpoints and the latest 100 runs. An individual run can be deleted from its details. Deleting a checkpoint leaves older runs in history. Limits include 12 rules, 16,384 request characters, a 128 KiB response, 500–60,000 ms timeout and 30 manual runs per minute per source IP. Trace timings omit Python startup and the database write.

## Run and maintain

| Command | Purpose |
| --- | --- |
| `npm run dev` | Run Express, Vite live reload and the local sample together |
| `npm test` | Exercise the API, a temporary in-memory PostgreSQL instance, Python requests, assertions and URL rules |
| `npm run build` | Compile React into web/dist |
| `npm start` | Serve a compiled build and the API together |
| `npm run example` | Start only the sample agent when the automatic sample is disabled |

The tests use local fixtures. No account, real email or OTP is required. The HTTPS integration test creates a temporary test certificate with OpenSSL. If OpenSSL is missing, only that test is skipped. The test directs its socket to a controlled local TLS server. To run the API suite against a different PostgreSQL server, set `TEST_DATABASE_URL` to a **dedicated empty disposable test database** with TLS. Never use your production database for tests.

### Optional private hosting

Build from the included Dockerfile on a host with an HTTPS reverse proxy. It builds the React client, then runs Node and Python in one container. Supply these runtime variables through the host's secret settings.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | Full Neon connection string |
| `ACCESS_KEY` | A private random value with at least 32 characters, used to unlock the dashboard |
| `PUBLIC_ORIGIN` | Exact HTTPS origin with no trailing slash, for example `https://tracegate.example.com` |
| `LIVE_HOSTS` | Allowed agent hostnames, separated by commas, without scheme or path |
| `PORT` | HTTP port, default 4100 |
| `HOST` | Set to `0.0.0.0` by the Dockerfile |

Use `GET /health` for a startup check. Restrict inbound access and outbound destinations at the hosting layer. The deployment key is a shared gate for private testing. There is no public signup, billing or user management. A hosted installation only runs live checks. The sample and local mode run on a developer machine.

### Troubleshooting

- **Python not found** — Set `PYTHON` in .env to an absolute interpreter path. On Windows, try `py -3 --version` first.
- **Address in use** — Change `PORT` or `EXAMPLE_PORT` in .env and restart. Update the URL of any previously saved sample. Use `START_EXAMPLE=false` to launch without the sample.
- **No HTTP response** — Check the agent's actual route, port and process. For the sample, open [the health route](http://localhost:8765/health) while the server runs.
- **HTTP 401 or 403** — Check the selected authentication type and enter a valid agent token. The dashboard access key and agent token serve different purposes.
- **Timeout on a sleeping live service** — Increase the timeout under request settings. The response time check is a separate performance target.
- **No history after switching databases** — Use the previous connection and browser origin to access those records.

