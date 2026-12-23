// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NumberInput } from "./Preferences";

beforeEach(() => {
  document.body.innerHTML = "";
});

describe("NumberInput", () => {
  it("commits a typed value once, on blur, without clamping per keystroke", () => {
    const onChange = vi.fn();
    render(<NumberInput value={2000} min={100} max={50000} onChange={onChange} />);
    const input = screen.getByRole("spinbutton");
    for (const v of ["5", "50", "500", "5000"]) fireEvent.change(input, { target: { value: v } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(5000);
  });

  it("clamps a typed value below the minimum on commit", () => {
    const onChange = vi.fn();
    render(<NumberInput value={2000} min={100} max={50000} onChange={onChange} />);
    const input = screen.getByRole("spinbutton");
    fireEvent.change(input, { target: { value: "3" } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(100);
  });

  it("restores the stored value when cleared and blurred", () => {
    const onChange = vi.fn();
    render(<NumberInput value={2000} min={100} max={50000} onChange={onChange} />);
    const input = screen.getByRole("spinbutton");
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
    expect(input).toHaveValue(2000);
  });

  it("commits on Enter", () => {
    const onChange = vi.fn();
    render(<NumberInput value={13} min={9} max={24} onChange={onChange} />);
    const input = screen.getByRole("spinbutton");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(12);
  });

  it("re-syncs when the value changes from outside", () => {
    const onChange = vi.fn();
    const { rerender } = render(<NumberInput value={2000} min={100} max={50000} onChange={onChange} />);
    rerender(<NumberInput value={500} min={100} max={50000} onChange={onChange} />);
    expect(screen.getByRole("spinbutton")).toHaveValue(500);
  });
});
