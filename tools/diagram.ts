/** Draws the `diagram` blocks of a lab: rows of boxes and arrows, in HTML. Their shape is in schemas/diagram.schema.json. */

interface Box {
  box: string;
  note?: string;
  kind?: string;
  in?: Row[];
}
interface Arrow {
  arrow: string;
  way?: 'on' | 'both' | 'back' | 'cut';
}
type Row = Box | Arrow | (Box | Arrow)[];

export interface Diagram {
  alt: string;
  caption?: string;
  rows: Row[];
}

const isArrow = (item: Box | Arrow): item is Arrow => 'arrow' in item;

/** `inline` turns the Markdown of a line into HTML, `escape` protects an attribute. */
export function drawDiagram({ alt, caption, rows }: Diagram, inline: (text: string) => string, escape: (text: string) => string): string {
  const arrow = ({ arrow: text, way = 'on' }: Arrow) =>
    `<div class="d-arrow d-${way}"><span class="d-line"></span>${text ? `<span class="d-label">${inline(text)}</span>` : ''}</div>`;
  const box = (item: Box) =>
    `<div class="d-box${item.kind ? ` d-${item.kind}` : ''}"><span class="d-name">${inline(item.box)}</span>` +
    `${item.note ? `<span class="d-note">${inline(item.note)}</span>` : ''}${item.in ? `<div class="d-in">${all(item.in)}</div>` : ''}</div>`;
  const one = (item: Box | Arrow) => (isArrow(item) ? arrow(item) : box(item));
  // A row of arrows leads to the row below; arrows among boxes link them.
  const kind = (row: (Box | Arrow)[]) => (row.every(isArrow) ? ' d-fan' : row.some(isArrow) ? ' d-chain' : '');
  const all = (list: Row[]): string =>
    list.map((row) => (Array.isArray(row) ? `<div class="d-row${kind(row)}">${row.map(one).join('')}</div>` : one(row))).join('');
  // For a screen reader, the drawing is a picture and `alt` says what it shows.
  return `<figure class="diagram"><div role="img" aria-label="${escape(alt)}">${all(rows)}</div>${caption ? `<figcaption>${inline(caption)}</figcaption>` : ''}</figure>\n`;
}
