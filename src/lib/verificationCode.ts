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
 * 10^6 keyspace warrants less.
 */
export const VERIFICATION_CODE_MAX_AGE_SECONDS = 10 * 60;

/**
 * Wrong guesses allowed per code. After that the code is deleted and a new one must be requested,
 * so together with the request limit (src/server/verificationRequestLimit.ts) an attacker gets at
 * most 25 guesses per hour and 50 per day for an address, out of 10^6 codes.
 */
export const VERIFICATION_CODE_MAX_FAILED_ATTEMPTS = 5;

/** `error` query parameter the sign-in page receives when an address requested too many codes. */
export const VERIFICATION_REQUEST_LIMITED_ERROR = 'EmailRateLimited';
