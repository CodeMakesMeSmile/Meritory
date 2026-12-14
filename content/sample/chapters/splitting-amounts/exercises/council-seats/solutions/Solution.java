import java.util.Arrays;
import java.util.Comparator;

class Solution {
    public int[] assignSeats(int[] members, int seats) {
        int n = members.length;
        long students = 0;
        for (int size : members) students += size;

        int[] counts = new int[n];
        long[] remainders = new long[n];
        Integer[] byRemainder = new Integer[n];
        int leftover = seats;
        for (int i = 0; i < n; i++) {
            long product = (long) seats * members[i];
            counts[i] = (int) (product / students);
            remainders[i] = product % students;
            byRemainder[i] = i;
            leftover -= counts[i];
        }

        // Sorting objects is stable, so equal remainders keep their first order
        Arrays.sort(byRemainder, Comparator.comparingLong(i -> -remainders[i]));
        for (int k = 0; k < leftover; k++) counts[byRemainder[k]]++;
        return counts;
    }
}
