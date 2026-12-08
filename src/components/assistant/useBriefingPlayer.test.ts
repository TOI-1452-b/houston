import { describe, expect, it } from "vitest";
import { takeSentences } from "./useBriefingPlayer";

describe("takeSentences", () => {
  it("splits complete sentences and keeps the rest", () => {
    expect(takeSentences("Good evening, Lenny. Three things need you. The no")).toEqual([["Good evening, Lenny.", "Three things need you."], " The no"]);
  });
  it("waits when a sentence may continue (3.5)", () => {
    expect(takeSentences("Revenue grew 3.")).toEqual([[], "Revenue grew 3."]);
    expect(takeSentences("Revenue grew 3.5 percent. ")).toEqual([["Revenue grew 3.5 percent."], " "]);
  });
  it("flushes the rest at the end", () => {
    expect(takeSentences("Do the data room first", true)).toEqual([["Do the data room first"], ""]);
  });
});
