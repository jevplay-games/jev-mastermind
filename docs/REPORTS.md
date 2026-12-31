# Reports, the Jev log and Jagged files

Reports reads what matches already store. It adds no table, column or model call, and it never changes a match. On the live site Google Analytics counts which sections are opened and which file types are exported, never their contents ([event plan](GOOGLE-ANALYTICS.md)).

## Who can see what

| Scope | Contains | Access |
|---|---|---|
| My record, newest 500 matches per page | Matches, turns, Jev log | The session or Discord account that owns the matches |
| World, newest 2,000 verified ranked results | Player names and per-match summaries | Any session, like the world leaderboard |
| Discord server, channel | The same, limited to the session's verified launch context | Signed in, with a fresh `/play` launch |

Shared scopes return no match, turn, account, server or channel id. Decision audits are reduced to per-match counts and means inside SQLite. A player is named by display name and a keyed code. The code is made for one scope and place, works only as a Reports filter there, and cannot be turned back into an account or match. When one player is selected there is no trend, so their playing days are not shown. Practice, local and fallback matches never reach shared scopes. `/api/leaderboards` follows the same rule: rows carry `isYou`, not an account id.

## Measures

- **Win rate** is wins divided by finished matches, forfeits included. The interval is a 95% Wilson interval.
- **Guesses** uses the stored cost. 11 means the code was not found, or the match was forfeited. "Codes found" leaves forfeits out.
- **Jev decisions** are moves with source `jev`. Forced, fallback and local moves are counted apart and never enter confidence, quality or latency.
- **Matched best evidence** uses the stored rank of the chosen code among the codes Jev was offered, by expected codes left. Shortfall counts places below the best. Easy sends Jev no such measure, so those turns are not compared. This judges one guess at a time; it is not proof of the best plan.
- **Confidence** is how concentrated Jev's answer was. It is not a chance of solving or winning.
- **Latency** is the whole decision as the server timed it, retries included. My record gives percentiles. Shared scopes give means weighted by decisions, because percentiles of summaries cannot be combined.
- **Trend** is by UTC day, or by UTC week once a selection spans more than 60 days. A gap means the measure was not recorded.

A value that was not stored reads "Not recorded" or a dash, never zero. A match in progress is listed, but its turns stay closed until it ends.

## Jev log

`GET /api/reports/matches/:id/log` opens when the match ends. It rebuilds each opponent turn from the opponent's own guesses and answers, and reads neither secret code. Option measures are worked out again only when the current policy gives exactly the stored option list. The question text is shown only when a rebuilt request has the same SHA-256 as the one that was sent, under the current or the pre-rename game id. Anything else is listed under "Not recorded".

From this version a decision also stores `attemptLog`, the HTTP status and time of each request to Jev. The time runs until the reply starts. Older turns lack it, and the log says so. Jev's raw pick is not stored; it is known unless codes tied for the top probability, and then the log says that too.

## Jagged files

`POST /api/reports/matches/:id/evidence` with `{turn, expectedActionId, reason}` returns a file for the player to read and download. It needs the owner, a CSRF token, a finished match, a turn that Jev chose, and a different legal code, given as an option id or four letters. Nothing is stored or sent.

The server builds the file from named fields only (`evidenceOf` in `server/reports.js`):

- game, difficulty, and rules, prompt, policy and model versions
- the guess number, Jev's earlier guesses and their answers, how many codes were possible, and the options in order with their measures and probabilities
- the question text and fingerprint, Jev's choice, the move played, ties, confidence, comparison with the offered options
- timing, and each request's status, time, error code and token counts
- the answer, how many codes were left, and whether and when Jev found the code
- the player's better code and reason, and what was not recorded

It names neither secret code as such, and holds nothing of the player's own leg or result. It has no match, account, session, server, channel or request id, no name, salt, commitment, key, date or raw provider reply. Before replying, the server also checks the finished text against the private values of that match and refuses if any appears. Emails, links, mentions, long numbers, key-like strings and the player's own display name are cut from the reason, and the page says how many parts were cut.

## Changing scope

Changing scope or a filter clears every section at once, a refused scope leaves no earlier rows behind, and a late answer to an earlier request is dropped. The leaderboard does the same.
