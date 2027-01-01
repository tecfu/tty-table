import smartwrap from "smartwrap"
import { displayWidth, fitGraphemesToOneCell, replaceVisible, stripHyperlinks } from "./ansi"

const addPadding = (config: any, width: number) => {
  return width + config.paddingLeft + config.paddingRight
}

const getDisplayWidth = (value: any) => {
  return displayWidth(value.toString())
}

/**
 * Returns the widest cell give a collection of rows
 *
 * @param object columnOptions
 * @param array rows
 * @param integer columnIndex
 * @returns string
 */
const getMaxLength = (columnOptions: any, rows: any[], columnIndex: number) => {
  let widest = 0

  // Include the header value without allocating a copied rows array or a
  // synthetic header row for every column.
  if (columnOptions && (columnOptions.value || columnOptions.alias)) {
    const value = columnOptions.alias || columnOptions.value
    widest = getDisplayWidth(value)
  }

  for (const row of rows) {
    const cell = row[columnIndex]

    // A cell has to be *present*, not truthy: false, 0 and "" all render text, and
    // skipping them left the column one cell wide, so "false" came out stacked
    // vertically one character per line. Only undefined and null are excluded -
    // buildCell has already replaced them with defaultValue for the measurement run.
    if (typeof cell === "undefined" || cell === null) continue

    // check cell value is object or scalar
    const value = (typeof cell === "object" && typeof cell.value !== "undefined") ? cell.value : cell
    const width = getDisplayWidth(value)
    if (width > widest) widest = width
  }

  return widest
}

/**
 * Get total width available to this table instance
 *
 *
 */
export const getAvailableWidth = (config: any) => {
  let viewport: number

  if (process && ((process.stdout && process.stdout.columns) || (process.env && process.env.COLUMNS))) {
    // forked calls that do not inherit process.stdout must use process.env
    const columns: any = (process.stdout && process.stdout.columns) ? process.stdout.columns : process.env.COLUMNS
    viewport = Number(columns) - config.marginLeft
  /* istanbul ignore next */
  } else if (typeof (globalThis as any).window !== "undefined") {
    // browser
    viewport = (globalThis as any).window.innerWidth
  } else {
    // process.stdout.columns does not exist. assume redirecting to write stream
    // use 80 columns, which is VT200 standard
    viewport = config.COLUMNS - config.marginLeft
  }

  // table width percentage of (viewport less margin)
  if (config.width !== "auto" && /^\d+%$/.test(config.width)) {
    return Math.min(1, (config.width.slice(0, -1) * 0.01)) * viewport
  }

  // table width fixed
  if (config.width !== "auto" && /^\d+$/.test(config.width)) {
    config.FIXED_WIDTH = true
    return config.width
  }

  // table width equals viewport less margin
  // @TODO deprecate and remove "auto", which was never documented so should not be
  // an issue
  return viewport
}

export const getStringLength = (str: string) => {
  // stripAnsi(string.replace(/[^\x00-\xff]/g,'XX')).length
  return displayWidth(str)
}

// ANSI characters that demarcate the start/end of a line. Hoisted out of
// wrapCellText, which runs once per cell and was recompiling them every time.
// eslint-disable-next-line no-control-regex
const startAnsiRegexp = /^(\x1b\[[0-9;]*m)+/
// eslint-disable-next-line no-control-regex
const endAnsiRegexp = /(\x1b\[[0-9;]*m)+$/

export const wrapCellText = (
  config: any,
  cellValue: any,
  columnIndex: number,
  cellOptions: any,
  rowType: string
) => {
  // the line-boundary ANSI regexes are hoisted to module scope above

  // coerce cell value to string
  let str = cellValue.toString()

  // store matching ANSI characters
  const startMatches = str.match(startAnsiRegexp) || [""]

  // store matching ANSI characters so they can be re-attached after wrapping.
  const endMatches = str.match(endAnsiRegexp) || [""]

  // Strip only boundary ANSI. Keep every interior sequence in the text so
  // smartwrap can carry the active style state across a line boundary. This
  // also handles strings that have both boundary styles and inline styles.
  str = str.replace(startAnsiRegexp, "")
  str = str.replace(endAnsiRegexp, "")

  let alignTgt: string

  switch (rowType) {
    case ("header"):
      alignTgt = "headerAlign"
      break
    case ("body"):
      alignTgt = "align"
      break
    default:
      alignTgt = "footerAlign"
  }

  // equalize padding for centered lines
  if (cellOptions[alignTgt] === "center") {
    cellOptions.paddingLeft = cellOptions.paddingRight = Math.max(
      cellOptions.paddingRight,
      cellOptions.paddingLeft,
      0
    )
  }

  const columnWidth = config.table.columnWidths[columnIndex]

  let paddingLeft = cellOptions.paddingLeft
  let paddingRight = cellOptions.paddingRight

  // Drop padding before wrapping or truncating, not just when aligning the
  // result. Otherwise a squeezed column has a non-positive inner width and
  // truncation silently erases its content even when one display cell fits.
  const textSpace = getStringLength(str) > 0 ? 1 : 0
  const paddingBudget = Math.max(0, columnWidth - config.GUTTER - textSpace)
  if (paddingLeft + paddingRight > paddingBudget) {
    if (cellOptions[alignTgt] === "center") {
      paddingLeft = Math.min(paddingLeft, Math.ceil(paddingBudget / 2))
      paddingRight = Math.min(paddingRight, paddingBudget - paddingLeft)
    } else if (cellOptions[alignTgt] === "right") {
      paddingRight = Math.min(paddingRight, paddingBudget)
      paddingLeft = Math.min(paddingLeft, paddingBudget - paddingRight)
    } else {
      paddingLeft = Math.min(paddingLeft, paddingBudget)
      paddingRight = Math.min(paddingRight, paddingBudget - paddingLeft)
    }
  }

  // innerWidth is the width available for text within the cell
  const innerWidth = columnWidth - paddingLeft - paddingRight - config.GUTTER

  // smartwrap measures code points rather than graphemes. In one cell an
  // emoji sequence can otherwise overflow or be split into several lines.
  let replacement = "�"
  if (innerWidth === 1) {
    if (typeof config.truncate !== "string") {
      const configuredError = [...String(cellOptions.defaultErrorValue || "�")][0] || "�"
      if (getStringLength(configuredError) === 1) replacement = configuredError
    }
    str = fitGraphemesToOneCell(str, replacement)
  }

  if (typeof config.truncate === "string") {
    str = truncate(str, cellOptions, innerWidth)
  } else {
    str = wrap(str, cellOptions, innerWidth)
  }

  // format each line
  const cell = str.split("\n").map((line: string) => {
    line = line.trim()

    // Also guard the code-point fallback used in browsers without Segmenter.
    if (innerWidth === 1 && getStringLength(line) > 1) line = replaceVisible(line, replacement)
    const lineLength = getStringLength(line)

    // alignment
    if (lineLength < columnWidth) {
      let emptySpace = columnWidth - lineLength

      switch (true) {
        case (cellOptions[alignTgt] === "center"): {
          emptySpace--
          const padBoth = Math.floor(emptySpace / 2)
          const padRemainder = emptySpace % 2
          line = " ".repeat(padBoth)
            + line
            + " ".repeat(padBoth + padRemainder)
          break
        }

        // A column squeezed narrower than its padding (e.g. by one very long
        // column) only has emptySpace - 1 cells left beside the text. Like the
        // centered case, give up padding rather than overflow the column or
        // pass a negative count to repeat().
        case (cellOptions[alignTgt] === "right"): {
          const linePaddingRight = Math.min(paddingRight, emptySpace - 1)
          line = " ".repeat(emptySpace - linePaddingRight - 1)
            + line
            + " ".repeat(linePaddingRight)
          break
        }

        default: {
          const linePaddingLeft = Math.min(paddingLeft, emptySpace - 1)
          line = " ".repeat(linePaddingLeft)
            + line
            + " ".repeat(emptySpace - linePaddingLeft - 1)
        }
      }
    }

    // put ANSI color codes BACK on the beginning and end of string
    return startMatches[0] + line + endMatches[0]
  })

  return { cell, innerWidth }
}

export const truncate = (str: string, cellOptions: any, maxWidth: number) => {
  const stringWidth = displayWidth(str)

  if (maxWidth >= stringWidth) return str

  // Nothing fits. Handing a zero or negative width to the wrapper below returned
  // *more* characters than were asked for, so the cell overflowed its own border
  // and the rest of the table came out crooked.
  if (maxWidth < 1) return ""

  let marker: string = cellOptions.truncate
  let markerWidth = displayWidth(marker)

  // Same reason: a marker at least as wide as the cell left the content a
  // non-positive width. Trim the marker down and keep one cell for content.
  if (markerWidth >= maxWidth) {
    if (maxWidth < 2) {
      // a single cell cannot hold both content and a marker
      marker = ""
      markerWidth = 0
    } else {
      marker = smartwrap(stripHyperlinks(marker), {
        width: maxWidth - 1,
        breakword: true,
        trim: false
      }).split("\n")[0]!
      markerWidth = displayWidth(marker)
    }
  }

  // @TODO give user option to decide if they want to break words on wrapping
  // A truncated hyperlink could leave the rest of the row clickable.
  str = smartwrap(stripHyperlinks(str), {
    width: maxWidth - markerWidth,
    // smartwrap defaults to two cells. Only override that when the whole
    // text area is one cell; wider cells retain their existing output.
    minWidth: maxWidth === 1 ? 1 : 2,
    breakword: true
  }).split("\n")[0]!

  return str + marker
}

export const wrap = (str: string, cellOptions: any, innerWidth: number) => {
  // smartwrap can split an OSC 8 URL across rows. Keep links that fit
  // intact and wrap just the visible label when a line break is needed.
  if (str.includes("\u001B]8;")) {
    if (!str.includes("\n") && displayWidth(str) <= innerWidth) return str
    str = stripHyperlinks(str)
  }

  const outstring = smartwrap(str, {
    errorChar: cellOptions.defaultErrorValue,
    minWidth: 1,
    trim: true,
    width: innerWidth
  })

  return outstring
}

export const allocateProportionalWidths = (widths: number[], targetWidth: number, minimumWidth = 2) => {
  if (widths.length === 0 || targetWidth <= 0) return widths.map(() => minimumWidth)

  const minimumTotal = minimumWidth * widths.length
  if (minimumTotal > targetWidth) return widths.map(() => minimumWidth)

  const total = widths.reduce((sum, width) => sum + width, 0)
  if (total <= 0) return widths.map(() => minimumWidth)

  const exact = widths.map(width => width * targetWidth / total)
  const allocated = exact.map(width => Math.max(minimumWidth, Math.floor(width)))
  let remaining = targetWidth - allocated.reduce((sum, width) => sum + width, 0)

  // Give leftover cells to the largest fractional remainders. Ties retain the
  // original column order, making the result deterministic.
  const order = exact
    .map((width, index) => ({ index, remainder: width - Math.floor(width) }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index)

  for (let i = 0; i < order.length && remaining > 0; i++, remaining--) {
    allocated[order[i]!.index]!++
  }

  return allocated
}

export const getColumnWidths = (config: any, rows: any[]) => {
  const availableWidth = getAvailableWidth(config)

  // iterate over the header if we have it, iterate over the first row
  // if we do not (to step through the correct number of columns). Neither, for
  // Table([], []), means there are no columns to measure at all.
  const iterable: any[] = (config.table.header[0] && config.table.header[0].length > 0)
    ? config.table.header[0] : (rows[0] || [])

  let widths: number[] = iterable.map((column: any, columnIndex: number) => {
    let result: number

    switch (true) {
      // column width is a percentage of table width specified in column header
      case (typeof column === "object" && (/^\d+%$/.test(column.width))):
        result = (column.width.slice(0, -1) * 0.01) * availableWidth
        result = addPadding(config, result)
        break

      // column width is specified in column header
      case (typeof column === "object" && (/^\d+$/.test(column.width))):
        result = column.width
        break

      // 'auto' sets column width to its longest value in the initial data set
      default: {
        const columnOptions = (config.table.header[0][columnIndex])
          ? config.table.header[0][columnIndex] : {}
        const measurableRows = (rows.length) ? rows : config.table.header[0]

        result = getMaxLength(columnOptions, measurableRows, columnIndex)

        // add spaces for padding if not centered
        // @TODO test with if not centered conditional
        result = addPadding(config, result)
      }
    }

    // add space for gutter
    result = result + config.GUTTER
    return result
  })

  // calculate sum of all column widths (including marginLeft)
  const totalWidth = widths.reduce((prev: number, current: number) => prev + current, 0)

  // proportionately resize columns when necessary. Allocate integer display
  // cells directly instead of rounding a floating-point proportion to two
  // decimals. The old calculation could leave unused cells, or overflow by a
  // few cells depending on the decimal rounding.
  if (totalWidth > availableWidth || config.FIXED_WIDTH) {
    // The renderer reserves one cell outside the column allocation for its
    // table edge/gutter geometry, so allocate only the inner viewport width.
    const innerAvailableWidth = Math.max(0, Math.floor(availableWidth) - 1)
    widths = allocateProportionalWidths(widths, innerAvailableWidth)
  } else {
    widths = widths.map(Math.floor)
  }

  return widths
}
