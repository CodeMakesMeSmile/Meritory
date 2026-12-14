# Seats on the student council

A school is choosing its student council, and bigger classes get more seats. `members[i]` is the number of students in class `i`, and `seats` is the number of seats on the council.

Return how many seats each class gets, in the same order, so every seat is used:

1. A class's exact share of the seats is in proportion to its number of students. Round it down to a whole seat.
2. Give the seats that are left out one at a time, starting with the class that lost the largest fraction of a seat to rounding.
3. If two classes lost the same fraction, the one that comes first in `members` gets the seat first.

## Example

With `members = [120, 95, 60]` and `seats = 10`, the exact shares are about 4.36, 3.45, and 2.18. Rounded down, that's 9 seats, so one is left. It goes to the second class, and the answer is `[4, 4, 2]`.

## Limits

- 1 to 1,000 classes.
- Each class has from 0 to 1,000,000 students, and at least one class has some.
- There are from 0 to 10,000,000 seats.
- Aim for O(n log n) time.
