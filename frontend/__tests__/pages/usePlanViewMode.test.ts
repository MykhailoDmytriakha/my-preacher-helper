import { renderHook, act } from "@testing-library/react";
import { useSearchParams, usePathname } from "next/navigation";
import usePlanViewMode from "@/(pages)/(private)/sermons/[id]/plan/usePlanViewMode";
import { isPreachingShellDocument } from "@/utils/offlineShellRoutes";

jest.mock("next/navigation", () => ({
  useSearchParams: jest.fn(),
  usePathname: jest.fn(),
}));

describe("usePlanViewMode", () => {
  // No `useRouter` in the mock: a view of the plan on screen never goes through the router, which would ask the server first.
  const mockPush = jest.spyOn(window.history, "pushState");
  const mockReplace = jest.spyOn(window.history, "replaceState");
  const mockPathname = "/sermons/test-id/plan";

  beforeEach(() => {
    jest.clearAllMocks();
    window.history.replaceState(null, "", mockPathname);
    jest.clearAllMocks();
    (usePathname as jest.Mock).mockReturnValue(mockPathname);
  });

  it("returns null when no planView param is present", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
    const { result } = renderHook(() => usePlanViewMode());
    expect(result.current.mode).toBeNull();
    expect(result.current.isOverlay).toBe(false);
  });

  it("returns the mode when planView param is valid", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams("planView=overlay"));
    const { result } = renderHook(() => usePlanViewMode());
    expect(result.current.mode).toBe("overlay");
    expect(result.current.isOverlay).toBe(true);
  });

  it("marks preaching from the thoughts beside the preaching view, and takes the mark away with it", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams("source=note"));
    const { result, rerender } = renderHook(() => usePlanViewMode());
    act(() => result.current.openPreachingByThoughts());
    // Every reader of the address (the offline shell, the chrome, the breadcrumbs) still sees `planView=preaching`.
    expect(mockPush).toHaveBeenCalledWith(null, "", `${mockPathname}?source=note&planView=preaching&by=thoughts`);
    expect(isPreachingShellDocument(new URL(String(mockPush.mock.calls[0][2]), 'https://app.test'))).toBe(true);

    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams("planView=preaching&by=thoughts"));
    rerender();
    expect(result.current).toMatchObject({ isPreaching: true, isByThoughts: true });
    act(() => result.current.openPreaching());
    expect(mockPush).toHaveBeenLastCalledWith(null, "", `${mockPathname}?planView=preaching`);
    act(() => result.current.close());
    expect(mockReplace).toHaveBeenLastCalledWith(null, "", mockPathname);

    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams("planView=overlay&by=thoughts"));
    rerender();
    expect(result.current.isByThoughts).toBe(false);
  });

  it("returns null when planView param is invalid", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams("planView=invalid"));
    const { result } = renderHook(() => usePlanViewMode());
    expect(result.current.mode).toBeNull();
  });

  it("opens overlay with replace:true", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
    const { result } = renderHook(() => usePlanViewMode());

    act(() => {
      result.current.openOverlay();
    });

    expect(mockReplace).toHaveBeenCalledWith(null, "", `${mockPathname}?planView=overlay`);
  });

  it("opens immersive with replace:true", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
    const { result } = renderHook(() => usePlanViewMode());

    act(() => {
      result.current.openImmersive();
    });

    expect(mockReplace).toHaveBeenCalledWith(null, "", `${mockPathname}?planView=immersive`);
  });

  it("opens preaching with replace:false (push)", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
    const { result } = renderHook(() => usePlanViewMode());

    act(() => {
      result.current.openPreaching();
    });

    expect(mockPush).toHaveBeenCalledWith(null, "", `${mockPathname}?planView=preaching`);
  });

  it("begins the sermon at its beginning when it is opened here, and leaves its place alone on Back and Forward", () => {
    const scrolled = jest.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    const at = (query: string) => (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams(query));
    at("");
    const { result, rerender } = renderHook(() => usePlanViewMode());
    act(() => result.current.openPreaching());
    expect(scrolled).not.toHaveBeenCalled(); // the plan does not jump before the sermon stands in its place
    at("planView=preaching"); rerender();
    expect(scrolled.mock.calls).toEqual([[0, 0]]);
    at(""); rerender();
    at("planView=preaching"); rerender();
    expect(scrolled).toHaveBeenCalledTimes(1);
    scrolled.mockRestore();
  });

  it("begins at the beginning when the screen is another instance by then: a copy for reading gave way to the editor", () => {
    const scrolled = jest.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
    const copy = renderHook(() => usePlanViewMode());
    act(() => copy.result.current.openPreaching());
    copy.unmount();
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams("planView=preaching"));
    renderHook(() => usePlanViewMode());
    expect(scrolled.mock.calls).toEqual([[0, 0]]);
    scrolled.mockRestore();
  });

  it("makes one step of history of two quick presses", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams());
    const { result } = renderHook(() => usePlanViewMode());
    act(() => { result.current.openPreaching(); result.current.openPreaching(); });
    expect(mockPush).toHaveBeenCalledTimes(1);
  });

  it("closes the view (clears planView param)", () => {
    (useSearchParams as jest.Mock).mockReturnValue(new URLSearchParams("planView=overlay"));
    const { result } = renderHook(() => usePlanViewMode());

    act(() => {
      result.current.close();
    });

    expect(mockReplace).toHaveBeenCalledWith(null, "", mockPathname);
  });
});
