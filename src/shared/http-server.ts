import Fastify, { LogController, type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { sendError } from './http-errors.ts';

/** Rejects unknown or wrongly typed input instead of Fastify's default of silently fixing it. */
export function createHttpServer(logger: FastifyBaseLogger): FastifyInstance {
  const app = Fastify({
    loggerInstance: logger,
    // Automatic request logs contain the URL, and GET /:code carries the confirmation code in it.
    logController: new LogController({ disableRequestLogging: true }),
    // Malformed URLs are rejected before routing and never reach the error handler.
    frameworkErrors: (_error, _request, reply) => {
      void sendError(reply, 400, 'INVALID_REQUEST', 'The request URL is not valid.');
    },
    ajv: { customOptions: { coerceTypes: false, removeAdditional: false } },
  });
  app.addHook('onResponse', async (request, reply) => {
    request.log.info(
      {
        method: request.method,
        route: request.routeOptions.url,
        statusCode: reply.statusCode,
        durationMs: Math.round(reply.elapsedTime),
      },
      'Request completed',
    );
  });
  app.get('/health', () => ({ status: 'ok' }));
  return app;
}
