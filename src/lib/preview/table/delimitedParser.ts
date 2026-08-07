export type DelimitedParserState = {
  field: string;
  fieldStarted: boolean;
  row: string[];
  inQuotes: boolean;
  quotePending: boolean;
  skipLf: boolean;
};

export type DelimitedParserResult = {
  state: DelimitedParserState;
  rows: string[][];
};

const MAX_CELL_CHARS = 128 * 1024;

export function createDelimitedParserState(): DelimitedParserState {
  return {
    field: "",
    fieldStarted: false,
    row: [],
    inQuotes: false,
    quotePending: false,
    skipLf: false,
  };
}

export function consumeDelimitedText(
  initial: DelimitedParserState,
  text: string,
  delimiter: string,
  final = false,
): DelimitedParserResult {
  const state = {
    ...initial,
    row: [...initial.row],
  };
  const rows: string[][] = [];

  const append = (character: string) => {
    if (state.field.length < MAX_CELL_CHARS) {
      state.field += character;
    }
    state.fieldStarted = true;
  };

  const finishField = () => {
    state.row.push(state.field);
    state.field = "";
    state.fieldStarted = false;
  };

  const finishRow = () => {
    finishField();
    rows.push(state.row);
    state.row = [];
  };

  for (const character of text) {
    if (state.skipLf) {
      state.skipLf = false;
      if (character === "\n") {
        continue;
      }
    }

    if (state.inQuotes) {
      if (state.quotePending) {
        if (character === '"') {
          append('"');
          state.quotePending = false;
          continue;
        }
        state.inQuotes = false;
        state.quotePending = false;
      } else if (character === '"') {
        state.quotePending = true;
        continue;
      } else {
        append(character);
        continue;
      }
    }

    if (character === '"' && state.field.length === 0) {
      state.inQuotes = true;
      state.fieldStarted = true;
    } else if (character === delimiter) {
      finishField();
    } else if (character === "\n") {
      finishRow();
    } else if (character === "\r") {
      finishRow();
      state.skipLf = true;
    } else {
      append(character);
    }
  }

  if (final) {
    if (state.quotePending) {
      state.inQuotes = false;
      state.quotePending = false;
    }
    if (state.fieldStarted || state.field.length > 0 || state.row.length > 0 || state.inQuotes) {
      finishRow();
    }
  }

  return { state, rows };
}
