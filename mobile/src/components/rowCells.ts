import { createContext } from "react";

// What a list's cells tell the screen that draws it (RowCell): a row laid
// out, by its key, with its height, and a row gone from what is drawn.
export type RowCellWatch = {
  laidOut: (key: string, height: number) => void;
  gone: (key: string) => void;
};

export const RowCellContext = createContext<RowCellWatch | null>(null);
