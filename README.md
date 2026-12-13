# Broadside: Iron Seas

[![competition](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/gshop0164-commits/tactics-14dec-e-broadside/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/gshop0164-commits/tactics-14dec-e-broadside/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600)

Naval turn-based tactics. Three ironclads against four pirate raiders among
islands and reefs — and **heading is everything**.

- **Broadsides fire from the flanks** (range 3); ahead is only a weak bow
  chaser, astern you cannot fire at all. Arc tiles are shaded on the sea.
- **Sailing costs sail points:** tacking +1, backwards +2, beating into the
  wind +1, turning in place 1. The **wind veers** every three turns.
- **Raking fire:** shoot along a foe's keel from bow or stern for +50%.
  Bow chasers shred rigging (-2 sail next turn). Ram a foe you face.
- Repair under way, reefs bite, islands block shot and sail.
- Pirate AI manoeuvres for its own broadsides and repairs when hurt.
- Cannon volleys with smoke, wakes, wind compass, ship's log.
  Mouse + keyboard (Tab / Q / E / Space / R / H).

## Play

```sh
node serve.ts        # http://localhost:8080
```

Or open `game/index.html` — plain static files, no build, no network.

## Hand in

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

MIT licensed. Original code, art and names.
