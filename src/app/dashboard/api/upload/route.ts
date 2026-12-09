import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { publicUrl, putBytes, r2Configured, signUpload } from "@/lib/r2";
import { slugify } from "@/lib/content";

/**
 * File upload for the media page.
 *
 * The same handshake as api/portfolio and api/cinema: asked with JSON — the
 * file's name, type, size and folder — it answers with a one-time address to
 * PUT the file to, straight into the bucket, and the address the file will then
 * have. The file never passes through this server.
 *
 * That detour is the whole point. A route handler already lifts the one-megabyte
 * cap a server action puts on a request body, but the host has a cap of its own:
 * 4.5 MB a request on Vercel, refused as FUNCTION_PAYLOAD_TOO_LARGE before this
 * handler is ever reached. No size this file declares can raise it, so anything
 * bigger has to go around the server rather than through it.
 *
 * The multipart form POST is kept for the no-JavaScript case, and stays bound by
 * that host cap — which is why MAX_DIRECT_BYTES is well under it.
 */

// No SVG: an SVG can carry script, and opened on its own at media.odiwr.com it
// would run there. Every picture this site shows is a raster or a video.
const ALLOWED = /^(image\/(png|jpeg|gif|webp|avif)|video\/(mp4|webm))$/;
/** Signed straight into the bucket, so this is the bucket's business, not a host's. */
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
/** Through this server, where the host refuses a body over 4.5 MB. */
const MAX_DIRECT_BYTES = 4 * 1024 * 1024;

/**
 * Where a file of this name goes.
 *
 * Each folder segment is slugged on its own, so a nested folder stays nested:
 * slugify over the whole path would turn "legacy/gifs/icons" into one flat
 * prefix named "legacy-gifs-icons". Empty segments drop out, which also disposes
 * of a leading slash and of ".." before it can climb out of the bucket.
 */
function keyFor(name: string, folder: unknown): string {
  const prefix =
    String(folder ?? "")
      .split("/")
      .map(slugify)
      .filter(Boolean)
      .join("/") || "uploads";
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
  const base = slugify(dot > 0 ? name.slice(0, dot) : name) || "file";
  // Prefixed so re-uploading a file with the same name never silently replaces
  // something already referenced by a published entry.
  return `${prefix}/${Date.now().toString(36)}-${base}${ext}`;
}

export async function POST(request: NextRequest) {
  if (!(await getSession())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!r2Configured())
    return NextResponse.json({ error: "R2 is not configured" }, { status: 500 });

  // Asking where to put a file.
  if (request.headers.get("content-type")?.startsWith("application/json")) {
    const { name, type, size, folder } = (await request.json().catch(() => ({}))) as {
      name?: string;
      type?: string;
      size?: number;
      folder?: string;
    };
    const bare = String(type ?? "").split(";")[0];
    if (!ALLOWED.test(bare))
      return NextResponse.json({ error: `Unsupported type: ${bare || "unknown"}` }, { status: 415 });
    if (Number(size ?? 0) > MAX_BYTES)
      return NextResponse.json({ error: "Over 2 GB" }, { status: 413 });

    const key = keyFor(String(name ?? "file"), folder);
    return NextResponse.json({
      upload: await signUpload(key, bare),
      contentType: bare,
      url: publicUrl(key),
      key,
    });
  }

  // The file itself, from the plain form: small ones only.
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return new NextResponse("No file", { status: 400 });
  if (!ALLOWED.test(file.type))
    return new NextResponse(`Unsupported type: ${file.type}`, { status: 415 });
  if (file.size > MAX_DIRECT_BYTES)
    return new NextResponse("Too large to send through the server — turn JavaScript on", {
      status: 413,
    });

  const key = keyFor(file.name, form.get("folder"));
  const url = await putBytes(key, new Uint8Array(await file.arrayBuffer()), file.type);

  // The uploader falls back to this route when the browser cannot reach the
  // bucket directly, and wants the address back rather than the page.
  if (request.headers.get("accept")?.includes("application/json")) {
    return NextResponse.json({ url, key });
  }

  const back = new URL("/dashboard/media", request.url);
  back.searchParams.set("uploaded", url);
  return NextResponse.redirect(back, 303);
}
