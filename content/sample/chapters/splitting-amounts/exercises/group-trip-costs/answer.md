# Model answer

This is one good answer, not the only one.

## Requirements

- Every split adds up to its cost, to the cent.
- The balances in a group always add up to 0.
- Trying again never adds a cost twice, and a cost is never half saved.
- Nobody's share changes without a record of it.

Those matter more than speed here, because the numbers are small. 50 people and 500 costs is at most 25,000 shares in a group. Moving real money is left out, so the app only records payments people made elsewhere.

## Data

| Record | What it holds |
|---|---|
| Group | Its currency |
| Member | Group, name, and the order they joined |
| Cost | An id made on the phone, the group, who paid, the total in the smallest unit, who added it and when, the split rule, and the cost it replaces, if any |
| Share | Cost, member, weight, and amount |
| Payment | An id made on the phone, the group, who paid whom, and the amount |

A balance is what a member paid for costs, minus their shares, plus the payments they sent, minus the payments they received. Above 0, the group owes them.

## How it works

1. The phone makes an id for the cost and sends it with who paid, the total, and the weights.
2. The server splits the total with the largest remainder method. Ties go to the member who joined first.
3. It checks that the shares add up to the total, then saves the cost and its shares in one transaction.

**Changing a cost** adds a new cost that points to the one it replaces, and balances only count the newest. Deleting works the same way, with a total of 0. The history shows every version.

**Settling up** takes the member who owes the most and the member who is owed the most, and suggests a payment of the smaller of the two amounts. Then it repeats. Each payment brings at least one person to 0, so n people need at most n - 1 payments.

## When something fails

- **The phone loses its connection after sending.** It sends the same id again, and the server returns the saved cost instead of adding another.
- **The server stops halfway.** The transaction never finished, so nothing was saved.
- **Two people change the same cost at once.** A cost can only be replaced once, which the database enforces. The second person sees the newest version and can try again.
- **The split has a bug.** A wrong sum is refused before it's saved. If a wrong split gets through, the saved rule shows which costs used it.

## Choices

- **Add up balances when they're needed**, instead of storing them. It's a small sum, and it can't get out of step with the costs. I'd store balances if groups grew to many thousands of costs.
- **Keep every version of a cost.** It takes more rows, and it answers "why did my share change?"
- **Simple payments, not the fewest possible.** Finding the fewest is a much harder problem, and n - 1 is already short for a group of friends.
