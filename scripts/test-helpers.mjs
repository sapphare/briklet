/** Shared assertion helper for the test suites. */
export const assert = (cond, msg) => {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`);
};
