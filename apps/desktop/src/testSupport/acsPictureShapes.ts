// The four shapes of the pictures rejected in #655 b (bonds next to labels drawn as stubs), each written here as a
// one-fragment CDXML at ACS 1996 geometry from this file's own coordinates (points). No file is read.

export interface PictureFileAtom {
  id: string; p: [number, number]; element?: number; charge?: number; isotope?: number; hydrogens: number;
  label?: string; t?: [number, number];
}
export type PictureFileBond = [from: string, to: string, order: number, display?: string];

/** The root settings a file drawn with ACS 1996 settings states, as a drawing program writes them. */
export const acsRootSettings = 'BondLength="14.4" LineWidth="0.6" BoldWidth="2" HashSpacing="2.5" MarginWidth="1.6" '
  + 'BondSpacing="18" ChainAngle="120" LabelFont="3" LabelSize="10" LabelFace="96" CaptionFont="3" CaptionSize="10"';

/** A one-fragment CDXML page with `root` as its root settings, its labels placed by a text position and justification. */
export function pictureCdxml(root: string, atoms: readonly PictureFileAtom[], bonds: readonly PictureFileBond[]): string {
  const nodes = atoms.map((atom) => `<n id="${atom.id}" p="${atom.p.join(" ")}"`
    + (atom.element ? ` Element="${atom.element}"` : "") + (atom.charge ? ` Charge="${atom.charge}"` : "")
    + (atom.isotope ? ` Isotope="${atom.isotope}"` : "") + ` NumHydrogens="${atom.hydrogens}">`
    + (atom.label ? `<t p="${atom.t!.join(" ")}" LabelJustification="Left"><s font="3" size="10" face="96">${atom.label}</s></t>` : "")
    + "</n>").join("\n");
  const links = bonds.map(([from, to, order, display], index) =>
    `<b id="${100 + index}" B="${from}" E="${to}" Order="${order}"${display ? ` Display="${display}"` : ""}/>`).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<CDXML ${root}>
<fonttable><font id="3" charset="iso-8859-1" name="Arial"/></fonttable>
<page id="1"><fragment id="2">
${nodes}
${links}
</fragment></page></CDXML>`;
}

const nitroBonds: PictureFileBond[] = [
  ["3", "4", 1], ["3", "8", 2], ["4", "5", 2], ["5", "6", 1], ["6", "7", 2], ["7", "8", 1], ["8", "9", 1], ["9", "10", 2], ["9", "11", 1]
];

export const pictureShapes: Record<string, { atoms: PictureFileAtom[]; bonds: PictureFileBond[] }> = {
  "rotated nitrobenzene": { bonds: nitroBonds, atoms: [
    { id: "3", p: [40.9691, 19.7124], hydrogens: 1 }, { id: "4", p: [26.6534, 18], hydrogens: 1 },
    { id: "5", p: [18, 29.4638], hydrogens: 1 }, { id: "6", p: [23.5766, 42.66], hydrogens: 1 },
    { id: "7", p: [37.8405, 44.4909], hydrogens: 1 }, { id: "8", p: [46.5067, 32.9984], hydrogens: 0 },
    { id: "9", p: [61.5215, 34.8601], element: 7, charge: 1, hydrogens: 0, label: "N", t: [57.9115, 38.4401] },
    { id: "10", p: [65.9852, 46.7311], element: 8, hydrogens: 0, label: "O", t: [62.0952, 50.3111] },
    { id: "11", p: [68.8673, 24.4273], element: 8, charge: -1, hydrogens: 0, label: "O", t: [64.9773, 28.0073] }
  ] },
  "labelled aminoethanol": { bonds: [["3", "4", 1], ["4", "5", 1], ["4", "6", 1, "WedgeBegin"]], atoms: [
    { id: "3", p: [20, 40], hydrogens: 3 }, { id: "4", p: [32.47, 32.8], hydrogens: 1 },
    { id: "5", p: [44.94, 40], element: 7, hydrogens: 2, label: "NH2", t: [41.34, 43.6] },
    { id: "6", p: [32.47, 18.4], element: 8, isotope: 18, hydrogens: 1, label: "OH", t: [28.87, 22] }
  ] },
  "flat nitrobenzene": { bonds: nitroBonds, atoms: [
    { id: "3", p: [47.2, 27.529], hydrogens: 1 }, { id: "4", p: [32.8, 27.529], hydrogens: 1 },
    { id: "5", p: [25.6, 40], hydrogens: 1 }, { id: "6", p: [32.8, 52.471], hydrogens: 1 },
    { id: "7", p: [47.2, 52.471], hydrogens: 1 }, { id: "8", p: [54.4, 40], hydrogens: 0 },
    { id: "9", p: [68.8, 40], element: 7, charge: 1, hydrogens: 0, label: "N", t: [65.2, 43.6] },
    { id: "10", p: [76, 52.47], element: 8, hydrogens: 0, label: "O", t: [72.4, 56.07] },
    { id: "11", p: [76, 27.53], element: 8, charge: -1, hydrogens: 0, label: "O", t: [72.4, 31.13] }
  ] },
  "silver sulfonate": { bonds: [["3", "4", 1], ["4", "5", 2], ["4", "6", 2], ["4", "7", 1], ["7", "8", 1]], atoms: [
    { id: "3", p: [46.5085, 26.5747], hydrogens: 3 },
    { id: "4", p: [35.0694, 29.0993], element: 16, hydrogens: 0, label: "S", t: [31.7344, 32.6793] },
    { id: "5", p: [37.8906, 39.5374], element: 8, hydrogens: 0, label: "O", t: [34.0006, 43.1174] },
    { id: "6", p: [31.7497, 18], element: 8, hydrogens: 0, label: "O", t: [27.8597, 21.58] },
    { id: "7", p: [24.4775, 33.0627], element: 8, charge: -1, hydrogens: 0, label: "O", t: [20.5875, 36.6427] },
    { id: "8", p: [18, 49.6768], element: 47, charge: 1, hydrogens: 0, label: "Ag", t: [11.885, 53.2568] }
  ] }
};
