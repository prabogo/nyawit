import { describe, expect, it } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { RecordingConsole } from "../src/components/recording-console";

function render(localMode: boolean, stopped = false): string {
  return renderToStaticMarkup(
    <RecordingConsole
      sessionId="rec_1"
      viewerUrl={null}
      initialSteps={[]}
      stopped={stopped}
      assets={[]}
      localMode={localMode}
    />,
  );
}

describe("RecordingConsole", () => {
  it("puts Stop recording above the captured steps", () => {
    const html = render(false);

    expect(html.indexOf("Stop recording")).toBeGreaterThanOrEqual(0);
    expect(html.indexOf("Stop recording")).toBeLessThan(html.indexOf("Recorded steps"));
  });

  it("hides the live section when the desktop owns the browser window", () => {
    const html = render(true);

    expect(html).not.toContain("Recording browser");
    expect(html).toContain("Stop recording");
  });

  it("shows the embedded live section in the browser deployment", () => {
    expect(render(false)).toContain("Recording browser");
  });

  it("saves a recording without a spec env field", () => {
    const html = render(true, true);

    expect(html).toContain("Save spec");
    expect(html).not.toContain("Spec env");
    expect(html).not.toContain('name="specEnv"');
  });
});
