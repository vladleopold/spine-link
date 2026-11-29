const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_MAX_WAIT_SECONDS = 60 * 60;

function defaultSleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function retryAfterSeconds(response: Response, payload: Record<string, unknown>): number | null {
  const header = response.headers.get('Retry-After');
  const headerSeconds = Number(header);
  if (Number.isFinite(headerSeconds) && headerSeconds > 0) return Math.ceil(headerSeconds);
  if (header) {
    const dateDelay = Date.parse(header) - Date.now();
    if (Number.isFinite(dateDelay) && dateDelay > 0) return Math.ceil(dateDelay / 1000);
  }
  const bodySeconds = Number(payload.retryAfter);
  return Number.isFinite(bodySeconds) && bodySeconds > 0 ? Math.ceil(bodySeconds) : null;
}

/**
 * Retry the atomic upload finalizer only when GitHub rejected its very first
 * index read. Replaying after any write/dispatch could duplicate publication.
 */
export async function retryPreCommitRateLimitedFinalization(
  invoke: () => Promise<Response>,
  {
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    maxWaitSeconds = DEFAULT_MAX_WAIT_SECONDS,
    sleep = defaultSleep,
    onRetry = () => {},
  }: {
    maxAttempts?: number;
    maxWaitSeconds?: number;
    sleep?: (ms: number) => Promise<void>;
    onRetry?: (detail: { attempt: number; retryAfterSeconds: number }) => void;
  } = {},
): Promise<Response> {
  const attempts = Math.max(1, Math.min(5, Math.floor(Number(maxAttempts) || 1)));
  const waitBudget = Math.max(0, Number(maxWaitSeconds) || 0);
  let waitedSeconds = 0;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const response = await invoke();
    if (response.status !== 429) return response;

    const payload = await response.clone().json().catch(() => ({})) as Record<string, unknown>;
    const error = String(payload.error || '');
    const failedBeforeCommit = error.toLowerCase().startsWith('storage read failed for ') &&
      error.slice(0, error.indexOf(':')).toLowerCase().endsWith('/index.json');
    if (!failedBeforeCommit || attempt >= attempts) return response;

    const retrySeconds = retryAfterSeconds(response, payload);
    if (retrySeconds === null || waitedSeconds + retrySeconds > waitBudget) return response;

    waitedSeconds += retrySeconds;
    onRetry({ attempt, retryAfterSeconds: retrySeconds });
    await sleep(retrySeconds * 1000);
  }

  throw new Error('Upload finalization retry loop exhausted unexpectedly');
}
