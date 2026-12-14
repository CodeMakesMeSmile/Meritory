import java.util.Arrays;
import java.util.Comparator;

class Solution {
    public int[] shareBill(int[] orders, int total) {
        int n = orders.length;
        long ordered = 0;
        for (int order : orders) ordered += order;

        int[] shares = new int[n];
        long[] remainders = new long[n];
        Integer[] byRemainder = new Integer[n];
        int leftover = total;
        for (int i = 0; i < n; i++) {
            long product = (long) total * orders[i];
            shares[i] = (int) (product / ordered);
            remainders[i] = product % ordered;
            byRemainder[i] = i;
            leftover -= shares[i];
        }

        // Sorting objects is stable, so equal remainders keep their first order
        Arrays.sort(byRemainder, Comparator.comparingLong(i -> -remainders[i]));
        for (int k = 0; k < leftover; k++) shares[byRemainder[k]]++;
        return shares;
    }
}
