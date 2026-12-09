import { describe, expect, it } from "vitest";
import { presentationFrom } from "../../src/lib/presentation";

describe("presentation video setting", () => {
  it("is absent unless the deployment names a video", () => {
    expect(presentationFrom({})).toBeNull();
    expect(presentationFrom({ AXR_PRESENTATION_VIDEO: "  " })).toBeNull();
    expect(presentationFrom({ AXR_PRESENTATION_POSTER: "/media/poster.jpg" })).toBeNull();
  });

  it("takes a path on this site or an https address", () => {
    expect(
      presentationFrom({
        AXR_PRESENTATION_VIDEO: "/media/presentation-fr.mp4",
        AXR_PRESENTATION_POSTER: "/media/presentation-fr.jpg",
      }),
    ).toEqual({ video: "/media/presentation-fr.mp4", poster: "/media/presentation-fr.jpg" });
    expect(presentationFrom({ AXR_PRESENTATION_VIDEO: "https://example.org/v.mp4" })).toEqual({
      video: "https://example.org/v.mp4",
      poster: null,
    });
  });

  it("ignores any other address", () => {
    for (const value of [
      "http://example.org/v.mp4",
      "javascript:alert(1)",
      "//example.org/v.mp4",
      "/media/../secret",
      "media/v.mp4",
      '/media/v.mp4"><script>',
    ])
      expect(presentationFrom({ AXR_PRESENTATION_VIDEO: value })).toBeNull();
    expect(
      presentationFrom({
        AXR_PRESENTATION_VIDEO: "/media/v.mp4",
        AXR_PRESENTATION_POSTER: "data:x",
      }),
    ).toEqual({ video: "/media/v.mp4", poster: null });
  });
});
