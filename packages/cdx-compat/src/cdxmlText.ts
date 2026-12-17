import { elementView, type OrderedXmlTree } from "./cdxmlXml";

/** Name prefix of the object tags ChemDraft writes for its own file envelope. */
export const ChemDraftObjectTagPrefix = "org.chemdraft/";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function textContent(children: OrderedXmlTree): string {
  return children.map((child) => {
    const text = child["#text"];
    // The XML parser coerces standalone numeric/boolean runs. Subscripts such as the 3 in
    // SO3 are still text, both in atom labels and in the standalone importText path.
    if (typeof text === "string" || typeof text === "number" || typeof text === "boolean") {
      return String(text);
    }
    const cdata = cdataContent(child["#cdata"]);
    if (cdata !== undefined) {
      return cdata;
    }
    const element = elementView(child);
    return element ? textContent(element.children) : "";
  }).join("");
}

export function cdataContent(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => {
      if (isRecord(item) && typeof item["#text"] === "string") {
        return item["#text"];
      }
      return "";
    }).join("");
  }
  return undefined;
}
