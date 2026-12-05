import { describe, expect, it } from "vitest";
import { fileName } from "./printHtml";

describe("fileName", () => {
  it("replaces the characters not allowed in file names", () => {
    expect(fileName(`Cup 1/2: "Final" - E1 results`)).toBe("Cup 1_2_ _Final_ - E1 results");
    expect(fileName(" ")).toBe("file");
  });
});
