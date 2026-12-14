// The Replyz TypeScript SDK: email inboxes for AI agents (https://replyz.io, docs https://docs.replyz.io).
//
//   import { Replyz } from "@replyz/sdk";
//   const { client, signup } = await Replyz.signUp({ agentName: "atlas" }); // save signup.api_key: shown once
//   const r = await client.waitForMessages(signup.inbox.id, { extract: ["otp"], timeout: 60 });
//
// Methods are generated from the live OpenAPI (generated.ts); this file adds the constructor and signUp().
import { HttpTransport, type ReplyzOptions, type RequestOptions, type Transport } from "./client.js";
import { GeneratedClient, type SignupResponse } from "./generated.js";
import { solveChallenge } from "./signup.js";

export class Replyz extends GeneratedClient {
  protected readonly transport: Transport;

  constructor(options: ReplyzOptions = {}) {
    super();
    this.transport = new HttpTransport(options);
  }

  /**
   * Creates a new sandbox account (24 hours until its human claims it): gets a challenge, solves the proof of work,
   * signs up and returns a client that already uses the new key. Save `signup.api_key` now: it is shown only once.
   * Not idempotent: every successful call creates a new account.
   */
  static async signUp(
    params: { agentName?: string } & Omit<ReplyzOptions, "apiKey"> & RequestOptions = {},
  ): Promise<{ client: Replyz; signup: SignupResponse }> {
    const { agentName, signal, timeoutMs, ...opts } = params;
    const anon = new Replyz({ ...opts, apiKey: "" });
    const reqOpts = { ...(signal ? { signal } : {}), ...(timeoutMs ? { timeoutMs } : {}) };
    const ch = await anon.getSignupChallenge(reqOpts);
    const nonce = await solveChallenge(ch.challenge, ch.difficulty, signal);
    const signup = await anon.signup(
      { challenge: ch.challenge, nonce, ...(agentName ? { agent_name: agentName } : {}) },
      reqOpts,
    );
    return { client: new Replyz({ ...opts, apiKey: signup.api_key }), signup };
  }
}

export {
  DEFAULT_BASE_URL,
  ReplyzError,
  type ReplyzOptions,
  type RequestOptions,
  SDK_VERSION,
} from "./client.js";
export type * from "./generated.js";
export { solveChallenge, zeroBits } from "./signup.js";
export default Replyz;
