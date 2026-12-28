export async function readApiErrorMessage(
  response: Pick<Response, "json">,
  fallback: string,
): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      body !== null &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string" &&
      body.error.trim()
    ) {
      return body.error;
    }
  } catch {
    // A non-JSON error response still uses the caller's safe fallback.
  }
  return fallback;
}
