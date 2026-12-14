# Splitting money without losing a cent

Split $100.00 three ways and each share is $33.33. Add the shares back up and you get $99.99. This chapter covers how to store an amount exactly, how to split it so the parts always add up, and how to save a split so anyone can check it later.

## Store whole cents

Computers keep a decimal like 0.1 as a binary fraction, and [most decimals don't fit exactly](https://docs.python.org/3/tutorial/floatingpoint.html). The stored value is very close but not equal, and the gap shows up when you add.

```ts
0.1 + 0.2 === 0.3; // false
```

Money has a smallest unit, so count that instead. $45.99 becomes 4599 cents, and whole numbers add up exactly. Two details matter:

- **The unit depends on the currency.** Store the currency next to the amount. [Stripe's API](https://docs.stripe.com/currencies), for example, takes 1000 for 10 US dollars but 10 for 10 Japanese yen.
- **Whole numbers have limits too.** A 32-bit integer stops at 2,147,483,647, which is about $21 million in cents. JavaScript's numbers are only exact for whole numbers up to [2^53 - 1](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Number/MAX_SAFE_INTEGER), about $90 trillion in cents.

A decimal type, like Python's `decimal`, is exact for amounts like 0.1 as well. Use one when you need fractions of a cent, such as a price for each second of use. For amounts people pay, whole cents are simpler.

## Split fairly

A share is usually in proportion to something, like what a person ordered or how much of a server a team used. Call that number their **weight**. The exact share is:

```text
total x weight / sum of weights
```

That's rarely a whole number of cents, and rounding each share on its own [loses or adds pennies](https://martinfowler.com/eaaCatalog/money.html). Split 10,000 cents three ways and every share rounds down, so a cent goes missing. Split 5 cents two ways and both shares round up to 3, so there's a cent too many.

### The largest remainder method

1. Round every share down.
2. Subtract those shares from the total to get the leftover cents.
3. Give one leftover cent each to the people with the largest remainders, which is the part that rounding down removed.

Say three friends pay 3,700 cents, and they ordered 1,000, 1,500, and 800 cents' worth.

| Order | Exact share | Rounded down | Remainder | Final share |
|---|---|---|---|---|
| 1,000 | 1,121.21 | 1,121 | 0.21 | 1,121 |
| 1,500 | 1,681.82 | 1,681 | 0.82 | 1,682 |
| 800 | 896.97 | 896 | 0.97 | 897 |

The rounded shares add up to 3,698, so two cents are left. They go to the third and second friends, and the shares add up to 3,700.

There are always fewer leftover cents than people, so nobody gets more than one, and every share stays within a cent of the exact amount. Sorting the remainders is the slowest step, so splitting between n people takes O(n log n) time.

It isn't only about money. The US Census Bureau describes the same steps as the [Hamilton/Vinton method](https://www.census.gov/about/history/historical-censuses-and-surveys/census-programs-surveys/decennial-census/methods.html), one way to divide seats in the House of Representatives between states.

### Where it goes wrong

- **Comparing remainders as decimals.** 8/6 and 2/6 both leave a third, but in floating point `8 / 6 - 1` comes out slightly smaller than `2 / 6`, so a tie goes to the wrong person. Compare `(total * weight) % sum` instead, which is a whole number.
- **Overflow.** `total * weight` can be far bigger than the total. In Java or C, do that step in 64 bits.
- **No rule for ties.** When two remainders are equal, pick a rule, like the earliest person on the list, and always use it. Otherwise the same split can come out differently the next time.
- **Splitting item by item.** Each split has its own leftover cents, and your tie rule can give them all to the same person. Add up the items first, then split once.

## Record the split

Save enough for someone to redo the sum later:

- the total and its currency
- each person's weight and final share
- the rule you used, including how it breaks ties
- who made the split, and when

Before you save, check that the shares add up to the total, and refuse to save if they don't. Save the split and all its shares in one transaction, so there's never half a split.

Don't work the shares out again each time someone opens the page. People leave, weights change, and the rule might get fixed later, so a bill that's already paid could quietly change. Read back what you saved.

If a split was wrong, leave it alone and add a correction: one entry that reverses it, and one with the right shares. The history then shows what people were told, and when.
