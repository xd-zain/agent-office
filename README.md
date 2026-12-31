# Agent Office

A live 3D office that shows what your Claude Code sessions are doing.

![The office at eye level: people at oak desks under ceiling lights, a bookcase, plants, and a marble bust in front](docs/demo.png)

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
| Agent dock | Starting helper agents (people too, or small robots in Smooth) |
| Needs you | Waiting for your answer or permission |
| Break area | Finished, waiting for your next task |

## Graphics

Pick a level at the top right. The picture gets softer by itself when the computer can't keep up.

| Level | What you get |
|---|---|
| Smooth | The simple block look. Best for old computers and battery life |
| Real | Realistic people, motion capture, oak and plaster interior, baked light, soft shadows, city view. The default on built-in graphics |
| Cinema | Everything in Real, plus mirror floors, live reflections, sunbeams, steam and heat haze. Best with a separate graphics card |

Things to try in Real and Cinema:

- Click the pond, a plant or a hanging cloth.
- Watch the metal sculpture: it has one petal for each person at work (2 to 9).
- Watch the pond: each new step an agent takes drops a pebble in.

If your system asks for reduced motion, camera shake, wind and idle movement are off.

## Privacy

It only reads files in your `.claude` folder and never changes them. Commands and
full web addresses are not sent to the page, because they can contain passwords.
`AGENT_OFFICE_PORT` changes the port.

## Credits

- People and motion capture: [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) (MIT licence, in `public/assets/people`),
  converted to compact GLB files with an added lanyard.
- 3D engine: [three.js](https://threejs.org) (MIT licence, in `public/vendor`).
- Scanned textures, plants, bust and sky light: [Poly Haven](https://polyhaven.com) (CC0, in `public/assets`):
  Laminate Floor 02, Oak Veneer 01, Painted Plaster Wall, Dirty Carpet, Hessian 230, Potted Plant 02, Potted Plant 04,
  Marble Bust 01, Lebombo. The city, furniture and desk items are made in code.

MIT licence, see `LICENSE`.
