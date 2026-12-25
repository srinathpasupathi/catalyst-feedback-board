# Test results

What was run against a live Catalyst project, with the parts that were not covered.
I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

## Setup

| | |
|---|---|
| Test date | 25 December 2026 |
| Catalyst environment | Development, India data centre |
| Function | `board_api`, Advanced I/O, stack `node24` |
| Data | Made-up ideas and votes |

These are observations from one day, not documented guarantees.

## Local tests

```text
$ npm run setup && npm test
tests 24
pass 24
fail 0
```

To see that the tests can fail, the function was changed to use the first entry of `x-forwarded-for`. The test "a made-up x-forwarded-for does not get around the limits per address" failed. The change was then undone.

## Deploy

```text
$ npm run keys
$ catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
$ catalyst deploy --only functions:board_api --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
DEPLOYMENT SUCCESSFUL: board_api
```

## API

`API` is `https://YOUR_APP_DOMAIN/server/board_api`.

| Request | Answer |
|---|---|
| `GET /ideas` on an empty board | 200, `{"ideas":[]}` |
| `POST /ideas` without `details` | 201, `{"id":"...","state":"pending"}`. The empty Text column is no problem |
| The same idea again | 200, same id |
| The same id with another title | 409 `id_used` |
| `POST /ideas` without `x-visitor-id` | 400 |
| Vote on an idea that waits for approval | 404 |
| `GET /admin/ideas` with no key and with a wrong key | 401 |
| `GET /admin/ideas` with the key | 200, both waiting ideas, oldest first |
| Approve, then vote | 200, `{"voted":true,"votes":1}` |
| The same vote again | 200, `{"voted":true,"votes":1}` |
| Vote of a second visitor | 200, `{"voted":true,"votes":2}` |
| Take the vote back, twice | 200, `{"voted":false,"votes":1}` both times |
| Vote on a `done` idea | 409 `voting_closed` |
| Vote on a `hidden` idea | 404 |
| Body as `text/plain` | 415 |
| Broken JSON | 400 |
| 20,000 characters of details | 413 |
| `state=open' OR '1'='1` | 400 |

`x-visitor-id` and `x-admin-key` reach the function. A title with quotes, `<b>` and an emoji came back as it was typed.

## Votes that overlap

| Test | Result |
|---|---|
| 20 calls of `vote` for one visitor, started together inside one test function and held back until all had looked for an earlier vote | One row in each of 6 runs. The other 19 inserts were reported as duplicates, and all 20 callers got "voted" |
| 20 HTTP requests of one visitor at once, 3 runs | The total went up by one in each run. 46 requests were answered with 200. 14 got a 429 from Catalyst before they reached the function |
| 20 new ideas of one visitor at once, 3 runs | 3 saved and 17 refused with `limit_reached` in each run. 3 is the daily limit |

## Totals

`getAllColumns()` reports `is_unique` as `true` for the three key columns and as `false` for the others, so the check before saving works.

A row of the query with `GROUP BY` looks like this:

```json
{"BoardVotes":{"COUNT(ROWID)":"2","idea_id":"..."}}
```

With 60 more ideas and 330 more votes, all 60 totals in `GET /ideas` were right.

## A made-up network address

75 votes were sent from one computer, each with a new visitor id and a new made-up `x-forwarded-for`. That address had used 24 of its 60 places.

```text
200                 36
429 limit_reached   39
```

The first refusal came after exactly the 36 places that were left. So the made-up entries did not help. The test also shows what the limit does not do: one computer with made-up visitor ids can give 60 votes a day.

## Cleanup

| Test | Result |
|---|---|
| 1,250 rows of an earlier day | First call `{"deleted":1000,"more":true}`, second `{"deleted":250,"more":false}`, third `{"deleted":0,"more":false}` |
| 450 rows and two cleanups at once | Both answered 200, and nothing was left |
| Rows of the same day | Kept |

Two cleanups at once can both count the same row in `deleted`.

## Pages

The web client of the test project was in use by something else. So a separate test function served the files of `client/` on the project's domain, with the same Content Security Policy tag.

- Reading, voting and adding an idea worked at 1280 and at 375 pixels width, without sideways scrolling, also with a title of 95 letters without a space.
- A title with `<img onerror>` and `<script>` was shown as text.
- An inline script, an inline style and a request to another site were each blocked by the policy.
- The moderation page loaded there and showed "Wrong or missing admin key" for a wrong key. Moderating with the right key was done in the page on the local server.

## Not tested

- Deploying `client/` to web client hosting
- Production environment and other data centres
- A lost answer from Catalyst (covered by local tests only)
- Real visitors and long running use
