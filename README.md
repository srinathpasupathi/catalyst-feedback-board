# Feedback board on Catalyst by Zoho

A public feedback board on [Catalyst by Zoho](https://catalyst.zoho.com/): visitors add ideas and vote for them without an account, and you approve, plan or hide them.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

- One vote per visitor and idea, decided by a unique row. [What "one visitor" means here](#what-one-visitor-means) is less than you may hope.
- Totals are counted from the vote rows. There is no counter that could be wrong.
- New ideas wait for you by default. A small moderation page is included.
- Daily limits against spam.
- Text from visitors is only ever shown as text.

```text
browser (client/)                      Catalyst web client hosting
   index.html  the board
   admin.html  moderation, with an admin key
   |  fetch /server/board_api/...
   v
board_api (functions/)                 Advanced I/O function, Node 24
   v
BoardIdeas, BoardVotes, BoardPlaces    Data Store tables
```

## Status

Tested locally with 24 automated tests, and on 25 December 2026 on a live Catalyst project (Development environment, India data centre). Commands and outputs are in [RESULTS.md](RESULTS.md).

- **Live:** the function with all its routes, the three tables, overlapping votes and ideas, the vote totals, the limits with a made-up `x-forwarded-for`, and the cleanup.
- **Live, but not through web client hosting:** the test project's one web client was in use, so both pages were served by a separate test function on the project's own domain. The board was used there at 1280 and 375 pixels width, and its Content Security Policy did its work.
- **Only local:** moderation with the right key in the page (the same routes were called directly on the live project), and the behaviour when an answer gets lost. The local tests use the real `@zcatalyst` packages against a small fake of the Catalyst API (`dev/fake-catalyst.js`).
- **Not tested:** deploying `client/` to web client hosting, the Production environment, other data centres, and real traffic.

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` serves the board on `http://127.0.0.1:3000` with data in memory, and prints an admin key for the moderation page.

## Set it up yourself

### 1. Tables

Create three tables in Data Store. Tick Is Unique when you create the column: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). Make every column mandatory except `idea_details`.

`BoardIdeas`

| Column | Type | Settings |
|---|---|---|
| `idea_id` | Var Char, 36 | **Is Unique** |
| `author_hash` | Var Char, 64 | |
| `idea_title` | Var Char, 100 | |
| `idea_details` | Text | **not** mandatory |
| `idea_state` | Var Char, 10 | `pending`, `open`, `planned`, `done` or `hidden` |
| `created_ms` | BigInt | |

`BoardVotes`

| Column | Type | Settings |
|---|---|---|
| `vote_key` | Var Char, 110 | **Is Unique**, idea and visitor |
| `idea_id` | Var Char, 36 | |
| `visitor_hash` | Var Char, 64 | |
| `created_ms` | BigInt | |

`BoardPlaces`, for the daily limits

| Column | Type | Settings |
|---|---|---|
| `place_key` | Var Char, 110 | **Is Unique** |
| `place_scope` | Var Char, 100 | |
| `place_day` | Int | for example 20261225 |

For all three, open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. A new table can have Select switched on for that role, and ideas that wait for approval are in there.

### 2. Keys

```bash
npm run keys
```

This writes `functions/board_api/catalyst-config.json`, which Git ignores, and prints the admin key once. Keep it: only its hash is stored.

| Variable | Meaning |
|---|---|
| `ADMIN_KEY_HASH` | SHA-256 of the admin key. If it is missing, moderation is closed |
| `ADDRESS_SECRET` | 64 hex characters, for hashing network addresses |
| `NEW_IDEAS` | `open` shows new ideas at once. Anything else makes them wait for you |

The daily limits are in `functions/board_api/limits.json`.

### 3. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy
```

Check afterwards that the content of `catalyst.json` is unchanged. The board is at the address of your web client, which ends in `/app/index.html`. Moderation is at `/app/admin.html`.

A project has one web client, and it keeps its first name. If yours already has one, this deploy replaces that page.

### 4. Check it

1. Add an idea, approve it on the moderation page, and vote for it twice in the same browser. The second click takes the vote back.
2. Look at the function log. If it says `No x-forwarded-for header`, the limits per network address do not work in your setup.

## API

All paths start with `/server/board_api`. `VISITOR` is 32 random bytes in base64url. The page makes one and keeps it.

```bash
API=http://127.0.0.1:3000/server/board_api
VISITOR=$(node -p 'crypto.randomBytes(32).toString("base64url")')
ID=$(node -p 'crypto.randomUUID()')
ADMIN=the-admin-key

curl $API/ideas -H "x-visitor-id: $VISITOR" -H 'Content-Type: application/json' \
  -d "{\"id\":\"$ID\",\"title\":\"Dark mode\",\"details\":\"For the evening\"}"

curl $API/admin/ideas/$ID -H "x-admin-key: $ADMIN" -H 'Content-Type: application/json' -d '{"state":"open"}'
curl $API/ideas/$ID/vote -H "x-visitor-id: $VISITOR" -H 'Content-Type: application/json' -d '{}'
curl $API/ideas -H "x-visitor-id: $VISITOR"
```

| Route | Who | Result |
|---|---|---|
| `GET /ideas` | everyone | the newest 200 public ideas with totals, and `voted` if you send your visitor id |
| `POST /ideas` | everyone | 201, or 200 if this idea was already saved, or 429 |
| `POST /ideas/ID/vote` | everyone | `{"voted":true,"votes":5}`. The same again changes nothing |
| `POST /ideas/ID/unvote` | everyone | takes your vote back |
| `GET /admin/ideas?state=pending&page=1` | admin key | 100 per page, oldest first |
| `POST /admin/ideas/ID` | admin key | sets `state` |
| `POST /admin/cleanup` | admin key | deletes rows of `BoardPlaces` from earlier days, up to 1,000 per call. `"more": true` means call again |

People can vote on `open` and `planned` ideas. `done` ideas are shown without voting. `hidden` and `pending` ones are not shown at all.

## What "one visitor" means

There is no sign-in, so the board does not know people. It knows a random number that the page stores in the browser.

**It does:**

- stop double clicks, repeated requests and two tabs from counting twice, also when they arrive at the same moment;
- let the same browser see and take back its own votes.

**It does not:**

- notice the same person in another browser, on another device, in a private window, or after clearing the site data. Each of these is a new visitor;
- stop a script that makes up a new number for every vote. Only the limit per network address slows that down: with the default, one address can still give an idea 60 votes a day;
- tell two people apart who share one browser. They share one vote.

So read the totals as interest, not as a ballot. If votes decide something, require [Catalyst Authentication](https://docs.catalyst.zoho.com/en/cloud-scale/help/authentication/introduction/) and build `vote_key` from the user ID instead of the visitor hash. The rest can stay as it is. Even then it is one vote per account, not per person.

## How votes are counted

`vote_key` is the idea and the visitor together, and the column is unique. Of several requests that arrive together, one insert succeeds, and the others find that the vote is there. The total is `COUNT(ROWID)` over those rows, so it cannot differ from them.

Measured on 25 December 2026 in the Development environment, with the code of this repo: 20 overlapping votes of one visitor added one row, in each of 6 runs. That is an observation, not a documented guarantee.

Do not replace this with "look for a vote, then add one", or with an UPDATE. A conditional UPDATE is not a lock; use an insert into a unique column.

## Spam limits

| Limit per day (UTC) | Default |
|---|---|
| Ideas per visitor | 3 |
| Ideas per network address | 10 |
| Ideas for the whole board | 100 |
| Votes per network address | 60 |

Each allowed action takes one numbered row with a unique key, so requests that arrive together cannot share a place. Taking a vote back does not return the place. Requests of one visitor that overlap can use a place each, although they add one vote. The limits are then stricter than the numbers say, never looser.

- The limit per visitor stops impatient people, not scripts.
- **The network address is a weak signal.** It is the last entry of `x-forwarded-for`. Catalyst keeps what the caller sent in this header and adds an address at the end (measured on 25 December 2026 in the Development environment, not a documented guarantee), so never use the first entry: anyone can make it up. Someone with many addresses still gets around the limit. It also puts everyone in one office or on one mobile network together: raise the limits if real people hit them.
- One vote per visitor and idea does not depend on the address. The address only limits how many new visitors a script can make up.
- The limit for the whole board always holds. The price is that a script can use it up, and then nobody can add an idea until the next day.
- Addresses are stored only as a keyed hash that changes every day.

Because new ideas wait for you, spam costs you time but does not reach the public. For more protection, look at throttling in the [API Gateway](https://docs.catalyst.zoho.com/en/cloud-scale/help/api-gateway/key-concepts/) or add a CAPTCHA.

## Showing text from strangers

Text is stored as typed and **not** escaped in the API. Whoever shows it has to treat it as text. The pages here use `textContent` only, never `innerHTML`, and a test checks that. A Content Security Policy blocks inline scripts as a second line. Links are not made clickable, which also makes spam less useful. Characters that are invisible or reverse the direction of the text around them are removed.

If you show ideas somewhere else, for example in an email, escape them there.

## Things that can catch you out

- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` without a version quietly installs 0.0.4. The versions here are pinned; keep them pinned.
- **A forgotten Is Unique.** The function checks the three columns before it saves anything, and names the missing one in the log.
- **Upper and lower case.** `=` in a ZCQL query ignores it, a unique column does not (measured on 25 December 2026 in the Development environment). All ids and hashes here are in lower case.
- **The board shows the newest 200 public ideas.** Older ones are not listed, whatever their votes. Hide or finish ideas, or add pages.
- **Hidden is not deleted.** If a text has to go, for example because it names a person, delete its row in `BoardIdeas` and the rows with its `idea_id` in `BoardVotes`.
- **Two kinds of 429.** The board answers 429 with `limit_reached` when a daily limit is used up. Catalyst itself can answer 429 when many requests arrive at once: 14 of 60 did in a test that sent 20 at a time. Those never reached the function, so they can be sent again.
- **Cookies.** The code here sets none, but Catalyst adds a technical cookie to its answers. Keep that in mind for your privacy notice.
- **One admin key, no names.** The board does not record who changed a state. If two moderators change the same idea, the later change stays.
- **`BoardPlaces` grows** by one row per vote and three per idea. Call `/admin/cleanup` now and then.

## When not to use this

You need comments, accounts, merged duplicates, or votes that count as a decision. Use a finished product such as [Fider](https://github.com/getfider/fider). Use this when you want a small board that you can change, or a pattern for one row per person and thing.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-appointment-booking](https://github.com/srinathpasupathi/catalyst-appointment-booking): take bookings without double booking
- [catalyst-expense-approvals](https://github.com/srinathpasupathi/catalyst-expense-approvals): submit, approve and reject expenses with an audit trail
- [catalyst-helpdesk](https://github.com/srinathpasupathi/catalyst-helpdesk): tickets, replies and internal notes
- [catalyst-leave-requests](https://github.com/srinathpasupathi/catalyst-leave-requests): let people ask for days off and keep every balance right

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
