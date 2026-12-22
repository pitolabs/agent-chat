import type { Element, Nodes, Root } from "hast";

/** From this many columns a table is shown as cards where it cannot fit (below 40rem), and from this many always. */
const STACK_FROM = 4;
const ALWAYS_STACK_FROM = 8;

const ROLES: Record<string, string> = {
	table: "table",
	thead: "rowgroup",
	tbody: "rowgroup",
	tr: "row",
	th: "columnheader",
	td: "cell",
};

function isElement(node: Nodes): node is Element {
	return node.type === "element";
}

function textOf(node: Nodes): string {
	if (node.type === "text") return node.value;
	return isElement(node) ? node.children.map(textOf).join("") : "";
}

function cells(row: Element): Element[] {
	return row.children.filter(
		(child): child is Element => isElement(child) && (child.tagName === "th" || child.tagName === "td"),
	);
}

function walk(node: Element | Root, visit: (element: Element) => void) {
	for (const child of node.children) {
		if (isElement(child)) {
			visit(child);
			walk(child, visit);
		}
	}
}

/**
 * Marks the tables a phone cannot show as columns: `data-stack` ("narrow" from 5 columns, "always" from 8), a
 * `data-label` on every body cell (its column's heading, which the stacked cards print before the value) and the ARIA
 * table roles that a changed `display` would otherwise take away. The CSS is in globals.css.
 */
export function rehypeStackableTables() {
	return (tree: Root) => {
		walk(tree, (table) => {
			if (table.tagName !== "table") return;
			const head = table.children.find((child): child is Element => isElement(child) && child.tagName === "thead");
			const headRow = head?.children.find((child): child is Element => isElement(child) && child.tagName === "tr");
			const labels = headRow ? cells(headRow).map((cell) => textOf(cell).trim()) : [];
			if (labels.length < STACK_FROM) return;
			table.properties.dataStack = labels.length >= ALWAYS_STACK_FROM ? "always" : "narrow";
			walk(table, (element) => {
				const role = ROLES[element.tagName];
				if (role) element.properties.role = role;
				if (element.tagName === "tr") {
					cells(element).forEach((cell, index) => {
						if (cell.tagName !== "td") return;
						cell.properties.dataLabel = labels[index] ?? "";
						// One grid item per value: its inline Markdown (bold, links) stays together beside the label.
						cell.children = [{ type: "element", tagName: "span", properties: {}, children: cell.children }];
					});
				}
			});
			table.properties.role = ROLES.table;
		});
	};
}
