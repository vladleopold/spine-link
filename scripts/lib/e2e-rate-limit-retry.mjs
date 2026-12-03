function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isSafeRetry(action, data) {
  if (action !== 'background-finalize-fast') return true;
  // This action is multi-step. Replay only when GitHub rejected an initial
  // branch-ref or index read, before any index commit or dispatch can occur.
  const error = String(data?.error || '');
  return error.includes('/index.json:') || error.includes('/git/refs/heads/main:');
}

/**
 * Retry explicit GitHub rate-limit responses for trusted E2E actions.
 * A long primary-limit reset is honoured up to the caller's job budget.
 */
export async function retryRateLimitedE2EAction(action, invoke, {
  maxAttempts = 2,
  maxWaitSeconds = 1800,
  sleep = wait,
  onRetry = () => {},
} = {}) {
  const attempts = Math.max(1, Math.min(5, Number(maxAttempts) || 1));
  let totalWaitedSeconds = 0;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    const result = await invoke();
    const data = result?.data && typeof result.data === 'object' ? result.data : {};
    if (result?.ok && data.ok === true) return data;

    const status = Number(result?.status) || 0;
    const rateLimited = status === 429 ||
      (status === 503 && data.code === 'GITHUB_API_RATE_LIMIT');
    const retrySeconds = Math.ceil(Number(
      data.retryAfter ?? result?.retryAfter ?? 30,
    ));
    const canRetry = rateLimited &&
      isSafeRetry(action, data) &&
      attempt < attempts &&
      Number.isFinite(retrySeconds) &&
      retrySeconds > 0 &&
      totalWaitedSeconds + retrySeconds <= maxWaitSeconds;

    if (canRetry) {
      totalWaitedSeconds += retrySeconds;
      onRetry({ action, attempt, retryAfterSeconds: retrySeconds });
      await sleep(retrySeconds * 1000);
      continue;
    }

    const message = String(data.error || data.message || 'Request failed');
    throw new Error(action + ' HTTP ' + status + ' ' + JSON.stringify({
      ...data,
      retryAfter: data.retryAfter ?? result?.retryAfter ?? undefined,
    }).slice(0, 500) + (rateLimited && isSafeRetry(action, data)
      ? ' (automatic retry budget exhausted or reset exceeds job budget)'
      : ''));
  }

  throw new Error(action + ' exhausted its bounded rate-limit retry budget');
}
