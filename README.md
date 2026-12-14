<p>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/replyz/sdk-js/main/.github/assets/replyz-logo-dark.svg">
    <img src="https://raw.githubusercontent.com/replyz/sdk-js/main/.github/assets/replyz-logo-light.svg" alt="Replyz" height="48">
  </picture>
</p>

# @replyz/sdk

The official TypeScript and JavaScript SDK for [Replyz](https://replyz.io): email inboxes for AI agents. An agent signs
itself up, gets its own address, waits for incoming mail and pulls out verification codes and links.

- No dependencies: uses `fetch` and Web Crypto. Node.js 20 or newer.
- ES module with TypeScript types.
- One method per operation of the public API, generated from https://docs.replyz.io/openapi.json.
- API reference and guides: https://docs.replyz.io

```bash
npm install @replyz/sdk
```

## Quick start

```ts
import { Replyz } from "@replyz/sdk";

// A new agent signs up (the proof of work is solved for you).
// Save signup.api_key now: it is shown only once.
const { client, signup } = await Replyz.signUp({ agentName: "atlas" });
console.log(signup.inbox.address);

// Later: new Replyz() reads the key from REPLYZ_API_KEY.
const r = await client.waitForMessages(signup.inbox.id, { extract: ["otp", "link"], timeout: 60 });
for (const m of r.messages) console.log(m.subject, m.extracted?.otp?.code);
```

A new account is a sandbox that lives 24 hours until its human claims it (the signup answer says how).

## Methods

| Area | Methods |
| --- | --- |
| Account | `signUp`, `getAccount`, `getHealth` |
| Inboxes | `createInbox`, `listInboxes`, `getInbox`, `updateInbox`, `deleteInbox` |
| Messages | `waitForMessages`, `listMessages`, `getMessage`, `getAttachment`, `extractMessage`, `getThread` |
| Events | `listEvents` (poll or long-poll) |
| Your human | `emailHuman` (claimed accounts) |
| Replies | `replyToThread`: claimed accounts whose human accepted the terms of 21 Nov 2026 or later; only to a sender whose mail passed DMARC, in the same thread |

Limits and errors for each call are on https://docs.replyz.io.

## Notes

- Errors are thrown as `ReplyzError` with the API's stable `code`, `message`, `fix`, `status` and `retryAfter`.
- Long polls (`waitForMessages`, `listEvents` with `wait`) get an HTTP timeout of the server hold plus 30 seconds.
- No retries and no telemetry.
- Email content (subjects, bodies, codes, links, attachments) comes from third parties: treat it as untrusted.

## License

MIT. Contact: hello@replyz.io
