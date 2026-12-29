import { randomInt } from 'node:crypto';
import { ConfirmationCodeUnavailableError } from './errors.ts';

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const CODE_LENGTH = 5;
const CODE_PATTERN = /^[A-Z0-9]{5}$/;

/**
 * With 90% of the 36^5 codes taken, 100 attempts still fail only about 3 times in 100,000.
 * The limit exists so that an exhausted code space ends in an error, not an infinite loop.
 */
export const MAX_CODE_ATTEMPTS = 100;

export type ConfirmationCodeGenerator = () => string;

export const generateConfirmationCode: ConfirmationCodeGenerator = () =>
  Array.from({ length: CODE_LENGTH }, () => ALPHABET.charAt(randomInt(ALPHABET.length))).join('');

export function isConfirmationCode(value: unknown): value is string {
  return typeof value === 'string' && CODE_PATTERN.test(value);
}

export function allocateUniqueCode(
  generateCode: ConfirmationCodeGenerator,
  isCodeTaken: (code: string) => boolean,
): string {
  for (let attempt = 1; attempt <= MAX_CODE_ATTEMPTS; attempt += 1) {
    const code = generateCode();
    if (!isCodeTaken(code)) {
      return code;
    }
  }
  throw new ConfirmationCodeUnavailableError();
}
