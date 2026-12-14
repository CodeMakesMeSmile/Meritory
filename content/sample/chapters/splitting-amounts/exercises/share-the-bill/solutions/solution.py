class Solution:
    def shareBill(self, orders: list[int], total: int) -> list[int]:
        ordered = sum(orders)
        shares = [total * order // ordered for order in orders]
        remainders = [total * order % ordered for order in orders]
        leftover = total - sum(shares)
        # The sort keeps equal remainders in their first order
        by_remainder = sorted(range(len(orders)), key=lambda i: -remainders[i])
        for i in by_remainder[:leftover]:
            shares[i] += 1
        return shares
