import { describe, expect, it } from "vitest";
import {
  consumeDelimitedText,
  createDelimitedParserState,
} from "./delimitedParser";

function parse(chunks: string[], delimiter = ",") {
  let state = createDelimitedParserState();
  const rows: string[][] = [];
  for (const [index, chunk] of chunks.entries()) {
    const result = consumeDelimitedText(
      state,
      chunk,
      delimiter,
      index === chunks.length - 1,
    );
    state = result.state;
    rows.push(...result.rows);
  }
  return rows;
}

describe("delimitedParser", () => {
  it("parses comma-separated rows and CRLF", () => {
    expect(parse(["name,score\r\na,1\r\nb,2\r\n"])).toEqual([
      ["name", "score"],
      ["a", "1"],
      ["b", "2"],
    ]);
  });

  it("handles quoted delimiters, newlines, and escaped quotes", () => {
    expect(parse(["name,comment\n\"a,b\",\"line", "\none\"\"x\"\"\"\n"])).toEqual([
      ["name", "comment"],
      ["a,b", "line\none\"x\""],
    ]);
  });

  it("keeps fields and quoted records across chunks", () => {
    expect(parse(["a\tb\n1\t\"two", "\tvalues\"\n"], "\t")).toEqual([
      ["a", "b"],
      ["1", "two\tvalues"],
    ]);
  });

  it("flushes the final row without a trailing newline", () => {
    expect(parse(["a,b\n1,2"])).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("keeps an empty quoted final field", () => {
    expect(parse(["name\n\"\""])).toEqual([["name"], [""]]);
  });
});
