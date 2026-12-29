# Which purchases matter?

**Buying for the next return wins all five median comparisons in week one.** The advantage over simple balanced buying for a regular is just 16,019 m, about 0.53%. Pure rig priority strands retention at two hours. Pure drill priority misses nearly all unattended time. Passive production crowds out manual output for light players, yet good retention depends on the interplay between rigs and capacitors. A first drill still accelerates early purchases. This is a comparison of legal heuristics, with no claim of global optimality.

## Seven-day solo confirmed meters

Fresh starts in Crust. Identical session plans and review opportunities across policies. Each cell is the median of three runs. Compare earned raw too, since resistance compresses the differences after Core.

|Policy|casual|regular|dedicated|extreme|passive|
|---|---|---|---|---|---|
|none|2,020|13,832|39,544|69,642|708|
|drill|38,341|108,205|599,474|2,930,417|19,022|
|rig|229,271|905,110|2,347,119|3,010,953|1,146,423|
|capacitor|2,679|2,978,704|3,050,696|3,066,112|708|
|balanced|1,303,093|3,006,023|3,098,229|3,384,169|2,959,966|
|roi|222,699|898,827|2,686,240|3,297,051|1,074,717|
|long|1,410,786|3,022,042|3,113,425|3,385,760|3,000,077|
|inefficient|5,069|97,688|586,289|3,066,112|708|

## Regular player ledger

Gap includes waiting offline and instantaneous bulk purchases. Return is net incremental ore per ore invested. Rates include offline returns in the numerator and active minutes only in the denominator. Medians need not add.

|Policy|First buy|Mean gap|Earned|Spent|Left|Raw/min|m/min|Net return|
|---|---|---|---|---|---|---|---|---|
|none|—|—|13,832|0|13,832|161|161|—|
|drill|12.00s|2.41h|767,058|766,630|52,061|8,914|1,260|0.049|
|rig|24.00s|2.11h|8,736,103|7,818,129|858,926|97,329|10,084|0.094|
|capacitor|1.20m|1.79h|36,555,428|36,376,016|731,513|419,458|33,733|0.020|
|balanced|12.00s|55.38m|39,287,302|37,171,703|2,066,074|453,448|34,073|0.055|
|roi|12.00s|1.11h|8,673,272|8,461,206|212,066|96,629|10,014|0.023|
|long|24.00s|1.02h|40,889,249|37,389,926|3,499,323|467,372|34,212|0.093|
|inefficient|1.20m|2.18h|661,886|581,335|79,161|7,722|1,140|0.112|


|Policy|Manual raw|Passive raw|Offline raw|Manual m est.|Passive m est.|First passive lead|m since level 60|
|---|---|---|---|---|---|---|---|
|none|13,832|0|0|13,832|0|—|0|
|drill|767,058|0|0|108,205|0|—|37,024|
|rig|13,832|8,722,271|8,388,000|2,291|902,822|2.20m|749,398|
|capacitor|13,832|36,541,649|36,210,016|3,397|2,975,675|1.00d|2,847,855|
|balanced|1,055,422|38,231,880|37,866,194|95,575|2,910,448|8.00h|2,892,147|
|roi|955,907|7,717,365|7,423,200|120,133|778,694|8.00h|812,309|
|long|753,330|40,135,919|39,750,576|52,772|2,969,270|3.00m|2,951,389|
|inefficient|661,886|0|0|97,688|0|—|24,324|

The full five-profile breakdown by seed is in runs.csv under strategy. The first lead can be transient. A capacitor bought without a rig has no immediate output. Casual capacitor priority takes nearly the whole week to unlock production. Even the inefficient rule can converge with capacitor priority when both rank the same order.

## Beyond level 60

Native policies, solo until completion. After 60 counts receipts from first acquiring drill or rig level 60, including pending power. Terminal ore does not imply every next purchase is affordable.

|Profile|Center|Last drill / rig / capacitor|m after 60|Ore left|All caps, runs|
|---|---|---|---|---|---|
|casual|101.00d|100 / 97 / 5|6,328,613|4,749,196|0|
|regular|49.00d|100 / 97 / 5|6,257,124|1,121,163|0|
|dedicated|42.83d|95 / 98 / 2|6,199,142|22,067,954|0|
|extreme|29.74d|100 / 97 / 1|6,242,641|985,480|0|
|passive|144.60d|0 / 99 / 0|6,206,942|35,746,584|0|

The long tail still produces most of the meters. Prices rise 15% per step for a constant absolute output increment. At level 60 the next drill adds only 1/61 relative power per dig. Long waits and rapidly shrinking relative gains can feel flat even while world output is high. Output itself is linear in levels. The early acceleration comes from reinvesting hours of collections. In a busy world players may never see the late equipment curve.

Test showing projected retained earnings and marginal benefit before changing costs. Evaluate manual agency separately with light players. Do not remove an upgrade based on simulated purchases.
