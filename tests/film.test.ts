import { expect, test } from "bun:test";
import { statSync } from "node:fs";
import { filmResponse, filmSizes } from "../src/worker/film.ts";

function read(range:string, ifRange?: string) {
  const req = new Request("https://example.org/film/cloudpost.mp4", {
    headers: {Range:range,...(ifRange && {"If-Range":ifRange})},
  });
  const parts = ["012","34","56789"];
  const stream = new ReadableStream({
    pull(c) {
      const next = parts.shift();
      if (next) c.enqueue(new TextEncoder().encode(next));
      else c.close();
    },
  });
  return filmResponse(req,new Response(stream,{headers:{"Content-Length":"10","Content-Type":"video/mp4",ETag:'"film"'}}));
}

test("film probes, cross-chunk seeks and suffix ranges",async()=>{
  for (const [range,expected,start] of [
    ["0-1","01",0],["2-6","23456",2],["-3","789",7],["7-","789",7],
    ["8-100","89",8],["0-","0123456789",0],
  ] as const) {
    const res=read("bytes="+range);
    expect(res.status).toBe(206);
    expect(res.headers.get("Content-Range")).toBe(`bytes ${start}-${start+expected.length-1}/10`);
    expect(res.headers.get("Content-Type")).toBe("video/mp4");
    expect(res.headers.get("Content-Length")).toBe(String(expected.length));
    expect(await res.text()).toBe(expected);
  }
});

test("invalid ranges and stale validators",async()=>{
  for (const range of ["10-","-0","6-1"]) {
    const res=read("bytes="+range);
    expect(res.status).toBe(416);
    expect(res.headers.get("Content-Range")).toBe("bytes */10");
  }
  for (const res of [read("bytes=0-2,5-6"),read("bytes=0-2",'"old"')]) {
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("0123456789");
  }
});

test("film lengths match both web exports when the asset binding omits Content-Length",async()=>{
  for (const [path, size] of Object.entries(filmSizes)) {
    expect(statSync("public"+path).size).toBe(size);
    const request=new Request("https://example.org"+path,{headers:{Range:"bytes=0-1"}});
    const res=filmResponse(request,new Response("abc"));
    expect(res.headers.get("Content-Range")).toBe("bytes 0-1/"+size);
    expect(await res.text()).toBe("ab");
  }
});
