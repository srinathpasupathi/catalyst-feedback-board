# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this feedback board in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-feedback-board

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Check that Node is version 22 or later, then run "npm run setup" and "npm test". Stop if a test fails.
3. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
4. Show me my Catalyst projects and ask which one to use. Do not pick one yourself. Ask if the project already has a web client, because a deploy replaces it.
5. Walk me through README step 1 in the console: three tables with every column, Is Unique on BoardIdeas.idea_id, BoardVotes.vote_key and BoardPlaces.place_key, and no table permissions for App User. Create these for me only if you have a tool for it, and show me the list first.
6. Ask me to run "npm run keys" myself and to keep the admin key. Do not read or print the file it writes.
7. Ask me if new ideas should wait for my approval (the default) and if the daily limits in limits.json fit.
8. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
9. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy".
10. Go through README step 4 with me. Then tell me in your own words what "one vote per visitor" does not cover.

Keep the unique columns, the counting from rows and the pinned @zcatalyst versions as they are.

Changes I want: (none)
```
