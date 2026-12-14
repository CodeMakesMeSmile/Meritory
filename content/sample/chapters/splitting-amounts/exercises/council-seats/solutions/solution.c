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

int* assignSeats(int* members, int membersSize, int seats, int* returnSize) {
    long long students = 0;
    for (int i = 0; i < membersSize; i++) students += members[i];

    int* counts = malloc(sizeof(int) * membersSize);
    Claim* claims = malloc(sizeof(Claim) * membersSize);
    int leftover = seats;
    for (int i = 0; i < membersSize; i++) {
        long long product = (long long)seats * members[i];
        counts[i] = (int)(product / students);
        claims[i] = (Claim){product % students, i};
        leftover -= counts[i];
    }

    qsort(claims, membersSize, sizeof(Claim), compareClaims);
    for (int k = 0; k < leftover; k++) counts[claims[k].index]++;
    free(claims);
    *returnSize = membersSize;
    return counts;
}
