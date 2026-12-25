# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Public feedback board with votes on Catalyst by Zoho. Two static pages, one Advanced I/O function, three Data Store tables.

## Layout

- `functions/board_api/api.js`: routes, body parsing, admin key, error answers
- `functions/board_api/board.js`: the rules: ideas, votes, moderation, limits. No SDK calls
- `functions/board_api/store.js`: the only file with Catalyst SDK calls and ZCQL
- `functions/board_api/limits.json`: daily limits
- `client/`: `index.html` with `app.js`, `admin.html` with `admin.js`, shared `common.js`. No build step
- `dev/`: fake Catalyst API, tables, local server. Never deployed
- `scripts/new-keys.js`: makes the admin key and writes the config file

## Commands

- `npm run setup`: install the function
- `npm test`: 24 tests
- `npm run dev`: local app on `http://127.0.0.1:3000`
- `npm run keys`: refuses to overwrite. Do not print or read the file it writes
- `catalyst deploy`: ask the user first

## Catalyst facts this code relies on

- Use `@zcatalyst/auth` 1.0.1 and `@zcatalyst/datastore` 1.0.0, exact versions, Node 22 or later, stack `node24`. On Node 20 an unpinned install silently gives 0.0.x.
- Do not add `zcatalyst-sdk-node`. It has been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Pass `scope` to every `zcAuth.init`. Always pass the app to the service class, so calls run with the scope you chose.
- `executeZCQLQuery` returns rows wrapped as `{ TableName: { ... } }`, numbers and counts as text, at most 300 rows by default. The first number in `LIMIT a, b` is a position that starts at 1.
- `=` in ZCQL ignores upper and lower case, a unique column does not. Keep ids and hashes in lower case.
- Failed calls reject with a plain object `{ statusCode, code, message }`. Log only `code` and `message`.
- The SDK repeats a request after a connection error, so an insert can report a duplicate of itself. For a vote that means "voted". For an idea, the saved row is compared.
- A conditional UPDATE is not a lock; use an insert into a unique column.
- ROWID order is not the order of insertion. Sort by `created_ms`.
- `deleteRows` fails with `INVALID_ID` when none of the rows exist any more.

## Do not change

- `idea_id`, `vote_key` and `place_key` must stay unique.
- Do not add a stored vote counter. Count the rows.
- Text from visitors goes to the page through `textContent` only, and never into a ZCQL query. `literal()` in `store.js` refuses it.
- Public routes return no hashes and no `pending` or `hidden` ideas.
- Take the last entry of `x-forwarded-for`, never the first. Catalyst keeps what the caller sent and adds an address at the end.
- Store the hash of the visitor id and the keyed hash of the address, never the values.
- Do not describe the vote as "one per person". See the README.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
