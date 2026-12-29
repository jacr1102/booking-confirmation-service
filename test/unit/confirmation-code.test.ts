import { describe, expect, it, vi } from 'vitest';
import {
  allocateUniqueCode,
  generateConfirmationCode,
  isConfirmationCode,
  MAX_CODE_ATTEMPTS,
} from '../../src/domain/confirmation-code.ts';
import { ConfirmationCodeUnavailableError } from '../../src/domain/errors.ts';

describe('generateConfirmationCode', () => {
  it('produces five uppercase alphanumeric characters', () => {
    const codes = Array.from({ length: 1_000 }, generateConfirmationCode);

    expect(codes.every((code) => /^[A-Z0-9]{5}$/.test(code))).toBe(true);
  });
});

describe('isConfirmationCode', () => {
  it.each(['a2b34', 'A2B3', 'A2B345', 'A2-34', 12345])('rejects %s', (value) => {
    expect(isConfirmationCode(value)).toBe(false);
  });
});

describe('allocateUniqueCode', () => {
  it('generates again when a code is already taken', () => {
    const generateCode = vi
      .fn<() => string>()
      .mockReturnValueOnce('AAAAA')
      .mockReturnValueOnce('BBBBB')
      .mockReturnValueOnce('CCCCC');

    const code = allocateUniqueCode(generateCode, (candidate) => candidate !== 'CCCCC');

    expect(code).toBe('CCCCC');
  });

  it('gives up after a bounded number of attempts when every code is taken', () => {
    const generateCode = vi.fn(() => 'AAAAA');

    expect(() => allocateUniqueCode(generateCode, () => true)).toThrow(
      ConfirmationCodeUnavailableError,
    );
    expect(generateCode).toHaveBeenCalledTimes(MAX_CODE_ATTEMPTS);
  });
});
