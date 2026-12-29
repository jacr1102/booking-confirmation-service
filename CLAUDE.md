# Project Development Standards

## 1. General Principles

- Follow SOLID, KISS, DRY and YAGNI principles.
- Prefer simplicity, readability and maintainability.
- Avoid premature optimization and unnecessary abstractions.
- Implement only what the requirements justify.
- Use English for code, comments, documentation and commits.
- Never leave unfinished implementations presented as complete.
- The developer must understand and be able to explain every architectural and implementation decision.
- Explain significant decisions before implementing them.
- Ask for clarification when requirements are ambiguous.
- Keep the solution within the challenge's four-hour limit.
- Record actual time spent and AI usage honestly.

## 2. Technology Stack

Backend: Node.js (supported LTS), TypeScript in strict mode, Fastify, Pino, Vitest, native `fs/promises`, ESLint and Prettier.

Optional frontend: React, TypeScript, Vite, React Testing Library.

Infrastructure: Docker and Docker Compose, npm with a committed `package-lock.json`, dependency versions pinned through the lockfile.

Do not introduce NestJS, databases, Redis, RabbitMQ, Kafka or external cloud services unless requirements explicitly change.

## 3. Architecture

- Use a simple layered architecture.
- Separate routes, business logic, persistence, workers and external communication adapters.
- Keep HTTP-specific logic out of the domain and application services.
- Use Dependency Injection through constructors and a composition root for wiring.
- Define interfaces at meaningful external boundaries; avoid unnecessary ones.
- Keep framework-specific code at the boundaries.
- Business logic must be independently testable.

## 4. TypeScript Standards

- Enable strict TypeScript configuration.
- Avoid `any`; prefer `unknown` with explicit type narrowing.
- Define explicit types for public contracts and avoid unsafe type assertions.
- Use interfaces and types consistently.
- Prefer `const` over `let`; use `readonly` where appropriate.
- Prefer async/await and never silently ignore rejected promises.
- Use descriptive names and keep functions focused on a single responsibility.

## 5. API Standards

- Follow REST conventions and return appropriate HTTP status codes.
- Validate request bodies, parameters and responses, using Fastify JSON schemas where appropriate.
- Return consistent, structured error responses and centralize unexpected error handling.
- Do not expose internal errors or stack traces.
- Keep route handlers thin; separate request DTOs from persistence models where necessary.
- Never expose the confirmation code in the `POST /bookings` response.

## 6. Persistence Standards

- Do not use a database; use asynchronous file operations through `fs/promises`.
- Persist bookings and delivery jobs, committed together in the same state update.
- Protect read-modify-write operations with a shared async mutex within the application process.
- Use temporary files and atomic replacement to reduce the risk of partially written files.
- Do not silently overwrite corrupted state files.
- Generate and validate confirmation-code uniqueness within the same protected operation.
- Preserve pending deliveries across application restarts.
- Document the single-process limitation and do not claim full database-level durability.

## 7. Asynchronous Delivery

- Separate booking creation from confirmation delivery; never wait for guest acknowledgement in the POST request.
- Persist delivery jobs before processing them in a background worker.
- Use a stable delivery identifier across retries.
- Keep delivery pending until acknowledgement is received.
- Use retry delays and capped exponential backoff; never abandon a delivery because of a maximum attempt count.
- Prevent overlapping processing of the same job and support graceful worker shutdown.
- Do not hold the storage mutex during external or simulated delivery calls.

## 8. Idempotency and Reliability

- Assume messages may be delivered more than once.
- Make acknowledgement processing idempotent and distinguish receipt from acknowledgement.
- Simulate duplicate detection at the receiving device, using a stable message ID.
- Handle lost acknowledgements safely: a retry must not create another guest-visible confirmation.
- Do not claim exactly-once network delivery.
- Document assumptions about duplicate booking requests, crash recovery and known limitations.

## 9. Testing Standards

- Tests are part of every implementation, written before or alongside it.
- Use the Arrange, Act, Assert pattern; keep tests deterministic and isolated.
- Avoid real external services; use temporary directories for storage tests.
- Prefer fake timers or injected clocks for retry-related tests.
- Use Fastify `app.inject()` for HTTP integration tests.
- Include happy paths, edge cases and failure scenarios; do not mock away the behavior being tested.
- Generate a coverage report and aim for at least 90% coverage of business logic, prioritizing meaningful assertions.
- Run type checking, linting and tests before completion.

## 10. Logging and Observability

- Use structured logging through Pino with correlation identifiers and appropriate levels.
- Log delivery attempts, acknowledgements, retry scheduling and failures.
- Do not log secrets, confirmation codes or personal information unnecessarily.

## 11. Optional Frontend Standards

Implement only after backend requirements and tests pass.

- Use functional components and hooks, and separate UI components from a centralized, typed API client.
- Use local state; avoid global state libraries unless genuinely necessary.
- Handle loading, empty, error and success states with accessible semantic HTML.
- Keep the interface responsive and simple, and test important user interactions.
- Do not duplicate backend business logic.
- Clearly demonstrate that delivery does not depend on the booking POST response.

## 12. Docker Standards

- Provide a Dockerfile, `docker-compose.yml` and `.dockerignore`; start with `docker compose up --build`.
- Use a supported Node.js LTS base image, multi-stage builds and a non-root user.
- Persist JSON state in a Docker volume.
- Support environment-variable configuration with sensible local defaults.
- Support graceful termination and include a simple health endpoint.
- Do not commit secrets.

## 13. Git Standards

- Use small, meaningful Conventional Commits.
- Commit `package-lock.json`; do not commit `node_modules`, coverage reports, secrets or runtime data.
- Use synthetic data only and keep the repository reproducible and safe for public access.

## 14. Documentation

The README must include HOW TO RUN, ASSUMPTIONS, NOT BUILT, AI LOG and TIME SPENT, and document the architecture, decisions, API, Docker and test commands, retry and idempotency behavior, persistence and concurrency guarantees, failure scenarios and limitations.

Never invent test results, time measurements, completed features or AI usage.

## 15. Definition of Done

A feature is complete only when the requirement is implemented, relevant tests pass, TypeScript compiles, lint passes, error and edge cases are considered, documentation is updated and the developer understands the implementation.

Before finishing: verify the core requirements, run the complete test suite, verify Docker Compose startup, persistence and recovery, review the repository for sensitive information, record actual time spent and report anything unfinished.
