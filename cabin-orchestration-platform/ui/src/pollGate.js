// Apply results in increasing request order. Starting another poll does
// not itself disqualify a slow result, so slow links still make progress.
export function createPollGate() {
  let issued = 0, applied = 0;
  return {
    begin() {
      const turn = ++issued;
      return () => {
        if (turn <= applied) return false;
        applied = turn;
        return true;
      };
    },
    invalidate() { applied = issued; },
  };
}
