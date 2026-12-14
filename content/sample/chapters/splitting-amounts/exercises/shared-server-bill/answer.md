# Model answer

This is one good answer, not the only one.

## Requirements

- The charges add up to the bill, to the cent.
- The same usage and the same bill always give the same charges.
- Once a month is closed, its charges never change. Corrections are added next to them.
- A team can follow its charge down to a server and a day.

The last two shape the design most. Charges don't need to be live, so a daily estimate is enough during the month.

3,000 servers x 24 hours x 10 teams is 720,000 usage records a day, or about 22 million a month. One ordinary database can hold that, as long as the pages read daily totals and not the hourly records.

## Data

| Record | What it holds |
|---|---|
| Usage | Server, hour, and team, which together are its key, and the processor seconds used |
| Daily total | Server, day, and team, and the sum of their usage |
| Bill | Month, total in the smallest unit, currency, and the bill it corrects, if any |
| Charge | Bill, team, weight, amount, and the split rule |

## How it works

1. Each server sends its usage every hour. Sending the same hour again replaces the record instead of adding to it.
2. A daily job adds up the totals, and redoes the last 3 days to include late usage.
3. Three days after the month ends, and once the bill is in, the month closes. Its totals are kept as they are from then on.
4. The bill is split into a used part and an idle part, by server time. Each part is then split between the teams by their usage, with the largest remainder method. Ties go to the lowest team id.
5. The charges are checked against the bill and saved in one transaction.

Showing idle time on its own line lets a team tell its own use from its part of the unused time.

**A corrected bill** is split with the same saved usage. Each team then gets one adjustment, the new charge minus the old one. The adjustments add up to the difference between the two bills, and the old charges stay as they were.

## When something fails

- **A server stops sending.** It sends a record even for an hour with no usage, so a missing hour stands out. The gaps are listed before the month can close.
- **Usage comes in after the month closes.** It's stored and reported but doesn't change the charges. If it's a lot, finance can decide to add an adjustment.
- **The job stops halfway.** Running it again gives the same totals, because each run replaces the day's totals instead of adding to them.
- **Two people close the month at once.** A bill can only be split once, which the database enforces.

## Choices

- **Charge for use, not for what a team reserved.** A team that runs little pays little. The catch is that a team can ask for far more than it needs at no cost. If that became common, I'd charge for whichever is larger.
- **Processor time only.** It's one number that teams understand. If some teams mostly use memory, I'd combine the two.
- **Keep hourly usage for 13 months, then only the daily totals.** That covers a question about the same month last year without keeping everything forever.
