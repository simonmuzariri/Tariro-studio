/** Parts on their way from the Parts panel to a drawing: by pressing one, or by dragging it there. */

/** A part to place: a starter part, a library symbol (with a footprint and value where known), or a bare footprint. */
export type PlaceRequest =
  | { kind: 'starter'; partId: string }
  | { kind: 'library'; lib: string; name: string; footprint?: string; value?: string }
  | { kind: 'footprint'; lib: string; name: string };

/** Tells one request from another: the Parts panel marks the part being placed by it. */
export const requestKey = (r: PlaceRequest) => (r.kind === 'starter' ? r.partId : `${r.kind}|${r.lib}:${r.name}|${r.kind === 'library' ? `${r.footprint ?? ''}|${r.value ?? ''}` : ''}`);

/** The drawing a dragged part can be dropped on (the editor that is open says so while it is). */
export interface DropTarget {
  /** A part is on its way: read it, so its outline follows the pointer once it is over the drawing. */
  begin(r: PlaceRequest): void;
  /** The pointer is here (client pixels). Says whether that is over the drawing. */
  over(x: number, y: number): boolean;
  drop(x: number, y: number): void;
  cancel(): void;
}

/** What the Parts panel tells the designer while a part is dragged. */
export interface PartDrag {
  start(r: PlaceRequest): void;
  move(x: number, y: number): boolean;
  end(x: number, y: number): void;
  cancel(): void;
}

/** What both drawings (schematic and board) share with the panels around them. */
export interface DrawingPanels {
  /** Chosen in the Parts panel: click to place it. */
  placeRequest: PlaceRequest | null;
  onPlaceTaken(): void;
  /** Nothing is being placed any more. */
  onPlacingDone(): void;
  /** Open the Parts panel, ready to type in its search box. */
  onFindParts(): void;
  onDropTarget(t: DropTarget | null): void;
  /** The details beside the drawing are open. */
  details: boolean;
  onDetails(on: boolean): void;
}
