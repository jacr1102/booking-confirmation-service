import type { FastifyBaseLogger, FastifyInstance, FastifyReply } from 'fastify';
import {
  errorResponseSchema,
  registerErrorHandling,
  type DomainErrorMapper,
} from '../shared/http-errors.ts';
import { createHttpServer } from '../shared/http-server.ts';
import { MessageConflictError, type GuestInbox, type IncomingMessage } from './guest-inbox.ts';

/**
 * - `online`: messages are stored and acknowledged.
 * - `offline`: the connection drops before the message reaches the device.
 * - `losing-acknowledgements`: the message is stored, but the connection drops before the
 *   acknowledgement gets back to the sender.
 */
const CONNECTIVITY_MODES = ['online', 'offline', 'losing-acknowledgements'] as const;
type ConnectivityMode = (typeof CONNECTIVITY_MODES)[number];

interface Connectivity {
  readonly mode: ConnectivityMode;
}

const messageProperties = {
  messageId: { type: 'string', minLength: 1 },
  reservationId: { type: 'string', minLength: 1 },
  confirmationCode: { type: 'string', pattern: '^[A-Z0-9]{5}$' },
};

const incomingMessageSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['messageId', 'reservationId', 'confirmationCode'],
  properties: messageProperties,
};

const inboxSchema = {
  type: 'array',
  items: {
    type: 'object',
    required: [...incomingMessageSchema.required, 'receivedAt'],
    properties: { ...messageProperties, receivedAt: { type: 'string' } },
  },
};

const acknowledgementSchema = {
  type: 'object',
  required: ['acknowledgedMessageId'],
  properties: { acknowledgedMessageId: { type: 'string' } },
};

const connectivitySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['mode'],
  properties: { mode: { type: 'string', enum: CONNECTIVITY_MODES } },
};

const errorResponses = { '4xx': errorResponseSchema, '5xx': errorResponseSchema };

const mapGuestDeviceError: DomainErrorMapper = (error) =>
  error instanceof MessageConflictError
    ? { statusCode: 409, code: 'MESSAGE_CONFLICT', message: error.message }
    : undefined;

/** A simulated phone. The backend knows only its URL and the POST /messages contract. */
export function createGuestDeviceApp(
  inbox: GuestInbox,
  logger: FastifyBaseLogger,
): FastifyInstance {
  const app = createHttpServer(logger);
  registerErrorHandling(app, mapGuestDeviceError);

  let connectivity: Connectivity = { mode: 'online' };

  app.post<{ Body: IncomingMessage }>(
    '/messages',
    {
      schema: {
        body: incomingMessageSchema,
        response: { 200: acknowledgementSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const { messageId, reservationId } = request.body;
      if (connectivity.mode === 'offline') {
        return dropConnection(reply);
      }
      const isNew = await inbox.receive(request.body);
      request.log.info(
        { deliveryJobId: messageId, reservationId },
        isNew ? 'Confirmation received' : 'Duplicate confirmation ignored',
      );
      if (connectivity.mode === 'losing-acknowledgements') {
        return dropConnection(reply);
      }
      return { acknowledgedMessageId: messageId };
    },
  );

  app.get('/messages', { schema: { response: { 200: inboxSchema, ...errorResponses } } }, () =>
    inbox.list(),
  );

  app.get('/connectivity', () => connectivity);

  app.put<{ Body: Connectivity }>(
    '/connectivity',
    { schema: { body: connectivitySchema } },
    (request) => {
      connectivity = { mode: request.body.mode };
      request.log.info(connectivity, 'Guest device connectivity changed');
      return connectivity;
    },
  );

  return app;
}

/** Closes the socket without an HTTP response, which is what a lost connection looks like. */
function dropConnection(reply: FastifyReply): FastifyReply {
  reply.hijack();
  reply.raw.destroy();
  return reply;
}
