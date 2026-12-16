// The Assets binding can omit Content-Length. The asset test checks these
// release sizes against the MP4s without buffering either video in the Worker.
export const filmSizes: Record<string, number> = {
  "/film/cloudpost.mp4": 16_676_478,
  "/film/cloudpost-mobile.mp4": 9_969_672,
};

// Workers Static Assets returns the complete MP4 even for Range requests.
// Return only the requested bytes so a player can probe or seek before buffering.
export function filmResponse(request: Request, asset: Response): Response {
  if (asset.status !== 200) return asset;
  const size = Number(asset.headers.get("Content-Length") ?? filmSizes[new URL(request.url).pathname]);
  if (!Number.isSafeInteger(size) || size <= 0) return asset;
  const headers = new Headers(asset.headers);
  headers.set("Accept-Ranges", "bytes");
  const match = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get("Range") ?? "");
  const ifRange = request.headers.get("If-Range");
  if (!asset.body || request.method !== "GET" || !match || (!match[1] && !match[2])
    || (ifRange && ifRange !== headers.get("ETag"))) {
    return new Response(asset.body, {headers});
  }
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size-1) : size-1;
  if (start > end) {
    void asset.body.cancel();
    return new Response(null, {status:416, headers:{"Content-Range":"bytes */"+size}});
  }
  const length = end-start+1;
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  headers.set("Content-Length", String(length));
  // The common initial "bytes=0-" request needs no copying.
  const body = length === size ? asset.body : rangeStream(asset.body, start, end);
  return new Response(body, {status:206, headers});
}

function rangeStream(body: ReadableStream<Uint8Array>, start:number, end:number) {
  let offset = 0;
  const slice = body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    transform(bytes, controller) {
      const from = Math.max(start-offset, 0);
      const to = Math.min(end+1-offset, bytes.length);
      if (from < to) controller.enqueue(bytes.subarray(from, to));
      offset += bytes.length;
      if (offset > end) controller.terminate();
    },
  }));
  // Cloudflare sets Content-Length itself for streams of a known length.
  if (typeof FixedLengthStream === "undefined") return slice;
  return slice.pipeThrough(new FixedLengthStream(end-start+1));
}

declare const FixedLengthStream: new (length: number) => ReadableWritablePair<Uint8Array,Uint8Array>;
