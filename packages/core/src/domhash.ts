/**
 * Normalized DOM shape hash: the hard parity gate. Node counts within 6% are necessary
 * but not sufficient - equal counts are compatible with entirely different update paths.
 *
 * Normalization: attribute NAMES only (values excluded); comments skipped; EMPTY text nodes
 * skipped; and runs of adjacent text nodes collapsed to one `#text`. The hash must not be a
 * function of how a framework represents list boundaries internally, which is an artifact,
 * not a difference in what was rendered: React emits neither, Solid and Svelte interleave
 * template markers, and Svelte 5's `{#each}` adds empty text nodes as anchors (measured:
 * 40 text nodes against React's and Solid's 38, with element counts identical at 38).
 *
 * The artifact is reported rather than hidden: `countNodes` returns `emptyText` separately,
 * so the anchor difference appears in every row exactly as comment counts do.
 */
export function domShapeSignature(root: Element): string {
  const parts: string[] = [];
  walk(root, parts);
  return parts.join("");
}

function walk(node: Node, parts: string[]): void {
  if (node.nodeType === 1) {
    const el = node as Element;
    const names: string[] = [];
    const attrs = el.attributes;
    for (let i = 0; i < attrs.length; i++) names.push(attrs[i]!.name);
    names.sort();
    parts.push("<", el.tagName.toLowerCase());
    if (names.length > 0) parts.push(" ", names.join(","));
    parts.push(">");
    let sawText = false;
    for (let child = node.firstChild; child !== null; child = child.nextSibling) {
      if (child.nodeType === 8) continue; // comment: reported separately, never hashed
      if (child.nodeType === 3) {
        // An empty text node is a list-boundary anchor, not rendered content.
        if ((child.nodeValue ?? "") === "") continue;
        if (!sawText) {
          parts.push("#text");
          sawText = true;
        }
        continue;
      }
      sawText = false;
      walk(child, parts);
    }
    parts.push("</", el.tagName.toLowerCase(), ">");
  }
}

/** FNV-1a, 32-bit, hex. Synchronous so it can run inside a measured page cheaply. */
export function fnv1a(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export function domShapeHash(root: Element): string {
  return fnv1a(domShapeSignature(root));
}

export interface NodeCounts {
  total: number;
  element: number;
  text: number;
  /** Empty text nodes: list-boundary anchors. Reported, never folded into the total. */
  emptyText: number;
  comment: number;
}

export function countNodes(root: ParentNode & Node): NodeCounts {
  const counts: NodeCounts = { total: 0, element: 0, text: 0, emptyText: 0, comment: 0 };
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT | NodeFilter.SHOW_COMMENT,
  );
  while (walker.nextNode()) {
    counts.total++;
    const node = walker.currentNode;
    const t = node.nodeType;
    if (t === 1) counts.element++;
    else if (t === 3) {
      counts.text++;
      if ((node.nodeValue ?? "") === "") counts.emptyText++;
    } else counts.comment++;
  }
  return counts;
}
