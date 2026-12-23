/** The whole-page spinner of app start: every gate before a page shows this same markup, so passing between them changes no design. */
export function PageSpinner() {
  return (
    <div data-startup-spinner className="min-h-screen bg-white dark:bg-gray-900 flex items-center justify-center">
      <div data-startup-indicator className="w-12 h-12 border-t-2 border-b-2 border-blue-500 rounded-full animate-spin" data-testid="loading-spinner"></div>
      <div data-startup-retry hidden className="space-y-5 px-6 text-center">
        <p role="alert" className="text-xl font-semibold text-gray-900 dark:text-gray-100" />
        <button type="button" className="rounded-lg bg-blue-600 px-5 py-3 font-medium text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-4" />
      </div>
    </div>
  );
}
