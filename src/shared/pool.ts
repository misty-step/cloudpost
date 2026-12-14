// Bound concurrent upstream requests and preserve the input order.
export async function mapPool<T, R>(
  items: T[], concurrency: number, request: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  async function run() {
    while (next < items.length) {
      const i = next++;
      results[i] = await request(items[i]);
    }
  }
  await Promise.all(Array.from({length: Math.min(items.length, concurrency)}, run));
  return results;
}
