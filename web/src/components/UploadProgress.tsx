// How far an upload sent in parts is, as a whole percentage that only
// reads 100 once every byte is in.
export function uploadPercent(progress: number | undefined): number {
  return Math.floor(Math.min(Math.max(progress ?? 0, 0), 1) * 100);
}

// The bar along the bottom edge of a composer file that is uploading in
// parts. It moves as each part lands.
export function UploadProgress({
  name,
  progress,
}: {
  name: string;
  progress: number | undefined;
}) {
  return (
    <progress
      className="pending-progress"
      aria-label={`Uploading ${name}`}
      value={uploadPercent(progress)}
      max={100}
    />
  );
}
