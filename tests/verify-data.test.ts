import { expect, test } from "bun:test";
import { checkSingleUrl } from "../scripts/verify-data.ts";

const url = "https://example.org/report.pdf";

test("a publisher can serve a document even when HEAD fails", async () => {
  for (const status of [404, 405, 503]) {
    const methods: string[] = [];
    const result = await checkSingleUrl(url, 100, async (_input, options) => {
      methods.push(options.method ?? "GET");
      return new Response(null, { status: options.method === "HEAD" ? status : 200 });
    });
    expect(methods).toEqual(["HEAD", "GET"]);
    expect(result.category).toBe("ok");
  }
});

test("missing pages, access controls and unreachable publishers stay distinct", async () => {
  for (const [status, category] of [
    [404, "broken"], [410, "broken"], [403, "bot_guarded"], [429, "bot_guarded"],
    [503, "unavailable"], [null, "unavailable"],
  ] as const) {
    const result = await checkSingleUrl(url, 100, async () => {
      if (!status) throw new Error("Connection reset");
      return new Response(null, { status });
    });
    expect(result).toMatchObject({ status, category });
  }
});
