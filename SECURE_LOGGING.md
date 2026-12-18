# H1 remediation and deployment evidence

Scope is the H1 finding in PROJECT_AUDIT.md, based on dev fd6a85c. This is local engineering evidence. Production rollout and collection controls remain open.

## Cause and observations

Registration inserts a unique email through Prisma. PostgreSQL emits its own error before Prisma returns P2002 and the service converts the conflict to HTTP 409. An API exception handler cannot redact an entry that the database already emitted. Prisma's CLI configuration selects the schema, migrations and database URL. It does not set server logging policy.

The following observations used disposable PostgreSQL 17 containers on loopback, synthetic accounts and a fresh marker for each run. No development records or real notification providers were used.

| Check | Before | After |
| --- | --- | --- |
| First registration, then duplicate | HTTP 201, 409 | HTTP 201, 409 |
| Duplicate email in database output | One marker hit in DETAIL, SQL statement also logged | Zero duplicate-email marker hits, severity and SQLSTATE 23505 retained |
| Application output | No marker hit for the duplicate | No protected values in the captured probe, including session token, phone and record IDs |
| Foreign key failure | Not measured | SQLSTATE 23503, structured P2003 diagnostic and generic HTTP 500 |
| Malformed JSON and invalid login | Not measured | HTTP 400 and 401 with INVALID_JSON and INVALID_CREDENTIALS |
| Internal exception and interrupted response | Untrusted error name or default Express handler could disclose details | INTERNAL_ERROR or RESPONSE_INTERRUPTED, no exception or stack |
| Simulated provider and worker failures | Callback logs included a request record ID | CALLBACK_SEND_FAILED and CALLBACK_RETRY share a generated ID. CALLBACK_QUEUE_FAILED remains visible |
| Invalid bound integer and UUID conversions | Not measured | **Residual exposure confirmed.** Both PostgreSQL 17 primary messages included the dedicated synthetic value with SQLSTATE 22P02. |

The constraint-case pass does not establish a leak-free database log. The conversion probe uses an independent synthetic marker and prints only a count. The value appeared in two of two primary errors even with terse verbosity, disabled parameter logging and no statement text. The application output did not contain it. These were direct parameterized database probes, not evidence of an externally reachable patient-data leak.

Sanitized example shapes, with all data and identifiers removed:

    Before   ERROR  duplicate key value violates unique constraint [constraint]
             DETAIL  Key (email)=([removed]) already exists
             STATEMENT  [removed]
    After    [time] [pid] 23505 ERROR  duplicate key value violates unique constraint [constraint]
             {"timestamp":"[time]","severity":"warn","event":"api","code":"EMAIL_IN_USE","status":409,"correlationId":"[generated UUID]"}

## Boundaries

- The API generates X-Request-ID and keeps it in a private weak map keyed by the response. A supplied UUID cannot select the logged ID. Keep it with the response when diagnosing an incident. Worker attempt IDs are independent of user, patient, order and callback IDs. They do not establish distributed tracing across a queue or PostgreSQL.
- The logger accepts only primitive event names, levels and codes from fixed lists, bounded numeric fields, channel names and generated UUIDs. It ignores inherited fields, proxies and accessor properties. Unknown codes become a generic rejection or failure. Never pass request bodies, raw paths, cookies, headers, credentials, account links, medical data, provider responses, exceptions or stacks to a sink. HttpError messages are intended for the caller and must be authored by the application. Never populate them from a caught message.
- Prisma query and error event output is off. Pool and connection failures emit fixed diagnostics. The backend refuses to start with nonempty DEBUG, NODE_DEBUG or NODE_DEBUG_NATIVE, even for unrelated namespaces. Remove these from the launcher and environment before rollout. This guard cannot prevent preloaded agents, runtime debug activation, native startup diagnostics or separate command-line tools from writing independently. Disable SDK tracing and query instrumentation at deployment. Do not suppress Node or PostgreSQL driver warnings. Review them separately.
- Fatal exceptions and unhandled rejections attempt a synchronous, fixed-field stderr write and exit 1 immediately. In-flight work and buffered output can be lost. Do not attempt asynchronous recovery in a corrupted process. Configure restart backoff, reconciliation and alerts. Normal SIGTERM and SIGINT use the existing server close, queue drain and Prisma disconnect path. The test exercised SIGTERM, not a forced kill or busy production shutdown. CLI scripts print fixed guidance or aggregate counts. The existing development-only mock account link command deliberately returns a secret to its operator. Use only in a private local terminal with synthetic data. Never send its output, command history or arguments to CI, shared terminals, support tickets or log collectors.
- Callback delivery decisions, notification approvals, database schema and access rules are unchanged. Only mocked transports were exercised in the logging probe. The separately launched legacy SQLite service uses fixed failure messages instead of printing request IDs or driver codes. It does not use the Express logger.

## Reproduce

Run from the repository root after installing the locked dependencies. Use a disposable build environment with no live credentials. Build the backend with `npm run backend:build`, then run `npm run backend:test:secure-logging`. Docker with Compose, PostgreSQL 17 and a POSIX host are required. This test starts a uniquely named container on a random loopback port, applies the Compose service command to the image, migrates an empty RAM-backed database and deletes the container on exit. It does not start the regular Compose stack. Use the normal isolated test procedure for the other 16 suites.

The test uses Docker attachment with the log driver disabled for this disposable container only. It captures the API and PostgreSQL streams in memory. It ignores inherited database URLs, runs from a temporary directory without development dotenv files and verifies the random published port and probe database before loading Prisma. The application and constraint checks reject sensitive markers. The separate conversion probe measures the exposure described above. The suite also exercises graceful termination, fatal output, unsafe debug settings and hostile metadata. Failure messages must never include the captured streams. A local negative control deliberately emitted a synthetic marker in a throwaway copy. The test failed without echoing that value. Normal teardown removes the temporary directory and container. After an interrupted run, check for orphaned test containers by their unique vd-h1- name and verify ownership before cleanup. Use unique markers in staging and never include raw failing lines in CI reports.

## Deployment gates before patient traffic

1. **Apply the database policy deliberately.** An existing container does not adopt a changed Compose command on restart. Plan a controlled recreation with its existing volume or apply equivalent managed database settings. Never drop the data volume. Verify effective values on every primary and replica and after failover, including role and database overrides. Verify application and pooler sessions separately.

       SELECT name, setting, source FROM pg_settings
       WHERE name IN ('log_error_verbosity', 'log_min_error_statement', 'log_statement',
         'log_parameter_max_length', 'log_parameter_max_length_on_error',
         'log_min_duration_statement', 'log_min_duration_sample',
         'log_transaction_sample_rate', 'log_line_prefix', 'log_min_messages');

   Expect terse verbosity, panic statement threshold, no statement logging, both parameter limits zero, duration thresholds -1 and transaction sampling zero. Keep warnings and errors and a timestamp, PID and SQLSTATE prefix. Terse mode removes DETAIL, HINT and CONTEXT. It cannot scrub arbitrary primary messages, for example invalid input syntax containing a value, a custom exception or an identifier. PANIC can still log SQL. Use bound values, static identifiers and safe database exception text. Review audit extensions, slow-query tooling, crash dumps and vendor overrides. Restrict raw server logs at source.
2. **Redact before ingestion.** Allowlist fields at each collector. For database events export only vetted severity, timestamp, SQLSTATE and operational metadata. Discard the entire message suffix and continuation lines before any durable buffer, indexing, sampling, alerting or export. Drop free text, malformed records and unexpected fields. Collector filtering cannot protect earlier raw Docker, managed database or host logs. Restrict those stores separately and verify whether the platform can filter before persistence. Treat unfiltered primary messages as sensitive. Route parsing failures to a count-only alert. Disable URL query strings, raw paths, request and response bodies, headers, SQL text, binds, session replay, exception locals and provider payload capture in proxies, tracing, APM, error reporting and support tools. Apply the same controls to retry queues, exports and backups.
3. **Control access and storage.** Use dedicated least-privilege identities, audited access, MFA for operators, separate environments, encrypted transport and encrypted disks, archives and backups with managed key rotation. Restrict vendor access and review contractual and privacy requirements before enabling any destination.
4. **Set retention and deletion.** Assign owners, document approved minimum retention by sink and enforce automatic rotation and expiry across local Docker logs, exports, archives, backups and alert history. Verify deletion and access reviews. Restrict any historical logs immediately and investigate prior exposure under the incident process. This change does not remove old logs.
5. **Test alerts and exports end to end.** Repeat every synthetic scenario in staging. Search logs, traces, replicas, dashboards, exception trackers, exports and alert deliveries for the markers and encoded variants. Alert on aggregate rates, SQLSTATE, service, severity, time window and generated correlation ID only. Never attach raw events. Record redacted results, owner and date for each sink. Block release for any leak or unverified required sink.

Production PostgreSQL, proxy, APM, third-party SDK telemetry, remote collectors, retention, encryption, access policies and actual alert payloads have not been verified here.
