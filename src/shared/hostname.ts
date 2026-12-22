/** Writes a hostname so it wraps after dots instead of in the middle of a word. */
export function renderHostname(element: HTMLElement, name: string): void {
  const nodes: Node[] = [];
  name.split(".").forEach((part, index) => {
    if (index > 0) nodes.push(document.createTextNode("."), document.createElement("wbr"));
    nodes.push(document.createTextNode(part));
  });
  element.replaceChildren(...nodes);
}
