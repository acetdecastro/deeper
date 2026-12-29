# Launch resilience • Phase 5A.2

**Keep C2 as an experimental reference. Hold the v1 economy decision.** Fast wins the simple timing score, but relies on extrapolated session counts and retains an abrupt discount. The new hybrid resists fresh bursts without a clock cliff. It still pays some people to wait, misses distributed openings and cannot safely absorb unrestricted prior-world balances. These are synthetic estimates from reviewed 5A.1, never live measurements.

Read [the protocol](launch-methodology.md), [fairness, continuity and service results](population-fairness.md) and [the decision and feasibility proposal](v1-launch-proposal.md). The offline dashboard and machine-readable evidence are generated from the protocol.

## Independent reproduction before tuning

I isolated the original 3ddff6a model, capped the day-zero offset range before drawing from the same random stream, and stopped its original experiment on crossing 35,000 m. No economy edits. Three seeds 1001–1003, 5,000 players. Median elapsed times below. Every one of the 24 individual timestamps in launch-reference.json must also match the new runner before publishing.

| Launch window | Original C | Original C with 5 s delay |
|---|---|---|
| 10 s | 37.141 s | 177.996 s |
| 60 s | 94.020 s | 259.272 s |
| 5 min | 12.206 h | 15.001 h |
| 15 min | 16.050 h | 16.092 h |

This confirms the collapse. The small differences from the review estimates do not change the conclusion. C prices the first minute at scale one. At ten seconds most first batches with a 30 s delay hit before the first update. Smaller early batches help but cannot fix that timing dependency. At 50,000 simultaneous entrants even quick crosses at six seconds. C2 prices the sender and every prior positive participant immediately.

## Opening windows at 5,000

Median hours to Mantle, three paired seeds. The final column includes only C2 completions.

| Window s | C | quick | fast | bounded | C2 | C2 days |
|---|---|---|---|---|---|---|
| 0 | 0.009 | 0.048 | 16 | 12.083 | 16.083 | 28.061 |
| 10 | 0.01 | 0.049 | 16.002 | 12.084 | 16.085 | 28.061 |
| 60 | 0.026 | 0.072 | 16.012 | 12.088 | 16.096 | 28.061 |
| 300 | 12.206 | 15.001 | 16.058 | 12.119 | 16.139 | 28.062 |
| 900 | 16.05 | 16.092 | 16.151 | 12.233 | 16.207 | 28.06 |
| 3600 | 16.397 | 16.431 | 16.467 | 12.813 | 16.265 | 28.053 |
| -1 | 16.283 | 16.292 | 16.311 | 13.502 | 8.576 | 27.85 |

## Paired outcomes

259 static launches plus 50 traffic changes per model. Counts include misses in denominator. Some launch windows repeat the same subsequent player schedules. This design weights cells by replication, not traffic likelihood.

| Model | Unfinished | <7 days | 14–30 d | Crust 12–24 h | Both | Min Crust s | Min finish d |
|---|---|---|---|---|---|---|---|
| C | 14 | 0 | 263 | 264 | 234 | 31 | 8.244 |
| quick | 14 | 0 | 265 | 266 | 236 | 6 | 19.25 |
| fast | 14 | 0 | 265 | 295 | 265 | 43200 | 19.25 |
| bounded | 14 | 0 | 262 | 295 | 262 | 43200 | 19.002 |
| C2 | 14 | 0 | 252 | 210 | 194 | 6724.254 | 19.25 |

## C2 extremes

Together then distributed for each roster, followed by changing traffic at 250. Five values give min / P10 / median / P90 / max conditional on crossing. Interior layer times are median days among finishes. Misses count incomplete worlds at day 60.

| Roster or event | n | Misses | Crust h | Mantle d | Core d | Total d |
|---|---|---|---|---|---|---|
| 1 same | 3 | 2 | 12.043 / 24.034 / 72 / 72.053 / 72.066 | 6.998 | 11.75 | 19.25 / 19.25 / 19.25 / 19.25 / 19.25 |
| 1 dist | 3 | 2 | 12.043 / 24.034 / 72 / 72.053 / 72.066 | 6.998 | 11.75 | 19.25 / 19.25 / 19.25 / 19.25 / 19.25 |
| 10 same | 3 | 0 | 20.16 / 20.936 / 24.039 / 25.18 / 25.465 | 11.079 | 17.062 | 28.438 / 28.579 / 29.143 / 32.361 / 33.165 |
| 10 dist | 3 | 0 | 14.665 / 16.349 / 23.084 / 23.111 / 23.118 | 11.118 | 17.062 | 28.441 / 28.582 / 29.143 / 32.143 / 32.893 |
| 25 same | 3 | 0 | 16 / 16.014 / 16.07 / 17.614 / 18 | 11.008 | 16.043 | 25.671 / 26.115 / 27.892 / 27.913 / 27.918 |
| 25 dist | 3 | 0 | 13.44 / 13.719 / 14.834 / 17.36 / 17.992 | 10.966 | 16.045 | 25.607 / 26.035 / 27.75 / 27.871 / 27.901 |
| 50 same | 3 | 0 | 16 / 16.409 / 18.047 / 22.886 / 24.096 | 11.426 | 16.623 | 24.907 / 25.686 / 28.8 / 30.116 / 30.445 |
| 50 dist | 3 | 0 | 11.458 / 12.733 / 17.834 / 17.96 / 17.992 | 11.381 | 16.646 | 24.768 / 25.57 / 28.776 / 30.051 / 30.37 |
| 100 same | 10 | 0 | 13.748 / 14.335 / 17.571 / 29.288 / 29.353 | 10.961 | 15.875 | 23.809 / 24.63 / 27.57 / 34.44 / 35.193 |
| 100 dist | 10 | 0 | 3.241 / 5.829 / 10.881 / 21.728 / 24.06 | 11.065 | 15.866 | 23.767 / 24.482 / 27.437 / 34.387 / 35.114 |
| 250 same | 3 | 0 | 18 / 18 / 18 / 18 / 18 | 11.163 | 16.185 | 27.504 / 27.623 / 28.098 / 28.332 / 28.391 |
| 250 dist | 3 | 0 | 9.44 / 9.771 / 11.095 / 12.126 / 12.384 | 11.291 | 16.171 | 27.384 / 27.484 / 27.885 / 28.18 / 28.254 |
| 500 same | 3 | 0 | 16.072 / 16.221 / 16.817 / 17.763 / 18 | 11.162 | 16.186 | 27.493 / 27.609 / 28.075 / 28.307 / 28.365 |
| 500 dist | 3 | 0 | 5.749 / 6.239 / 8.2 / 9.388 / 9.685 | 11.332 | 16.169 | 27.307 / 27.409 / 27.816 / 28.119 / 28.195 |
| 1000 same | 3 | 0 | 16.081 / 16.293 / 17.143 / 17.223 / 17.243 | 11.173 | 16.186 | 27.501 / 27.616 / 28.078 / 28.295 / 28.35 |
| 1000 dist | 3 | 0 | 7.634 / 7.702 / 7.974 / 8.145 / 8.187 | 11.348 | 16.164 | 27.311 / 27.418 / 27.844 / 28.075 / 28.133 |
| 5000 same | 3 | 0 | 16.063 / 16.067 / 16.083 / 16.119 / 16.128 | 11.211 | 16.18 | 27.495 / 27.608 / 28.061 / 28.289 / 28.346 |
| 5000 dist | 3 | 0 | 7.868 / 8.01 / 8.576 / 8.845 / 8.912 | 11.328 | 16.165 | 27.32 / 27.426 / 27.85 / 28.074 / 28.131 |
| 10000 same | 1 | 0 | 16.133 / 16.133 / 16.133 / 16.133 / 16.133 | 11.221 | 16.458 | 28.352 / 28.352 / 28.352 / 28.352 / 28.352 |
| 10000 dist | 1 | 0 | 8.979 / 8.979 / 8.979 / 8.979 / 8.979 | 11.331 | 16.466 | 28.17 / 28.17 / 28.17 / 28.17 / 28.17 |
| 25000 same | 1 | 0 | 16.083 / 16.083 / 16.083 / 16.083 / 16.083 | 11.223 | 16.458 | 28.351 / 28.351 / 28.351 / 28.351 / 28.351 |
| 25000 dist | 1 | 0 | 8.832 / 8.832 / 8.832 / 8.832 / 8.832 | 11.33 | 16.471 | 28.17 / 28.17 / 28.17 / 28.17 / 28.17 |
| 50000 same | 1 | 0 | 16.083 / 16.083 / 16.083 / 16.083 / 16.083 | 11.222 | 16.458 | 28.35 / 28.35 / 28.35 / 28.35 / 28.35 |
| 50000 dist | 1 | 0 | 8.658 / 8.658 / 8.658 / 8.658 / 8.658 | 11.333 | 16.465 | 28.159 / 28.159 / 28.159 / 28.159 / 28.159 |
| viral24 | 10 | 0 | 3.428 / 4.557 / 16.363 / 29.237 / 31.109 | 11.958 | 16.107 | 26.161 / 26.538 / 28.992 / 29.696 / 30.846 |
| influencer | 10 | 0 | 4.485 / 5.438 / 16.302 / 32.26 / 35.178 | 12.127 | 16.18 | 25.712 / 26.737 / 29.034 / 29.937 / 31.362 |
| decline | 10 | 0 | 1.868 / 6.602 / 9.434 / 12.434 / 12.884 | 13.486 | 17.232 | 20.357 / 21.658 / 31.359 / 37.025 / 37.798 |
| spikes | 10 | 0 | 4.485 / 5.438 / 16.302 / 28.287 / 36 | 18.839 | 15.3 | 26.892 / 28.958 / 34.794 / 44.883 / 47.971 |
| return | 10 | 0 | 8 / 8 / 8 / 8.007 / 8.067 | 8.262 | 13.877 | 21.058 / 21.612 / 22.473 / 23.429 / 23.466 |

## Projection check

Absolute differences from 12 paired unsampled runs per model (500 and 1,000, together and distributed, three seeds).

| Model | Max Crust h | Finish abs days, five values | Target pair classification flips |
|---|---|---|---|
| C | 0 | 0.356 / 0.388 / 0.518 / 1.594 / 1.709 | 0 |
| quick | 0 | 0.356 / 0.384 / 0.518 / 1.594 / 1.704 | 0 |
| fast | 0 | 0.356 / 0.392 / 0.513 / 1.594 / 1.701 | 0 |
| bounded | 0 | 0.36 / 0.394 / 0.52 / 1.597 / 1.727 | 0 |
| C2 | 0 | 0.405 / 0.423 / 0.543 / 1.618 / 1.756 | 0 |

## Opening sensitivity

Median Crust hours, same three seeds. Exploratory reuse of data.

| N | Window s | 6 | 8 | 10 |
|---|---|---|---|---|
| 100 | 0 | 18 | 24.316 | 27.328 |
| 100 | -1 | 10.122 | 13.867 | 17.373 |
| 1000 | 0 | 17.143 | 20.083 | 25.892 |
| 1000 | -1 | 7.974 | 11.201 | 14.024 |
| 5000 | 0 | 16.083 | 19.72 | 25.568 |
| 5000 | -1 | 8.576 | 11.779 | 14.584 |

The 14 incomplete observations per model are the same two solo seeds repeated across seven windows. A solo offset is zero in the inherited planner. Repeating windows cannot establish a solo lower bound. All 309 C2 openings crossed, yet even the decline sample reached Mantle as early as 1.87 h. The seven-day minimum held empirically among completed panel runs only. No guaranteed minimum follows from a price schedule.

Opening 6 was frozen after a three-day pilot on seed 897. At 5,000 simultaneous / distributed it gave 17.02 / 9.61 h, while 10 gave 26.13 / 15.47 h. Prioritizing protection from short bursts without making concentrated Crust overlong trades away distributed exposure. The post-panel sensitivity suggests 8 is worth investigating, but reused seeds, misses on both sides and incomplete fairness coverage preclude promoting it. Repeated activity shocks can substantially extend Mantle and Core. More participants do not imply faster completion under responsive prices.
