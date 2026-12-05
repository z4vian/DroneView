import { useEffect, useState } from "react";

// Re-renders the caller every `ms` milliseconds with the current time.
// Lets "updated 3 s ago" keep counting even when no new data arrives,
// which is exactly the case it exists to catch.
export function useNow(ms = 500): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), ms);
    return () => window.clearInterval(id);
  }, [ms]);
  return now;
}
