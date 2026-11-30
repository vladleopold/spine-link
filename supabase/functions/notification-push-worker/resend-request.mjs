export function buildResendRequest({ apiKey, deliveryId, from, recipient, subject, text }) {
  const body = JSON.stringify({
    from,
    to: [recipient],
    subject,
    text,
    html: "<p>" + text + "</p>",
  });

  return {
    url: "https://api.resend.com/emails",
    init: {
      method: "POST",
      headers: {
        Authorization: "Bearer " + apiKey,
        "Content-Type": "application/json",
        "Idempotency-Key": "spine-link-outbox-" + deliveryId,
      },
      body,
      signal: AbortSignal.timeout(15000),
    },
  };
}
