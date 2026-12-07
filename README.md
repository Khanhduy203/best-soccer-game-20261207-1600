# Lantern League Soccer

![Competition](https://make.fun/badge/best-soccer-game-20261207-1600.svg)
![Rank](https://make.fun/badge/best-soccer-game-20261207-1600/Khanhduy203/best-soccer-game-20261207-1600/rank.svg)
![Reward](https://make.fun/badge/best-soccer-game-20261207-1600/Khanhduy203/best-soccer-game-20261207-1600/reward.svg)

An original soccer game for the [make.fun best soccer game bounty](https://make.fun/bounty/best-soccer-game-20261207-1600).

Six-a-side soccer under festival lanterns: you steer the amber
**Ember Foxes** against the teal **Tide Herons** in a full two-half
match — ninety minutes on the clock (one real second per minute),
kickoffs after every goal, sides swapped at half time, and a
full-time result screen with the goal log.

![Attacking the Tide goal](screenshots/1-cover.jpg)

## How to play

Open `game/index.html` in a desktop browser (or serve `game/` with any
static file server). No network requests, no build step.

| Input | Action |
| --- | --- |
| WASD / arrow keys | Move the highlighted player |
| Shift | Sprint (drains the stamina bar) |
| Space | Pass to the best-placed teammate |
| Mouse aim + click, or J | Shoot |
| Q / Tab | Switch to the teammate nearest the ball |
| X / K | Tackle the ball carrier |
| E | Forward pass |
| P / Esc | Pause |
| R | Restart the match |
| M | Mute |
| 1 / 2 / 3 (menu) | Easy / Normal / Hard |

## What is in the match

- **Two AI teams** of six (goalkeeper, two defenders, a midfielder,
  two forwards). Teammates hold a formation that shifts with the ball
  and make support runs; the nearest opponent presses the carrier
  while the rest contain goal-side.
- **Goalkeepers** track the ball across the mouth, rush breakaways,
  claim slow loose balls, and catch or parry shots depending on
  difficulty — then punt the ball back into play.
- **Ball physics** with friction, driven passes to a chosen receiver,
  interceptions, blocks, deflections and shots that can clang off
  the post.
- **Real restarts**: throw-ins, corners and goal kicks are awarded
  from the last touch; goals trigger a celebration, confetti and a
  kickoff for the conceding side.
- **Three difficulties** change opponent speed, pressing, tackling,
  shot accuracy and keeper reactions.
- **Presentation**: striped night pitch, crowd stands, swaying paper
  lanterns, floodlight glow, animated players with shirt numbers,
  ball trail, screen shake, and a scoreboard with clock and half.
- **Synthesised sound** via WebAudio — kicks, whistles, post, saves
  and goal cheers. No audio files.

## Screenshots

Real renders of the game (`?shot=1` to `?shot=4` stage each scene):

- `screenshots/1-cover.jpg` — an Ember attack, aim guide up
- `screenshots/2-menu.jpg` — title, difficulty select, controls
- `screenshots/3-goal.jpg` — goal celebration
- `screenshots/4-fulltime.jpg` — full-time result and goal log

## Repository layout

- `game/` — the static game (`index.html`, `style.css`, `game.js`)
- `screenshots/` — four JPEG renders of the game
- `main.ts` — Node 22 hand-in program (standard library only): copies
  `game/` and `screenshots/` to `MAKEFUN_OUTPUT_DIR` (or `/output`)
  and writes `dossier.json`
- `vendor/makefun-game.ts` — the kit's dossier library, unchanged

## Licence

MIT — see `LICENSE`.
