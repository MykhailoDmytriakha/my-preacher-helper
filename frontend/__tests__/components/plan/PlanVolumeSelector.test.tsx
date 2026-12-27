import { act, fireEvent, render, screen, within } from "@testing-library/react";
import React from "react";

import "@testing-library/jest-dom";
import PlanVolumeSelector from "@/components/plan/PlanVolumeSelector";
import { resetPlanVolumeForTests } from "@/components/plan/planVolume";
import { connectAccount, resetAccountChoicesForTests, setAccountReading, setAccountWriter } from "@/utils/accountChoice";

import en from "../../../locales/en/translation.json";

import type { PlanPart } from "@/components/plan/planVolume";

jest.mock("@locales/useTranslation", () => ({
  useTranslation: () => ({ t: (key: string) => key.split(".").reduce<unknown>((node, name) => (node as Record<string, unknown>)?.[name], en) ?? key }),
}));

const PARTS: PlanPart[] = ["introduction", "main", "conclusion"];
const renderAll = () => render(<>{PARTS.map((part) => <PlanVolumeSelector key={part} part={part} />)}</>);
const chosen = () => ["introduction", "main part", "conclusion"].map((name) =>
  within(screen.getByRole("group", { name: `Plan length: ${name}` })).getByRole("button", { pressed: true }).textContent);
const pick = (name: string, volume: string) => fireEvent.click(
  within(screen.getByRole("group", { name: `Plan length: ${name}` })).getByRole("button", { name: volume }));

describe("PlanVolumeSelector", () => {
  beforeEach(() => {
    localStorage.clear();
    resetPlanVolumeForTests();
    resetAccountChoicesForTests();
  });

  it("starts short, medium, short, and a choice changes its own part only", () => {
    renderAll();
    expect(chosen()).toEqual(["Short", "Medium", "Short"]);

    pick("conclusion", "Detailed");
    expect(chosen()).toEqual(["Short", "Medium", "Detailed"]);
  });

  it("finds the choice again on the next visit", () => {
    const view = renderAll();
    pick("introduction", "Medium");
    view.unmount();
    resetPlanVolumeForTests();

    renderAll();
    expect(chosen()).toEqual(["Medium", "Medium", "Short"]);
  });

  it("replaces an unreadable record with the starting volumes, part by part", () => {
    localStorage.setItem("plan:volume", JSON.stringify({ introduction: "huge", main: "exegetical" }));
    renderAll();
    expect(chosen()).toEqual(["Short", "Detailed", "Short"]);
  });

  it("shows what the account holds and writes the changed part to it", () => {
    const writer = jest.fn().mockResolvedValue(undefined);
    renderAll();
    act(() => {
      connectAccount("owner");
      setAccountReading({ planVolume: { main: "exegetical" } }, true);
      setAccountWriter(writer);
    });
    expect(chosen()).toEqual(["Short", "Detailed", "Short"]);

    pick("introduction", "Medium");
    expect(writer).toHaveBeenCalledWith("planVolume", { introduction: "narrative" }, expect.anything());
    expect(chosen()).toEqual(["Medium", "Detailed", "Short"]);
  });

  it("cannot be changed while the account cannot be written", () => {
    renderAll();
    act(() => { connectAccount("owner"); });
    screen.getAllByRole("button").forEach((button) => expect(button).toBeDisabled());
  });
});
