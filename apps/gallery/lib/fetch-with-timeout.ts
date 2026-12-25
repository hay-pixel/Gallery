/** React Native-compatible cancellation from the older hosted client. */
export async function fetchWithTimeout(
  input: RequestInfo | URL, options: RequestInit = {}, timeoutMs = 20000,
): Promise<Response> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (options.signal?.aborted) cancel();
  options.signal?.addEventListener("abort", cancel);
  const timer = setTimeout(cancel, timeoutMs);
  try { return await fetch(input, { ...options, signal: controller.signal }); }
  finally { clearTimeout(timer); options.signal?.removeEventListener("abort", cancel); }
}
