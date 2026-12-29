import { randomInt } from 'node:crypto';

import { VERIFICATION_CODE_LENGTH } from '~/lib/verificationCode';

/**
 * Generates a zero-padded numeric sign-in code (e.g. `040046`) using a CSPRNG. `randomInt` is
 * uniformly distributed, so there is no modulo bias.
 */
export const generateVerificationCode = (): string =>
  randomInt(0, 10 ** VERIFICATION_CODE_LENGTH)
    .toString()
    .padStart(VERIFICATION_CODE_LENGTH, '0');
