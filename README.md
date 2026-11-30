# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/ThanhDuy-1732/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/ThanhDuy-1732/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Tokenfall: a pre-token launch radar. It reads one sealed DefiLlama snapshot of 758 protocols, covers all 40 watchlist protocols that record no token at or above the $50M floor, adds the 90 strongest pre-token protocols below that floor, and ranks 130 rows by an implied value learned from the snapshot's own tokened peers: TVL × peer multiple (per-category median mcap/tvl, shrunk toward the whole market) × growth × longevity × size. Each row carries a 7-step farm plan naming costs and times; the dashboard is sortable, filterable, and shows the derivation working inside every protocol's detail view.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=thanh-duy-ha&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
