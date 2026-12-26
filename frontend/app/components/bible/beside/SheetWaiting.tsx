/** The Bible's sheet while the reader is on its way: the shape of a page of text, so the move brings a page, not an empty field. */
export function SheetWaiting({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className="px-6 pt-6">
      <span className="block h-5 w-36 rounded bg-gray-200/80 dark:bg-gray-700/70" />
      <div className="mt-10 space-y-4" aria-hidden="true">
        {[92, 100, 71, 96, 88, 54, 98, 90, 64, 94, 82].map((width, at) => (
          <span key={at} className="block h-3 rounded bg-gray-100 dark:bg-gray-800" style={{ width: `${width}%` }} />
        ))}
      </div>
    </div>
  );
}
