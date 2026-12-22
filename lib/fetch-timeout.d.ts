export declare function fetchWithTimeout(
  input: RequestInfo | URL,
  init?: RequestInit,
  timeoutMs?: number,
  fetchImpl?: typeof fetch,
): Promise<Response>;
