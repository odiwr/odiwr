import Icon from "@/components/icons";
import MediaUploader from "@/components/dashboard/MediaUploader";
import { list, folderTree, r2Configured, storageErrorName, MEDIA_BASE } from "@/lib/r2";
import { deleteMedia } from "../actions";

export const dynamic = "force-dynamic";

const size = (bytes: number) =>
  bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;

export default async function MediaPage({
  searchParams,
}: {
  searchParams: Promise<{ uploaded?: string }>;
}) {
  const { uploaded } = await searchParams;

  if (!r2Configured()) {
    return <p className="text-foreground/50">R2 is not configured.</p>;
  }

  let files: Awaited<ReturnType<typeof list>>;
  try {
    files = await list("");
  } catch (error) {
    return <p className="text-accent">Can&rsquo;t list the bucket: {storageErrorName(error)}.</p>;
  }
  const tree = folderTree(files);

  return (
    <div className="flex flex-col gap-8">
      <MediaUploader tree={tree} />

      {/* The no-JavaScript path redirects back here with the address it wrote. */}
      {uploaded && <p className="break-all text-accent">{uploaded}</p>}

      <div className="flex flex-col gap-1">
        <h2 className="text-foreground/40">
          {files.length} file{files.length === 1 ? "" : "s"} on {MEDIA_BASE.replace(/^https?:\/\//, "")}
        </h2>

        {files.map((file) => (
          <div key={file.key} className="row">
            <a
              href={file.url}
              target="_blank"
              rel="noreferrer noopener"
              className="truncate transition-colors hover:text-accent"
            >
              {file.key}
            </a>
            <span className="flex shrink-0 items-center gap-4 text-foreground/40">
              {size(file.size)}
              <form action={deleteMedia}>
                <input type="hidden" name="key" value={file.key} />
                <button
                  type="submit"
                  className="flex transition-colors hover:text-accent"
                  aria-label={`Delete ${file.key}`}
                >
                  <Icon name="material-symbols:close-rounded" size="1.35em" />
                </button>
              </form>
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
