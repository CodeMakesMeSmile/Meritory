#include <stdlib.h>

typedef struct {
    long long remainder;
    int index;
} Claim;

// Largest remainder first, then the earliest index
static int compareClaims(const void* left, const void* right) {
    const Claim* a = left;
    const Claim* b = right;
    if (a->remainder != b->remainder) return a->remainder > b->remainder ? -1 : 1;
    return a->index - b->index;
}

int* shareBill(int* orders, int ordersSize, int total, int* returnSize) {
    long long ordered = 0;
    for (int i = 0; i < ordersSize; i++) ordered += orders[i];

    int* shares = malloc(sizeof(int) * ordersSize);
    Claim* claims = malloc(sizeof(Claim) * ordersSize);
    int leftover = total;
    for (int i = 0; i < ordersSize; i++) {
        long long product = (long long)total * orders[i];
        shares[i] = (int)(product / ordered);
        claims[i] = (Claim){product % ordered, i};
        leftover -= shares[i];
    }

    qsort(claims, ordersSize, sizeof(Claim), compareClaims);
    for (int k = 0; k < leftover; k++) shares[claims[k].index]++;
    free(claims);
    *returnSize = ordersSize;
    return shares;
}
