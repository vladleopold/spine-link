export function normalizeConsentEmail(value) {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (
    !email ||
    email.length > 254 ||
    /[\u0000-\u0020\u007f]/.test(email) ||
    !/^[^\s@]{1,64}@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)
  ) {
    return null;
  }
  const domain = email.slice(email.lastIndexOf("@") + 1);
  if (domain.split(".").some((label) => !label || label.length > 63 || label.startsWith("-") || label.endsWith("-"))) {
    return null;
  }
  return email;
}
