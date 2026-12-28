/** Small helpers for the page. Text always goes in as text, never as HTML. */

export function find<T extends HTMLElement>(selector: string): T {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error(`The page has no ${selector}`);
  return found;
}

export function make(tag: string, className = '', ...children: (Node | string)[]): HTMLElement {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children);
  return element;
}

/** Text where `code` between backquotes is shown as code. */
export function rich(text: string): Node[] {
  return text.split('`').map((part, i) => (i % 2 ? make('code', '', part) : document.createTextNode(part)));
}
