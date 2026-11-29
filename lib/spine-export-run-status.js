const DEFAULT_ATTEMPTS = 4;
const DEFAULT_DELAY_MS = 400;
const PRIVATE_EXPORT_WORKFLOW = '.github/workflows/recover-yanshi-spine-export.yml';

function apiHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + token,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

/**
 * Inspect only the private workflow run created for this exact upload.
 * A completed job with runner_id=0 and no steps is an executor-allocation
 * failure, not a Spine Editor conversion failure.
 */
export async function inspectPrivateSpineExportRun({
  fetchImpl = globalThis.fetch,
  token,
  repository,
  uploadId,
  dispatchedAt = Date.now(),
  attempts = DEFAULT_ATTEMPTS,
  delayMs = DEFAULT_DELAY_MS,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
} = {}) {
  const parts = String(repository || '').split('/');
  const id = String(uploadId || '').trim();
  if (typeof fetchImpl !== 'function' || !token || parts.length !== 2 ||
      !/^[A-Za-z0-9-]{1,39}$/.test(parts[0]) ||
      !/^[A-Za-z0-9._-]{1,100}$/.test(parts[1]) || !id) {
    return { status: 'unavailable' };
  }

  const root = 'https://api.github.com/repos/' + parts[0] + '/' + parts[1];
  const headers = apiHeaders(token);
  const expectedTitle = 'Licensed Spine export ' + id;
  const maxAttempts = Math.max(1, Math.min(5, Math.floor(Number(attempts) || 1)));

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let runsResponse;
    try {
      runsResponse = await fetchImpl(root + '/actions/runs?event=repository_dispatch&per_page=50', {
        headers,
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      return { status: 'unavailable' };
    }
    if (!runsResponse.ok) return { status: 'unavailable', httpStatus: runsResponse.status };

    const payload = await runsResponse.json().catch(() => ({}));
    const runs = Array.isArray(payload?.workflow_runs) ? payload.workflow_runs : [];
    const run = runs
      .filter(item => item?.event === 'repository_dispatch' &&
        item?.path === PRIVATE_EXPORT_WORKFLOW &&
        item?.display_title === expectedTitle)
      .sort((a, b) => Date.parse(b?.created_at || '') - Date.parse(a?.created_at || ''))[0];

    if (run) {
      const createdAt = Date.parse(run.created_at || '');
      if (Number.isFinite(createdAt) && createdAt < Number(dispatchedAt) - 10_000) {
        return { status: 'not-found' };
      }
      if (run.status !== 'completed') {
        return { status: 'running', runId: run.id };
      }
      if (run.conclusion === 'success') {
        return { status: 'completed', runId: run.id };
      }

      let jobsResponse;
      try {
        jobsResponse = await fetchImpl(root + '/actions/runs/' + encodeURIComponent(String(run.id)) + '/jobs?per_page=50', {
          headers,
          signal: AbortSignal.timeout(8000),
        });
      } catch {
        return { status: 'unavailable', runId: run.id };
      }
      if (!jobsResponse.ok) return { status: 'unavailable', runId: run.id, httpStatus: jobsResponse.status };
      const jobPayload = await jobsResponse.json().catch(() => ({}));
      const jobs = Array.isArray(jobPayload?.jobs) ? jobPayload.jobs : [];
      const runnerWasNeverAllocated = jobs.some(job =>
        job?.status === 'completed' &&
        job?.conclusion === 'failure' &&
        Number(job?.runner_id) === 0 &&
        Array.isArray(job?.steps) &&
        job.steps.length === 0,
      );
      return {
        status: runnerWasNeverAllocated ? 'runner-unavailable' : 'failed',
        runId: run.id,
      };
    }

    if (attempt < maxAttempts - 1) await sleep(Math.max(0, Number(delayMs) || 0));
  }

  return { status: 'not-found' };
}
