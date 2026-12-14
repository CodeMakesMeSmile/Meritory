# Share the bill

A group of friends is paying for dinner. `orders[i]` is what friend `i` ordered, in cents. `total` is what the group has to pay, in cents, after tax, the tip, and any discount.

Return what each friend pays, in cents and in the same order, so the shares add up to exactly `total`:

1. A friend's exact share is in proportion to what they ordered. Round it down to a whole cent.
2. Give the leftover cents out one at a time, starting with the friend whose share lost the largest fraction of a cent to rounding.
3. If two friends lost the same fraction, the one who comes first in `orders` gets the cent first.

## Example

With `orders = [1250, 600, 900]` and `total = 3200`, the exact shares are about 1454.55, 698.18, and 1047.27. Rounded down, they add up to 3199, so one cent is left. It goes to the first friend, and the answer is `[1455, 698, 1047]`.

## Limits

- 1 to 1,000 friends.
- Each order is from 0 to 1,000,000 cents, and at least one is more than 0.
- The total is from 0 to 10,000,000 cents.
- Aim for O(n log n) time.
