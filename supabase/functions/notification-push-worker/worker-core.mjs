const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function buildPushPayload({ outboxId, uploadId, eventType }) {
  if (!UUID.test(String(outboxId || '')) ||
      typeof uploadId !== 'string' ||
      !uploadId.trim() ||
      uploadId.length > 220 ||
      /[\u0000-\u001f]/.test(uploadId)) {
    throw new TypeError('invalid notification payload identity');
  }

  const messages = {
    files_ready: {
      title: 'Spine-Link upload ready',
      body: 'Your uploaded Spine animation is ready to view.',
    },
    upload_received: {
      title: 'Spine-Link upload received',
      body: 'Your Spine animation upload was received.',
    },
    recovery_available: {
      title: 'Spine-Link recovery available',
      body: 'Your Spine-Link upload can now be recovered.',
    },
  };
  const message = messages[eventType];
  if (!message) throw new TypeError('unsupported notification event');

  return {
    ...message,
    url: '/p/' + encodeURIComponent(uploadId),
    tag: 'spine-link-' + outboxId,
  };
}

export function classifyWebPushFailure(error) {
  const status = Number(
    error?.statusCode ??
    error?.status ??
    error?.response?.statusCode ??
    error?.response?.status ??
    0,
  );
  if ([400, 404, 410, 413].includes(status)) {
    return { permanent: true, errorCode: 'push_http_' + status };
  }
  if (status >= 400 && status <= 599) {
    return { permanent: false, errorCode: 'push_http_' + status };
  }
  return { permanent: false, errorCode: 'push_transport_failure' };
}

function validSubscription(subscription) {
  try {
    const endpoint = new URL(subscription?.endpoint);
    return endpoint.protocol === 'https:' &&
      typeof subscription?.keys?.p256dh === 'string' &&
      /^[A-Za-z0-9_-]{80,100}$/.test(subscription.keys.p256dh) &&
      typeof subscription?.keys?.auth === 'string' &&
      /^[A-Za-z0-9_-]{16,32}$/.test(subscription.keys.auth);
  } catch {
    return false;
  }
}

export async function deliverPushBatch({ deliveries, send, finish }) {
  if (!Array.isArray(deliveries) || typeof send !== 'function' || typeof finish !== 'function') {
    throw new TypeError('deliveries, send and finish are required');
  }

  const summary = { sent: 0, failed: 0, permanent: 0 };
  for (const delivery of deliveries) {
    const base = {
      p_delivery_id: delivery?.delivery_id,
      p_lease_token: delivery?.lease_token,
    };

    let outcome;
    try {
      if (!delivery?.delivery_id || !delivery?.lease_token ||
          !delivery?.subscription || !validSubscription(delivery.subscription)) {
        outcome = { success: false, permanent: true, errorCode: 'invalid_push_subscription' };
      } else {
        const payload = buildPushPayload({
          outboxId: delivery.outbox_id,
          uploadId: delivery.upload_id,
          eventType: delivery.event_type,
        });
        await send(delivery.subscription, payload);
        outcome = { success: true, permanent: false, errorCode: null };
      }
    } catch (error) {
      const failure = classifyWebPushFailure(error);
      outcome = { success: false, permanent: failure.permanent, errorCode: failure.errorCode };
    }

    await finish({
      ...base,
      p_success: outcome.success,
      p_permanent: outcome.permanent,
      p_error: outcome.errorCode,
    });

    if (outcome.success) summary.sent += 1;
    else {
      summary.failed += 1;
      if (outcome.permanent) summary.permanent += 1;
    }
  }
  return summary;
}
