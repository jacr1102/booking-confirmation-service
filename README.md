# Booking Confirmation Service

`POST /bookings` stores a booking with a unique five-character confirmation code and returns without it. A background worker then delivers the code to the guest's (simulated) device and keeps retrying until the device acknowledges it. `GET /:code` resolves a code to its booking.

**Contents:** [HOW TO RUN](#how-to-run) · [API](#api) · [Architecture](#architecture) · [Reliability](#reliability) · [ASSUMPTIONS](#assumptions) · [NOT BUILT](#not-built) · [AI LOG](#ai-log) · [TIME SPENT](#time-spent)

## HOW TO RUN

You only need Docker:

```sh
docker compose up --build
```

| URL                   | What it is                                                 |
| --------------------- | ---------------------------------------------------------- |
| http://localhost:8080 | Dashboard: create bookings, switch the phone off, watch it |
| http://localhost:3000 | Booking API                                                |
| http://localhost:3001 | Simulated guest device                                     |

Run the type check, lint, tests and coverage in containers:

```sh
docker compose run --rm --build tests
docker compose run --rm --build web-tests
```

State lives in the `api-data` and `guest-device-data` volumes and survives `docker compose down`. Delete it with `docker compose down -v`.

### Without Docker

Requires Node.js 22.18 or later (Docker uses 24 LTS).

```sh
npm ci
npm run dev:guest-device  # terminal 1: simulated phone
npm run dev               # terminal 2: booking API and worker, state in ./data
npm test                  # or: npm run test:coverage, npm run typecheck, npm run lint

cd web && npm ci          # optional dashboard, on http://localhost:5173
npm run dev
```

### Try the interesting case

```sh
# 1. The guest's phone loses its connection
curl -X PUT localhost:3001/connectivity -H 'content-type: application/json' -d '{"mode":"offline"}'

# 2. The booking still succeeds at once, and the response has no code
curl -X POST localhost:3000/bookings -H 'content-type: application/json' \
  -d '{"reservationId":"R123","guest":"jc@example.com"}'

# 3. The worker keeps retrying, waiting longer each time
curl localhost:3000/bookings/R123/delivery

# 4. The phone returns, and the next retry delivers the confirmation once.
#    Repeat the second command until the message appears
curl -X PUT localhost:3001/connectivity -H 'content-type: application/json' -d '{"mode":"online"}'
curl localhost:3001/messages

# 5. Look up the booking. Codes are random, so replace YOUR_CODE with the
#    confirmationCode that the phone received in step 4
curl localhost:3000/YOUR_CODE
```

The phone is a separate container, so you can also switch it off completely with `docker compose stop guest-device` and back on with `docker compose start guest-device`.

Use the mode `losing-acknowledgements` to make the phone receive messages while every acknowledgement is lost.

### Configuration

| Variable                  | Default               | Meaning                                                  |
| ------------------------- | --------------------- | -------------------------------------------------------- |
| `WORKER_POLL_INTERVAL_MS` | 1000                  | How often the worker looks for due deliveries            |
| `DELIVERY_TIMEOUT_MS`     | 5000                  | How long one attempt may take                            |
| `CLAIM_LEASE_MS`          | 30000                 | How long a worker owns a job; at least twice the timeout |
| `RETRY_INITIAL_DELAY_MS`  | 2000                  | Backoff window after the first failure                   |
| `RETRY_MAX_DELAY_MS`      | 60000                 | Largest backoff window                                   |
| `LOG_LEVEL`               | info                  | Pino log level                                           |
| `GUEST_DEVICE_URL`        | http://127.0.0.1:3001 | Where the booking service finds the phone                |
| `PORT`                    | 3000, phone 3001      | Listening port (without Docker)                          |
| `HOST`                    | 127.0.0.1             | Listening address (without Docker)                       |
| `DATA_DIR`                | ./data                | Directory of the JSON files (without Docker)             |

The phone reads only `PORT`, `HOST`, `DATA_DIR` and `LOG_LEVEL`. Invalid values stop the program at startup. The timing defaults favor a quick local demonstration: a retry is visible within seconds, a normal delivery finishes far below the timeout, and the lease is six times the timeout so a slow attempt can still record its result. They are not production recommendations.

## API

### Booking service, port 3000

| Request                                        | Result                                                                                                           |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `POST /bookings`                               | `201` created, `200` identical request repeated, `400` invalid, `409` same ID with different data                |
| `GET /:code`                                   | `200` booking details, `400` malformed code, `404` unknown code                                                  |
| `GET /bookings/:reservationId/delivery`        | `200` status, attempts, next retry and attention flag, without the code; `404` unknown reservation               |
| `POST /bookings/:reservationId/delivery/retry` | `202` the waiting delivery is due now; no effect if it is in progress or acknowledged; `404` unknown reservation |
| `GET /deliveries/needing-attention`            | `200` unacknowledged deliveries with 10 or more failed attempts                                                  |
| `GET /health`                                  | `200` when the server is up                                                                                      |

`POST /bookings` also answers `503` if no unused confirmation code is found after 100 random draws, which only happens when nearly all codes are taken.

Every error has the same shape. For example, this is the `409` for a `reservationId` that already exists with a different guest:

```json
{
  "error": {
    "code": "RESERVATION_CONFLICT",
    "message": "This reservationId already exists with different booking data."
  }
}
```

### Simulated phone, port 3001

The phone is a separate program and container. It plays the part of an app on the guest's device.

| Request             | Purpose                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------- |
| `POST /messages`    | The worker delivers a confirmation here, like a webhook. `200` with the `messageId` is the acknowledgement |
| `GET /messages`     | The inbox: what the guest sees                                                                             |
| `GET /connectivity` | The current mode: `online`, `offline` or `losing-acknowledgements`                                         |
| `PUT /connectivity` | Changes the mode. It exists only for the simulation, and the dashboard's connection options use it         |

## Architecture

```mermaid
flowchart LR
  client([Client]) -->|POST /bookings, GET /:code| api[Booking API]
  api --> service[Booking service]
  service --> state[(booking-state.json<br/>bookings + delivery jobs)]
  worker[Delivery worker] -->|claim, acknowledge, reschedule| state
  worker -->|POST /messages| device[Guest device]
  device -->|acknowledgement| worker
  device --> inbox[(guest-device.json)]
```

| Directory                 | Responsibility                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------- |
| `src/domain`              | Bookings, code allocation and delivery-job transitions, as pure functions                   |
| `src/application`         | Booking service, and the repository interfaces it depends on                                |
| `src/persistence`         | JSON implementations of those interfaces                                                    |
| `src/delivery`            | Worker, retry policy, and the channel to the guest                                          |
| `src/guest-device`        | The simulated phone: a separate program with its own server, protocol, file and entry point |
| `src/http`                | Routes, validation and error mapping of the booking API                                     |
| `src/shared`              | Atomic JSON file store, HTTP server setup and process startup, used by both programs        |
| `src/composition-root.ts` | The only place that creates and connects the booking service's concrete classes             |

The booking service and the phone run as separate processes, and as separate containers with separate volumes in Docker. The service knows only the phone's URL and message contract, so an unreachable phone is really unreachable. Both programs come from this repository and share the technical helpers in `src/shared`, but no state.

## Reliability

### Creating a booking: transactional outbox

The booking and its delivery job are written in **one atomic file replacement**, before the response is sent. There is no moment at which a booking exists without a job to deliver it, so a crash right after the write only delays the delivery.

Code generation runs inside the same protected operation: a code is drawn with `node:crypto`, compared with all stored codes, and drawn again on a collision. After 100 collisions the request fails with `503`, which bounds the loop if the 36⁵ (about 60 million) codes are nearly used up.

### Delivering it: claims and leases

A job is `Pending`, `Processing` or `Acknowledged`.

1. The worker claims the job that has been due the longest. The claim stores a unique token and a lease, and counts the attempt.
2. The storage lock is released, and the message is sent. Its `messageId` is the job ID, so it is the same in every attempt.
3. A valid acknowledgement makes the job `Acknowledged`, permanently. Anything else makes it `Pending` again with a stored `nextAttemptAt`.

If the process dies during step 2 or 3, the lease expires and the job is claimed again. Only the current claim token may reschedule a job, so a late failure from an old claim cannot overwrite newer state. An acknowledgement is accepted from any claim, because it proves that the guest has the message.

An expired claim can overlap with an attempt that is still running. That is safe because the receiver removes duplicates.

### Retrying: exponential backoff with Equal Jitter

`base = min(2 s × 2^(attempts − 1), 60 s)`, and the wait is `base / 2` plus a random part of the other half.

| Failed attempt |     1 |     2 |     3 |      4 |       5 | 6 and later |
| -------------- | ----: | ----: | ----: | -----: | ------: | ----------: |
| Wait (seconds) | 1 – 2 | 2 – 4 | 4 – 8 | 8 – 16 | 16 – 32 |     30 – 60 |

- **Exponential** growth reduces the load on a receiver that keeps failing.
- **Jitter** spreads out deliveries that failed together, so they do not all return at the same moment.
- **Equal** Jitter keeps half of the window fixed, which rules out an immediate retry. Full Jitter would not.
- The **cap** keeps the wait short enough for a phone that comes back online.

Retries never stop before an acknowledgement.

### When a delivery keeps failing: attention, not failure

After **10 failed attempts**, about 2.5 to 5 minutes with the default delays, a delivery is flagged as needing attention. The worker logs it at error level, and the dashboard shows it with a **Retry now** button.

- **The flag does not stop the retries.** The requirement is to keep trying until the confirmation arrives. Giving up after 10 attempts would lose the code of a guest who has no signal for half an hour.
- **It is calculated from the attempt count, not stored**, so it cannot disagree with the job, and it disappears with the acknowledgement.
- **Retry now** only makes the waiting job due. The worker still sends it, with the same `messageId`, so it cannot create a second confirmation.
- **10 is a judgement call**, chosen to give a brief loss of connection time to resolve itself. It is a constant, `ATTENTION_THRESHOLD`.

To see it within half a minute, shorten the waits: `RETRY_MAX_DELAY_MS=2000 docker compose up --build`.

### Receiving it once

The network can deliver a message more than once: if an acknowledgement is lost, the sender cannot know that the message arrived. This is **at-least-once delivery with an idempotent receiver, not exactly-once delivery**. The device stores each `messageId` before it acknowledges, and it acknowledges a known ID again without showing it again. A known ID with different content is refused with `409`.

### What happens when something fails

| Failure                                             | Result                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------ |
| Crash or write error before the booking is stored   | Nothing is stored, the client gets no success and can repeat the request |
| Crash after storing, before the response            | Repeating the request returns the existing booking with `200`            |
| Crash before delivery, or while waiting for a retry | The job and its schedule are read from disk after the restart            |
| Crash after claiming a job                          | The job is claimed again when the lease expires                          |
| Guest offline, timeout or error response            | Retry with backoff                                                       |
| Acknowledgement lost, or crash before it is stored  | Delivered again, and the device ignores the duplicate                    |
| Damaged state file                                  | The program refuses to start and leaves the file untouched               |

Most of these are tested by injecting a failure or by rebuilding the application on the same directory. `test/e2e/process-crash.test.ts` is different: it kills the real service, and separately the real phone, with `SIGKILL` and restarts them.

### Persistence guarantees and limits

- Every update goes through one in-process mutex. It writes a temporary file, flushes it, renames it over the old one, and flushes the directory. Readers see the old or the new document, never a partial one.
- **Only one process may use each file.** The mutex does not reach across processes, so the service must not be scaled out.
- Every update rewrites the whole file, and every read parses it. This suits a small data set, not a large one.
- If the final directory flush fails, the client gets an error although the booking was stored. Repeating the request is safe.
- This is not database-level durability: there is no write-ahead log, no replication and no backup, and the result depends on the disk honoring the flush.

## ASSUMPTIONS

- **`reservationId` identifies a booking.** An identical repeated request returns the original booking and creates no second code or delivery. The same ID with a different guest is a `409`.
- **Codes are generated in uppercase and looked up in either case**, so `a2b34` and `A2B34` are the same code.
- **`guest` is an opaque contact identifier**, 1 to 254 characters. No real channel uses it, so its format is not checked.
- **The confirmation is one HTTP message**, and a `200` response that contains its `messageId` is the acknowledgement. It means that the device stored the message, not that the guest read it.
- **One simulated device receives the messages of all guests.** Its connectivity setting is not persisted, so the phone is online after its own restart. Restarting the booking service does not affect it. Its inbox is persisted.
- **Retries have no limit**, because the challenge asks to keep trying until the confirmation is acknowledged. That is why a delivery that keeps failing is [flagged for a person](#when-a-delivery-keeps-failing-attention-not-failure) but not stopped. In production, a business deadline such as the booking date would be a reasonable point to stop retrying and hand the delivery over to a person.
- **The code is not a credential.** Anyone who knows or guesses it can read the booking. See below.

## NOT BUILT

Left out on purpose, with what production would need:

- **Authentication, authorization and TLS.** Anyone who can reach the API can use every endpoint, including the manual retry. `GET /:code` returns the guest's contact to anyone with a five-character code. Production needs a second factor such as the guest's last name, rate limiting against guessing, and less data in the response.
- **Several instances.** That needs a database with transactions and a unique index on the code. The claim and lease design carries over, for example with `SELECT … FOR UPDATE SKIP LOCKED`.
- **Real channels** such as email, SMS or push, with signed messages. `DeliveryChannel` is the interface to implement.
- **Parallel deliveries.** One worker sends one message at a time, so a device that hangs delays the others by up to the timeout. The oldest due job goes first, so none is starved.
- **Notifications and metrics** for deliveries that need attention, beyond the log and the dashboard. Also expiry and removal of old records.
- **Encryption at rest.** The JSON files contain guest contacts and codes in plain text.

## AI LOG

Two AI tools were used:

- **ChatGPT** (OpenAI) during the architecture exploration, technical discussion and preparation of the implementation brief.
- **Claude Code** (Anthropic) for implementation, automated testing and documentation.

How the work was divided:

- **Direction.** The developer chose the architecture, the stack and the reliability rules after discussing them with ChatGPT. They are recorded in a detailed brief and in the standards in [CLAUDE.md](CLAUDE.md): JSON persistence with a mutex, a transactional outbox, claims with leases, Equal Jitter, and receiver-side deduplication.
- **Generated by AI.** Claude Code wrote the source code, tests, Docker setup, dashboard and this document from that brief.
- **Decisions made by Claude Code within the brief.** One type per delivery-job status, so that invalid field combinations do not compile. Connectivity simulated by closing sockets. No in-memory cache of the state. A minimum lease of twice the timeout. The delivery status endpoint. Case-insensitive lookup, because the challenge example uses a lowercase code and the brief asked for uppercase ones.
- **Verification by AI.** Claude Code ran the type check, lint, tests, coverage and builds, started the Compose environment, and operated the dashboard in a browser.
- **Corrected along the way.** Tests that waited for an exact attempt number depended on timing and now wait for a minimum. The dashboard's connection control could keep showing a mode that the device no longer had.

## TIME SPENT

About **2 hours 55 minutes** so far, against the four-hour limit:

| Work                                                                                                   | Time                    |
| ------------------------------------------------------------------------------------------------------ | ----------------------- |
| Design and written brief, by the developer with ChatGPT                                                | about 1 hour            |
| Implementation with Claude Code, alongside the developer's testing, feedback and the resulting changes | about 1 hour 55 minutes |
| Final manual review of the pull request, by the developer                                              | pending, to be added    |

The second row is elapsed time from start to finish, with few pauses. Claude Code was working for roughly 40 of those minutes.
