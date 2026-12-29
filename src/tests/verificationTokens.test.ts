import { scopeVerificationToken } from '~/server/verificationTokens';

// What NextAuth passes to the adapter: sha256(code + secret), independent of the identifier.
const HASHED_CODE = 'a'.repeat(64);
const OTHER_HASHED_CODE = 'b'.repeat(64);

/*
 * Issuing, redeeming, the one-active-code rule and the failed-guess limit need real Postgres
 * semantics (conditional updates under concurrency) and are covered in
 * src/tests/integration/verificationCode.integration.test.ts.
 */
describe('scopeVerificationToken', () => {
  it('is deterministic', () => {
    expect(scopeVerificationToken('a@example.com', HASHED_CODE)).toBe(
      scopeVerificationToken('a@example.com', HASHED_CODE),
    );
  });

  it('differs per identifier and per token', () => {
    const base = scopeVerificationToken('a@example.com', HASHED_CODE);

    expect(scopeVerificationToken('b@example.com', HASHED_CODE)).not.toBe(base);
    expect(scopeVerificationToken('a@example.com', OTHER_HASHED_CODE)).not.toBe(base);
  });
});
