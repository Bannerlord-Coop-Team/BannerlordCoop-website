// The email sign-in forms' field names, shared by the verification steps that render them and the server action that reads them.

/** The address the emailed code was sent to. */
export const EMAIL_FIELD = "email";

/** The code typed from the email. */
export const CODE_FIELD = "code";

/** The email link's token_hash, submitted instead of an email and code. */
export const TOKEN_HASH_FIELD = "token_hash";

/** The relative path to open after signing in. */
export const NEXT_FIELD = "next";
