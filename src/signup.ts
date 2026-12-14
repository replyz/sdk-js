// Signup with the proof of work (GET /v1/signup/challenge, then POST /v1/signup), hand-written.
// For a junior dev: the rule is in the OpenAPI (getSignupChallenge): find a nonce of 1-32 letters/digits such that
// SHA-256("<challenge>:<nonce>") starts with `difficulty` zero bits. At difficulty 20 that is about a million hashes:
// a few seconds with Web Crypto. Nothing here is secret: the server checks the work.

/** Leading zero bits of a digest. */
export function zeroBits(digest: Uint8Array): number {
  let bits = 0;
  for (const byte of digest) {
    if (byte === 0) {
      bits += 8;
      continue;
    }
    return bits + Math.clz32(byte) - 24;
  }
  return bits;
}

/** Finds a nonce for a challenge (base-36 counter, as the docs' example). `signal` stops it. */
export async function solveChallenge(
  challenge: string,
  difficulty: number,
  signal?: AbortSignal,
): Promise<string> {
  const enc = new TextEncoder();
  for (let i = 0; ; i++) {
    if (i % 4096 === 0 && signal?.aborted) throw signal.reason ?? new Error("aborted");
    const nonce = i.toString(36);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`${challenge}:${nonce}`)));
    if (zeroBits(digest) >= difficulty) return nonce;
  }
}
