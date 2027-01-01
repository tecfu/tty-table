import { allocateProportionalWidths, truncate, wrap } from "../src/format"
import { displayWidth, fitGraphemesToOneCell } from "../src/ansi"
import { wrapCellText } from "../src/format"

describe("proportional column allocation", () => {
  it("fits constrained columns to the available table width", () => {
    const widths = allocateProportionalWidths([13, 17, 19], 30)
    expect(widths.reduce((sum, width) => sum + width, 0)).toBe(30)
    expect(widths.every((width) => width >= 2)).toBe(true)
  })
})

describe("smartwrap v4 integration", () => {
  it("wraps text at the requested cell width", () => {
    expect(wrap("break at word", {}, 10)).toBe("break at\nword")
  })

  it("breaks long words when truncating to the requested width", () => {
    expect(truncate("abcdefghijk", { truncate: "…" }, 10)).toBe("abcdefghi…")
  })

  it("preserves ANSI-styled astral text that fits", () => {
    const styled = "\u001b[32mok\u001b[39m 👍 all tests passed"
    const trailingEmoji = "a\u001b[31mb😀"

    expect(wrap(styled, {}, 40)).toBe(styled)
    expect(wrap(trailingEmoji, {}, 10)).toBe(trailingEmoji)
  })

  it("does not truncate text that already fits", () => {
    expect(truncate("abcdef", { truncate: "…" }, 10)).toBe("abcdef")
  })

  it("budgets multi-cell truncate strings by display width", () => {
    expect(displayWidth(truncate("abcdefghijk", { truncate: "⚡" }, 10))).toBe(10)
  })
})

describe("breakword width vs legacy wcwidth disagreements", () => {
  // smartwrap v4 / breakword measure some symbols as 2 cells that wcwidth 1.x scored as 1.
  it("scores emoji-presentation symbols at 2 cells", () => {
    expect(displayWidth("⚡")).toBe(2) // U+26A1 HIGH VOLTAGE SIGN
    expect(displayWidth("⭐")).toBe(2) // U+2B50 WHITE MEDIUM STAR
    expect(displayWidth("✅")).toBe(2) // U+2705 WHITE HEAVY CHECK MARK
  })

  it("still scores typical symbols that remain 1 cell", () => {
    expect(displayWidth("⚠")).toBe(1) // U+26A0 WARNING SIGN (not Emoji_Presentation by default)
    expect(displayWidth("★")).toBe(1) // U+2605 BLACK STAR
    expect(displayWidth("✔")).toBe(1) // U+2714 HEAVY CHECK MARK
  })

  it("wraps a line containing a 2-cell symbol within the target width", () => {
    // "ab⚡cd" = 1+1+2+1+1 = 6 cells; width 4 should break after the symbol budget is spent
    const out = wrap("ab⚡cd", {}, 4)
    const lines = out.split("\n")
    expect(lines.every((line) => displayWidth(line) <= 4)).toBe(true)
    expect(out).toContain("⚡")
  })
})

describe("ANSI display width", () => {
  it("ignores OSC 8 hyperlink controls when measuring visible text", () => {
    const hyperlink = "\u001b]8;;https://example.com\u001b\\link\u001b]8;;\u001b\\"
    expect(displayWidth(hyperlink)).toBe(4)
  })

  it("ignores OSC 8 controls terminated by BEL", () => {
    const hyperlink = "\u001b]8;;https://example.com\u0007link\u001b]8;;\u0007"
    expect(displayWidth(hyperlink)).toBe(4)
    expect(wrap(hyperlink, {}, 4)).toBe(hyperlink)
  })

  it("wraps or truncates the label without splitting an OSC 8 sequence", () => {
    const hyperlink = "\u001b]8;id=docs;https://example.com\u001b\\abcdef\u001b]8;;\u001b\\"
    expect(wrap(hyperlink, {}, 3)).toBe("abc\ndef")
    expect(truncate(hyperlink, { truncate: "…" }, 4)).toBe("abc…")
  })

  it("preserves OSC 8 controls when fitting an emoji to a one-cell column", () => {
    const hyperlink = "\u001b]8;;https://example.com\u001b\\😀\u001b]8;;\u001b\\"
    expect(fitGraphemesToOneCell(hyperlink, "?")).toBe("\u001b]8;;https://example.com\u001b\\?\u001b]8;;\u001b\\")
  })
})


describe("ANSI-safe wrapping", () => {
  it("preserves an inline style across a wrap boundary", () => {
    const config = {
      table: { columnWidths: [12], header: [] },
      paddingLeft: 0,
      paddingRight: 0,
      GUTTER: 1
    }
    const styled = "prefix \u001b[31mstyled text crosses the boundary\u001b[39m suffix"
    const result = wrapCellText(config, styled, 0, { align: "left", paddingLeft: 0, paddingRight: 0 }, "body")
    expect(result.cell.length).toBeGreaterThan(1)
    const continuation = result.cell.slice(1).filter((line: string) => line.includes("styled"))
    expect(continuation.length).toBeGreaterThan(0)
    expect(continuation.every((line: string) => line.includes("\u001b[31m"))).toBe(true)
  })

  it("preserves the active style when boundary and inline ANSI are mixed", () => {
    const config = {
      table: { columnWidths: [12], header: [] },
      paddingLeft: 0,
      paddingRight: 0,
      GUTTER: 1
    }
    const styled = "\u001b[31mprefix \u001b[1mstyled text crosses the boundary\u001b[22m suffix\u001b[39m"
    const result = wrapCellText(config, styled, 0, { align: "left", paddingLeft: 0, paddingRight: 0 }, "body")
    const continuation = result.cell.slice(1).filter((line: string) => line.includes("styled"))
    expect(continuation.length).toBeGreaterThan(0)
    expect(continuation.every((line: string) => line.includes("\u001b[31m"))).toBe(true)
  })
})
