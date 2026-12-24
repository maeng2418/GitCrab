import { useState } from "react";
import { useEvent } from "../useEvent";

/** An open diff takes the left panel's room; closing it brings the panel back unless the user had
 * closed it themselves. Toggling while a diff shows only lasts for that diff. */
export function useLeftPanel(diffShowing: boolean) {
  const [leftOpen, setLeftOpen] = useState(() => localStorage.getItem("gitcrab.leftPanel") !== "closed");
  const [leftOverDiff, setLeftOverDiff] = useState(false);
  if (!diffShowing && leftOverDiff) setLeftOverDiff(false);
  const leftShown = diffShowing ? leftOverDiff : leftOpen;
  const toggleLeft = useEvent(() => {
    if (diffShowing) return setLeftOverDiff((o) => !o);
    setLeftOpen((o) => {
      localStorage.setItem("gitcrab.leftPanel", o ? "closed" : "open");
      return !o;
    });
  });

  return { leftShown, toggleLeft };
}
