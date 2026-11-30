/**
 * Sign-in verification code settings, shared by the server (token generation, email) and the
 * client (OTP input).
 *
 * The code is purely numeric on purpose. Apple does not document how Mail detects codes in emails,
 * but numeric codes of roughly 4-8 digits are the ones that get offered for AutoFill in practice;
 * alphanumeric codes are not.
 */
export const VERIFICATION_CODE_LENGTH = 6;

/**
 * The same token powers the magic link and the typed code. NextAuth's default is 24 hours; a
 * 10^6 keyspace warrants less. Note this only shortens the window: failed guesses are not
 * throttled or counted, so this is not a substitute for rate limiting.
 */
export const VERIFICATION_CODE_MAX_AGE_SECONDS = 10 * 60;
