// Which field a refusal from the server is about, so a signed-out form shows
// it under that field (and moves focus there) rather than in the form's
// alert. A code that names no field, or a field the form doesn't have
// ("Wrong email or password" names both), stays in the alert.

export type SignedOutField = "code" | "email" | "name" | "password";

const fieldOfKey: Readonly<Record<string, SignedOutField>> = {
  INVALID_BACKUP_CODE: "code",
  INVALID_CODE: "code",
  INVALID_EMAIL: "email",
  INVALID_NAME: "name",
  PASSWORD_TOO_LONG: "password",
  PASSWORD_TOO_SHORT: "password",
  USER_ALREADY_EXISTS: "email",
};

/** The field of `fields` that the error `key` (an `Auth.errors` key) is about, if any. */
export const fieldOfError = (
  key: string | null,
  fields: readonly SignedOutField[],
): SignedOutField | null => {
  const field = key === null ? undefined : fieldOfKey[key];

  return field !== undefined && fields.includes(field) ? field : null;
};
