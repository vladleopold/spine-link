export function normalizeConsentEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (
    !email ||
    email.length > 254 ||
    /[\\u0000-\\u0020\\u007f]/.test(email) ||
    !/^[^@\\s]{1,64}@[^@\\s.]+(?:\\.[^@\\s.]+)+$/.test(email)
  ) {
    return null;
  }
  return email;
}
