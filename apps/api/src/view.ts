import type { FastifyRequest } from "fastify";

/**
 * What a route works with for one request. An account that isn't approved is
 * served from the sample bundle, so its routes never hold the lessons at all.
 */
export type View<T> = (request: FastifyRequest) => T;

/** Builds something from a view's dependencies once, however many requests share them */
export function perView<D extends object, T>(build: (deps: D) => T) {
  const built = new WeakMap<D, { value: T }>();
  return (deps: D): T => {
    const kept = built.get(deps);
    if (kept) return kept.value;
    const value = build(deps);
    built.set(deps, { value });
    return value;
  };
}
