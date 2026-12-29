import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';

export interface ErrorResponse {
  readonly error: { readonly code: string; readonly message: string };
}

/** Translates a domain error into an HTTP response; returns undefined for errors it does not know. */
export type DomainErrorMapper = (
  error: unknown,
) => { readonly statusCode: number; readonly code: string; readonly message: string } | undefined;

/** Gives every failure the same structured body and keeps internal details out of it. */
export function registerErrorHandling(
  app: FastifyInstance,
  mapDomainError: DomainErrorMapper,
): void {
  app.setNotFoundHandler((_request, reply) =>
    sendError(reply, 404, 'NOT_FOUND', 'The requested resource does not exist.'),
  );

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    const mapped = mapDomainError(error);
    if (mapped !== undefined) {
      return sendError(reply, mapped.statusCode, mapped.code, mapped.message);
    }
    if (error.validation !== undefined) {
      return sendError(reply, 400, 'VALIDATION_ERROR', error.message);
    }
    if (error.statusCode !== undefined && error.statusCode >= 400 && error.statusCode < 500) {
      return sendError(reply, error.statusCode, 'INVALID_REQUEST', error.message);
    }
    request.log.error({ err: error }, 'Unexpected error while handling a request');
    return sendError(reply, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
  });
}

export function sendError(reply: FastifyReply, statusCode: number, code: string, message: string) {
  const body: ErrorResponse = { error: { code, message } };
  return reply.status(statusCode).send(body);
}

export const errorResponseSchema = {
  type: 'object',
  required: ['error'],
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: { code: { type: 'string' }, message: { type: 'string' } },
    },
  },
} as const;
