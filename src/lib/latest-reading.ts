/** The number of the latest reading started, kept across renders (a React ref fits). */
export type Latest = { current: number };

/**
 * Runs a reading and hands on its result, its failure and its end only while it is the latest
 * one started: a reading started earlier that answers later is dropped, so it never shows a
 * state older than the one an action just left (R96, the carry-over panel).
 */
export async function readLatest<T>(
  latest: Latest,
  read: () => Promise<T>,
  on: { result: (value: T) => void; error: () => void; settled: () => void },
): Promise<void> {
  const reading = ++latest.current;
  const current = () => reading === latest.current;
  try {
    const value = await read();
    if (current()) on.result(value);
  } catch {
    if (current()) on.error();
  } finally {
    if (current()) on.settled();
  }
}
