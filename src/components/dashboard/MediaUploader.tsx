"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import FolderPicker from "@/components/dashboard/FolderPicker";
import type { FolderNode } from "@/lib/r2";

/**
 * The media page's upload form.
 *
 * Sends the file straight to the bucket through a one-time address signed by
 * api/upload, because the host refuses any request body over 4.5 MB long before
 * the route handler sees it — a 12 MB GIF posted the plain way comes back as
 * FUNCTION_PAYLOAD_TOO_LARGE.
 *
 * The form underneath is a real one with a real action, so with JavaScript off
 * it still posts the file the old way. Only small files survive that route, and
 * the server says so.
 */
/** What the host will carry through the server itself, under its 4.5 MB cap. */
const DIRECT_LIMIT = 4 * 1024 * 1024;

/** The old way: the file through this site's own server. */
async function viaServer(file: File, folder: FormDataEntryValue | null): Promise<string> {
  const body = new FormData();
  body.set("file", file);
  if (folder !== null) body.set("folder", folder);
  const res = await fetch("/dashboard/api/upload", {
    method: "POST",
    headers: { accept: "application/json" },
    body,
  });
  const sent = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !sent.url) throw new Error(sent.error ?? `Upload failed (${res.status})`);
  return sent.url;
}

export default function MediaUploader({ tree }: { tree: FolderNode[] }) {
  const form = useRef<HTMLFormElement>(null);
  const router = useRouter();
  const [progress, setProgress] = useState<number | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  /** The PUT, with progress — fetch cannot report how much of a body has gone. */
  const put = (address: string, file: File, contentType: string) =>
    new Promise<void>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open("PUT", address);
      request.setRequestHeader("content-type", contentType);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) setProgress(event.loaded / event.total);
      };
      request.onload = () =>
        request.status >= 200 && request.status < 300
          ? resolve()
          : reject(new Error(`Storage refused the upload (${request.status})`));
      // A network error here is nearly always the bucket's CORS: it has to allow
      // PUT from this site for the browser to send the file.
      request.onerror = () =>
        reject(new Error("Storage refused the upload — check the bucket allows PUT from this site (CORS)"));
      request.send(file);
    });

  async function send(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const file = data.get("file");
    if (!(file instanceof File) || !file.size) return;

    setError(null);
    setDone(null);
    setProgress(0);

    try {
      const ask = await fetch("/dashboard/api/upload", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: file.name,
          type: file.type.split(";")[0],
          size: file.size,
          folder: data.get("folder"),
        }),
      });
      const plan = (await ask.json().catch(() => ({}))) as {
        upload?: string;
        url?: string;
        contentType?: string;
        error?: string;
      };
      if (!ask.ok || !plan.upload || !plan.url)
        throw new Error(plan.error ?? `Upload refused (${ask.status})`);

      // The bucket only allows PUT from the live site's origin, so on a dev
      // server the browser cannot reach it and the file goes through the server
      // instead — which the host's 4.5 MB cap allows only for a small one.
      const url = await put(plan.upload, file, plan.contentType ?? file.type)
        .then(() => plan.url as string)
        .catch((refused: unknown) => {
          if (file.size > DIRECT_LIMIT) throw refused;
          return viaServer(file, data.get("folder"));
        });

      setDone(url);
      form.current?.reset();
      router.refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Upload failed");
    } finally {
      setProgress(null);
    }
  }

  const busy = progress !== null;

  return (
    <form
      ref={form}
      onSubmit={send}
      action="/dashboard/api/upload"
      method="post"
      encType="multipart/form-data"
      className="flex flex-col gap-4"
    >
      <label className="label">
        File
        <input type="file" name="file" className="field" required />
      </label>

      <div className="label">
        Folder
        <FolderPicker name="folder" tree={tree} initial="uploads" />
      </div>

      <div className="flex items-center gap-4">
        <button type="submit" className="btn btn-primary w-max" disabled={busy}>
          {busy ? "Uploading" : "Upload"}
        </button>
        {busy && (
          <span className="text-foreground/40 tabular-nums">
            {Math.round((progress ?? 0) * 100)}%
          </span>
        )}
      </div>

      {error && <p className="text-accent">{error}</p>}
      {done && <p className="break-all text-accent">{done}</p>}
    </form>
  );
}
