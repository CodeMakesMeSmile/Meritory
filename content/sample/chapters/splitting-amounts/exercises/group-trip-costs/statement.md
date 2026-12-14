# An app that splits a trip's costs

Friends on a trip take turns paying. One books the cabin, another buys the groceries. Design the part of the app that keeps track of who paid, who owes what, and how to settle up at the end.

It should:

- Let anyone in the group add a cost, with who paid and who shares it.
- Split a cost evenly, or by weights like the number of nights each person stayed.
- Show each person's balance at any time.
- Let people change or delete a cost, without anyone losing track of what changed.
- Suggest payments that settle every balance.

Assume up to 50 people and 500 costs in a group, and one currency for each group. Two people can add a cost at the same moment, and a phone can lose its connection halfway through.

Cover what the app needs to do, the data you'd store, what happens when something fails, and the choices you made.
