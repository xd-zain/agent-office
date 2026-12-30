# Agent Office

A live 3D office that shows what your Claude Code sessions are doing.

![The office in demo mode: small 3D people at desks, two robots in the server room and one worker waving in the Needs you area](docs/demo.png)

*Demo mode, with made-up workers.*

## Open it

1. Install [Node.js](https://nodejs.org).
2. Choose **Code > Download ZIP** on this page and unzip it.
3. Double-click `Agent Office.cmd`. Close the black window to stop it.

It shows the Claude Code sessions running on your own computer, at
http://localhost:4317. Other computers can't open it. No sessions running?
Press **Play demo** to see it with made-up workers.

Only tested on Windows 11. On Mac or Linux, `node server.mjs --open` may work.

It reads Claude Code's internal files, so a Claude Code update could break it.
This is an unofficial project, not made or endorsed by Anthropic.

## Who goes where

| Place | What the worker is doing |
|---|---|
| Desk | Thinking, writing, editing files |
| Library | Reading and searching files |
| Server room | Running commands |
| Web room | Browsing and web search |
| Connections | Slack, Drive, WordPress and other connected tools |
| Planning | Updating its to-do list, shown on the board |
| Agent dock | Starting helper agents (the small robots) |
| Needs you | Waiting for your answer or permission |
| Break area | Finished, waiting for your next task |

It only reads files in your `.claude` folder and never changes them. Commands and
full web addresses are not sent to the page, because they can contain passwords.
`AGENT_OFFICE_PORT` changes the port.

3D engine: three.js (MIT licence, in `public/vendor`).

MIT licence, see `LICENSE`.
