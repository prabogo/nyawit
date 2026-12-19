import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { DesktopTitlebar } from "../src/components/desktop-titlebar";

describe("desktop title bar", () => {
  it("renders nothing without the desktop bridge", () => {
    expect(renderToStaticMarkup(<DesktopTitlebar />)).toBe("");
  });
});
