# How long does the world last?

Under the assumed stable mix even 50 scheduled daily players finish in about three days. For 500 the median is under one day. The first decisive product question is what happens to people arriving after completion. All numbers are synthetic. See [methods](simulation-methodology.md) for session assumptions and [policy](v1-balance-recommendation.md) for options.

## Capacity versus exposure

Numbers in the first column are registered panel sizes. Stable schedules everyone daily. Other schedules expose only part of that panel. DAU is the busiest **observed** day, peak counts overlapping sessions. Arrivals count unique first sessions by layer. Shares measure elapsed time, including idle gaps. Each column is a separate three-seed median so counts may differ by rounding or seed. Times use s, m, h and d. A dash means no observed crossing. Ranges cover finishers only.

|Panel|Joined|DAU|Peak|Arrivals Crust / Mantle / Core|Time % C / M / Core|Finishes and range|
|---|---|---|---|---|---|---|
|stable 1|1|1|1|1 / 0 / 0|0.99 / 10.89 / 88.12|3/3 49.00d–101.00d|
|stable 10|10|10|2|6 / 4 / 0|0.94 / 16.25 / 83.33|3/3 9.99d–12.52d|
|stable 50|50|50|4|3 / 41 / 6|0.39 / 20.49 / 78.27|3/3 2.96d–3.53d|
|stable 100|100|100|6|5 / 72 / 24|0.64 / 23.11 / 76.25|3/3 1.97d–2.16d|
|stable 500|451|451|11|6 / 261 / 185|0.62 / 32.08 / 67.21|3/3 18.78h–20.01h|
|stable 1000|785|785|17|10 / 435 / 338|0.89 / 33.25 / 66.10|3/3 13.88h–14.50h|
|stable 5000|2,909|2,909|58|32 / 1,041 / 1,835|0.94 / 29.45 / 69.61|3/3 7.35h–7.64h|
|stable 10000|4,891|4,891|106|45 / 1,121 / 3,694|0.94 / 20.28 / 78.65|3/3 5.69h–5.75h|
|stable 25000|8,824|8,824|220|105 / 1,299 / 7,420|1.17 / 13.68 / 85.15|3/3 3.76h–3.90h|
|stable 50000|13,421|13,421|425|178 / 1,462 / 11,745|1.28 / 10.74 / 87.90|3/3 2.75h–2.85h|
|organic 1000|92|85|5|6 / 26 / 65|2.30 / 33.59 / 60.70|3/3 3.81d–4.24d|
|launch 100|100|100|5|5 / 72 / 24|0.49 / 17.83 / 81.68|3/3 2.33d–2.80d|
|launch 1000|785|785|17|10 / 435 / 338|0.89 / 33.25 / 66.10|3/3 13.88h–14.50h|
|viral 10000|222|200|8|6 / 21 / 199|2.66 / 38.81 / 56.08|3/3 3.46d–3.58d|
|spike 10000|4,785|4,779|97|6 / 9 / 4,610|4.22 / 70.72 / 21.90|3/3 2.22d–2.23d|
|club 10|10|10|4|2 / 8 / 0|0.24 / 12.56 / 87.22|3/3 5.47d–5.53d|
|passive-heavy 100|100|100|3|92 / 8 / 0|12.38 / 25.12 / 62.49|3/3 3.42d–3.46d|
|abandon 10|10|10|2|6 / 4 / 0|0.38 / 6.68 / 92.94|2/3 22.22d–24.59d|
|abandon 100|100|100|6|5 / 72 / 24|0.60 / 21.92 / 77.36|3/3 2.09d–2.28d|
|late 100|100|100|5|6 / 9 / 90|2.43 / 44.86 / 52.72|3/3 3.68d–3.97d|
|slow-tail 1|1|1|1|1 / 0 / 0|32.88 / 67.12 / 0.00|0/3 |
|irregular 10|10|8|2|2 / 6 / 1|0.86 / 13.85 / 84.24|3/3 13.90d–23.83d|
|irregular 100|81|60|5|3 / 47 / 31|0.52 / 20.02 / 78.91|3/3 2.33d–2.66d|
|irregular 1000|510|510|16|8 / 323 / 180|0.83 / 31.72 / 67.68|3/3 14.86h–15.32h|
|two-casual 2|2|2|1|2 / 0 / 0|2.81 / 11.08 / 86.04|3/3 56.53d–57.96d|

## Elapsed to first confirmed crossing

All headers are km. Times are conditional on reaching each mark. The abandonment panel of ten includes a failed expedition, so its conditional center time understates risk. Daily attendance by seed is in results.json.

|Panel|0.1|1|10|35|100|500|1,000|2,900|5,000|6,371|
|---|---|---|---|---|---|---|---|---|---|---|
|stable 1|4.02m|4.52m|1.00d|1.00d|2.00d|4.00d|5.00d|12.00d|67.00d|101.00d|
|stable 10|10.67m|58.79m|1.44h|2.25h|7.23h|13.63h|19.95h|1.74d|7.55d|10.67d|
|stable 50|10.67m|16.83m|17.83m|19.83m|2.52h|6.48h|9.73h|17.39h|2.47d|3.28d|
|stable 100|9.22m|10.67m|17.83m|19.83m|1.86h|4.99h|7.47h|12.32h|1.57d|2.11d|
|stable 500|1.35m|3.80m|4.59m|7.40m|29.12m|2.75h|3.84h|6.39h|15.42h|19.42h|
|stable 1000|1.35m|3.23m|4.59m|7.40m|25.49m|1.96h|2.92h|4.91h|11.93h|14.49h|
|stable 5000|43.28s|1.44m|2.95m|4.14m|9.97m|30.98m|54.69m|2.29h|6.32h|7.52h|
|stable 10000|36.45s|1.19m|2.23m|3.23m|7.16m|17.47m|29.99m|1.22h|4.66h|5.73h|
|stable 25000|32.99s|46.51s|1.72m|2.64m|5.35m|10.88m|16.25m|34.09m|3.16h|3.82h|
|stable 50000|31.72s|34.47s|1.23m|2.19m|4.42m|8.00m|11.07m|20.06m|1.98h|2.81h|
|organic 1000|10.67m|58.79m|1.44h|2.25h|7.23h|13.63h|19.95h|1.50d|3.36d|4.07d|
|launch 100|9.22m|10.67m|17.83m|19.83m|1.86h|4.99h|7.47h|12.32h|1.86d|2.72d|
|launch 1000|1.35m|3.23m|4.59m|7.40m|25.49m|1.96h|2.92h|4.91h|11.93h|14.49h|
|viral 10000|10.67m|58.79m|1.44h|2.25h|7.23h|13.63h|19.95h|1.52d|3.15d|3.53d|
|spike 10000|10.67m|58.79m|1.44h|2.25h|7.23h|13.63h|19.95h|1.74d|2.19d|2.23d|
|club 10|10.97m|12.97m|14.88m|18.97m|3.79h|6.21h|8.71h|16.80h|3.71d|5.48d|
|passive-heavy 100|8.85m|20.72m|1.47h|10.25h|16.42h|21.22h|1.03d|1.28d|2.72d|3.45d|
|abandon 10|10.67m|58.79m|1.44h|2.25h|7.23h|13.63h|19.95h|2.07d|12.31d|23.40d|
|abandon 100|9.22m|10.67m|17.83m|19.83m|1.86h|4.99h|7.47h|12.32h|1.61d|2.19d|
|late 100|10.67m|58.79m|1.44h|2.25h|7.23h|13.63h|19.95h|1.74d|3.30d|3.85d|
|slow-tail 1|4.42m|2.00d|34.00d|120.00d|—|—|—|—|—|—|
|irregular 10|58.79m|58.79m|1.44h|2.88h|7.23h|19.23h|1.28d|2.19d|10.15d|14.52d|
|irregular 100|15.91m|16.83m|17.91m|19.83m|1.91h|4.99h|7.52h|12.52h|1.77d|2.42d|
|irregular 1000|1.35m|3.80m|4.71m|7.40m|26.32m|2.04h|3.08h|4.95h|12.60h|15.19h|
|two-casual 2|11.68h|11.68h|1.13d|1.59d|2.20d|3.29d|4.90d|7.89d|38.97d|57.09d|

Crust is only 0.0093% of required raw power. At 100 scheduled it lasts about 20 minutes. A player joining after that misses the entire opening even though most of the expedition remains. The 10× jumps reduce meters per raw immediately. Upgrades and collections accelerate enough to partly mask the jumps on the clock. With ten early players and ninety scheduled from day three (late), the median world is already in Core at their arrival. A viral panel can finish before reaching its assumed full size. A launch of 1,000 can end before retention changes even start.

## Starting from zero equipment

Same solo schedule, only initial depth changes. First meter means first positive server receipt. Short counts active time without a whole meter of pending raw, before the first receipt and across the entire week. The scheduler adds delay even after enough raw exists. Week totals are personal confirmed meters, with no competing players.

|Profile|Start m|First meter|First purchase|Short before first|Short in week|Week m|
|---|---|---|---|---|---|---|
|casual|0|31.00s|35.00s|0.00s|0.67s|1,303,093|
|casual|35000|35.00s|35.00s|4.61s|7.50s|1,271,593|
|casual|2900000|1.22m|35.00s|42.90s|49.42s|127,159|
|regular|0|31.00s|12.00s|0.00s|2.56s|3,006,023|
|regular|35000|33.00s|12.00s|2.52s|5.63s|2,971,373|
|regular|2900000|48.00s|12.00s|17.08s|22.48s|392,873|
|dedicated|0|31.00s|8.00s|0.00s|13.40s|3,113,425|
|dedicated|35000|32.00s|8.00s|1.72s|15.05s|3,078,775|
|dedicated|2900000|44.00s|8.00s|13.06s|37.18s|500,275|
|extreme|0|31.00s|5.00s|0.00s|1.23m|3,385,760|
|extreme|35000|32.00s|5.00s|1.50s|1.25m|3,351,110|
|extreme|2900000|41.00s|5.00s|10.19s|1.77m|772,610|
|passive|0|31.00s|6.00h|0.00s|2.69s|1,146,423|
|passive|35000|38.00s|6.00h|7.72s|15.88s|1,114,923|
|passive|2900000|8.01h|6.00h|1.24m|1.58m|111,492|

A late arrival can still buy at the same speed because resistance changes confirmation, not ore. A short passive session can end below 100 raw and wait hours for the next visit. Even a successful solo week is an optimistic window in a launch that can end before the next collection.

## What survives into another expedition?

Median center times. A retained player brings their complete modeled kit (60 / 60 / 5), 50 million accepted raw history and replenished allowance. No banked ore, incoming offline backlog or inherited world depth. Recognition has no economic value here. Mixed independently retains each kit with probability 0.5.

|Panel|Fresh|All retain|Recognition only|Mixed|
|---|---|---|---|---|
|10|10.67d|8.76d|10.67d|10.15d|
|100|2.11d|1.41d|2.11d|1.66d|
|1000|14.49h|10.08h|14.49h|11.60h|


## Product consequences by elapsed window

* Under 24 h (500+) excludes time zones and ordinary second visits. Establish a completion experience before inviting a crowd.
* One to three days (100) fits a weekend, with little time to learn the rig. Three to seven (50 or organic) supports repeat collection but still misses weekly returners.
* Seven to fourteen (10) supports second-week goals. Fourteen to thirty (solo extreme, or two successful abandonment seeds) rewards routine but depends on continuity.
* Thirty to sixty (solo regular at 49 days) allows sustained development. Sixty to ninety is possible for a solo regular under 1.20 costs (62.75 days) or doubled Core resistance (88.67). Longer calendars expose churn and repetitious late upgrades.
* A solo casual buying normally takes 101 days. Without upgrades the median is just 42,048 m after 365 days. With abandonment even ten starters can stall indefinitely. Never assume a reset date from panel size alone.

Prefer a separately approved recognition ledger plus fresh expedition equipment for a repeat event, with explicit protection for existing saves and a review of pending raw, historical credit and carryover ore. Do not wipe progression. Preserve the first finish as a historical record. No lifecycle policy is implemented here.
