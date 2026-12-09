import { describe, expect, it } from "vitest";
import { filterFromParams, filterToApi, filterToQuery, makeFilter } from "./filter";

describe("notes filter", () => {
  it("reads folder, tag and content type from the URL as separate filters", () => {
    const f = filterFromParams({ folder: "Home", tag: "#ideas", has: "sketch" });
    expect(f).toMatchObject({ folder: "Home", tag: "ideas", has: "sketch", active: true });
    expect(filterToQuery(f)).toBe("folder=Home&tag=ideas&has=sketch");
    expect(filterToApi(f)).toMatchObject({ folder: "Home", tag: "ideas", has: "sketch" });
  });

  it("keeps the old ?type= links working", () => {
    expect(filterFromParams({ type: "table" }).has).toBe("table");
  });

  it("drops folder/tag/type in Recently deleted", () => {
    const f = makeFilter({ deleted: true, folder: "Home", has: "sketch", q: "x" });
    expect(f).toMatchObject({ deleted: true, folder: undefined, has: undefined, q: "x" });
    expect(filterToQuery(f)).toBe("q=x&deleted=1");
  });

  it("is inactive without any filter", () => {
    expect(filterFromParams({}).active).toBe(false);
    expect(filterToQuery(filterFromParams({}))).toBe("");
  });
});
