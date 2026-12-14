class Solution:
    def assignSeats(self, members: list[int], seats: int) -> list[int]:
        students = sum(members)
        counts = [seats * size // students for size in members]
        remainders = [seats * size % students for size in members]
        leftover = seats - sum(counts)
        # The sort keeps equal remainders in their first order
        by_remainder = sorted(range(len(members)), key=lambda i: -remainders[i])
        for i in by_remainder[:leftover]:
            counts[i] += 1
        return counts
