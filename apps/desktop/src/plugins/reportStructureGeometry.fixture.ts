/**
 * Real output of the NMR predictor plugin's own code (its OpenChemLib depiction and 13C report) for
 * eight synthetic drawings, as test data for reportStructureGeometry. `drawing` is the native drawing
 * (page coordinates, y down; a dashed single bond is dative), `reported` the linkedFigure structure
 * the plugin sent, and `peaks` its 13C peaks, whose atomIndices name `reported` indices.
 * Synthetic molecules only; no user files.
 */

export interface DepictionFixtureAtom {
  id: string;
  element: string;
  x: number;
  y: number;
  formalCharge: number;
  isotope?: number;
}

export interface DepictionFixtureBond {
  id: string;
  fromAtomId: string;
  toAtomId: string;
  order: "single" | "double";
  display?: { bondStyle: "dashed" };
}

export interface DepictionFixture {
  drawing: { atoms: DepictionFixtureAtom[]; bonds: DepictionFixtureBond[] };
  reported: { atoms: { index: number; x: number; y: number; element: string }[]; bonds: { from: number; to: number; order: number }[] };
  peaks: { ppm: number; atomIndices: number[] }[];
}

export const pluginDepictions = {
  amine: {
    drawing: {
      atoms: [
        { id: "c1", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "n", element: "N", x: 26, y: -15, formalCharge: 0 },
        { id: "h", element: "H", x: 26, y: -45, formalCharge: 0 },
        { id: "c2", element: "C", x: 52, y: 0, formalCharge: 0 },
        { id: "c3", element: "C", x: 78, y: -15, formalCharge: 0 }
      ],
      bonds: [
        { id: "bc1n", fromAtomId: "c1", toAtomId: "n", order: "single" },
        { id: "bnh", fromAtomId: "n", toAtomId: "h", order: "single" },
        { id: "bnc2", fromAtomId: "n", toAtomId: "c2", order: "single" },
        { id: "bc2c3", fromAtomId: "c2", toAtomId: "c3", order: "single" }
      ]
    },
    reported: {
      atoms: [
        { index: 0, x: 2.598, y: 0, element: "C" },
        { index: 1, x: 1.732, y: 0.5, element: "N" },
        { index: 2, x: 0, y: 0.5, element: "C" },
        { index: 3, x: 0.866, y: 0, element: "C" },
        { index: 4, x: 26, y: -45, element: "H" }
      ],
      bonds: [
        { from: 0, to: 1, order: 1 }, { from: 3, to: 2, order: 1 }, { from: 1, to: 3, order: 1 }
      ]
    },
    peaks: [
      { ppm: 35.9, atomIndices: [0] },
      { ppm: 14.83, atomIndices: [2] },
      { ppm: 38.41, atomIndices: [3] }
    ]
  },
  pd: {
    drawing: {
      atoms: [
        { id: "pd", element: "Pd", x: 0, y: 0, formalCharge: 0 },
        { id: "cl1", element: "Cl", x: 30, y: 0, formalCharge: 0 },
        { id: "cl2", element: "Cl", x: 0, y: 30, formalCharge: 0 },
        { id: "n", element: "N", x: -30, y: 0, formalCharge: 0 },
        { id: "h", element: "H", x: -45, y: -26, formalCharge: 0 },
        { id: "me", element: "C", x: -56, y: 15, formalCharge: 0 },
        { id: "c1", element: "C", x: -40, y: -30, formalCharge: 0 },
        { id: "c2", element: "C", x: -15, y: -50, formalCharge: 0 },
        { id: "p", element: "P", x: 0, y: -30, formalCharge: 0 },
        { id: "pa", element: "C", x: 26, y: -45, formalCharge: 0 },
        { id: "pb", element: "C", x: 20, y: -15, formalCharge: 0 }
      ],
      bonds: [
        { id: "bpdcl1", fromAtomId: "pd", toAtomId: "cl1", order: "single" },
        { id: "bpdcl2", fromAtomId: "pd", toAtomId: "cl2", order: "single" },
        { id: "bnpd", fromAtomId: "n", toAtomId: "pd", order: "single", display: { bondStyle: "dashed" } },
        { id: "bnh", fromAtomId: "n", toAtomId: "h", order: "single" },
        { id: "bnme", fromAtomId: "n", toAtomId: "me", order: "single" },
        { id: "bnc1", fromAtomId: "n", toAtomId: "c1", order: "single" },
        { id: "bc1c2", fromAtomId: "c1", toAtomId: "c2", order: "single" },
        { id: "bc2p", fromAtomId: "c2", toAtomId: "p", order: "single" },
        { id: "bppd", fromAtomId: "p", toAtomId: "pd", order: "single", display: { bondStyle: "dashed" } },
        { id: "bppa", fromAtomId: "p", toAtomId: "pa", order: "single" },
        { id: "bppb", fromAtomId: "p", toAtomId: "pb", order: "single" }
      ]
    },
    reported: {
      atoms: [
        { index: 0, x: 0.971, y: -0.995, element: "Pd" },
        { index: 1, x: 0.662, y: -1.946, element: "Cl" },
        { index: 2, x: -0.008, y: -1.202, element: "Cl" },
        { index: 3, x: 0.866, y: 0, element: "N" },
        { index: 4, x: 2.758, y: -1.79, element: "C" },
        { index: 5, x: 0, y: 0.5, element: "C" },
        { index: 6, x: 1.78, y: 0.407, element: "C" },
        { index: 7, x: 2.449, y: -0.336, element: "C" },
        { index: 8, x: 1.949, y: -1.202, element: "P" },
        { index: 9, x: 1.844, y: -2.197, element: "C" },
        { index: 10, x: -45, y: -26, element: "H" }
      ],
      bonds: [
        { from: 0, to: 1, order: 1 }, { from: 0, to: 2, order: 1 }, { from: 3, to: 0, order: 1 }, { from: 8, to: 4, order: 1 },
        { from: 3, to: 5, order: 1 }, { from: 3, to: 6, order: 1 }, { from: 6, to: 7, order: 1 }, { from: 7, to: 8, order: 1 },
        { from: 8, to: 0, order: 1 }, { from: 8, to: 9, order: 1 }
      ]
    },
    peaks: [
      { ppm: 30.51, atomIndices: [5] },
      { ppm: 43.2, atomIndices: [6] }
    ]
  },
  twoH: {
    drawing: {
      atoms: [
        { id: "h1", element: "H", x: 0, y: -30, formalCharge: 0 },
        { id: "n", element: "N", x: 0, y: 0, formalCharge: 0 },
        { id: "h2", element: "H", x: -26, y: 15, formalCharge: 0 },
        { id: "c1", element: "C", x: 26, y: 15, formalCharge: 0 },
        { id: "c2", element: "C", x: 52, y: 0, formalCharge: 0 },
        { id: "o", element: "O", x: 78, y: 15, formalCharge: 0 }
      ],
      bonds: [
        { id: "bh1n", fromAtomId: "h1", toAtomId: "n", order: "single" },
        { id: "bnh2", fromAtomId: "n", toAtomId: "h2", order: "single" },
        { id: "bnc1", fromAtomId: "n", toAtomId: "c1", order: "single" },
        { id: "bc1c2", fromAtomId: "c1", toAtomId: "c2", order: "single" },
        { id: "bc2o", fromAtomId: "c2", toAtomId: "o", order: "single" }
      ]
    },
    reported: {
      atoms: [
        { index: 0, x: 2.598, y: 0, element: "O" },
        { index: 1, x: 0, y: 0.5, element: "N" },
        { index: 2, x: 1.732, y: 0.5, element: "C" },
        { index: 3, x: 0.866, y: 0, element: "C" },
        { index: 4, x: -26, y: 15, element: "H" },
        { index: 5, x: 0, y: -30, element: "H" }
      ],
      bonds: [
        { from: 2, to: 0, order: 1 }, { from: 3, to: 2, order: 1 }, { from: 1, to: 3, order: 1 }
      ]
    },
    peaks: [
      { ppm: 61.16, atomIndices: [2] },
      { ppm: 41.52, atomIndices: [3] }
    ]
  },
  symmetric: {
    drawing: {
      atoms: [
        { id: "c1", element: "C", x: -52, y: 0, formalCharge: 0 },
        { id: "c2", element: "C", x: -26, y: -15, formalCharge: 0 },
        { id: "h", element: "H", x: 0, y: 30, formalCharge: 0 },
        { id: "n", element: "N", x: 0, y: 0, formalCharge: 0 },
        { id: "c3", element: "C", x: 26, y: -15, formalCharge: 0 },
        { id: "c4", element: "C", x: 52, y: 0, formalCharge: 0 }
      ],
      bonds: [
        { id: "bc1c2", fromAtomId: "c1", toAtomId: "c2", order: "single" },
        { id: "bc2n", fromAtomId: "c2", toAtomId: "n", order: "single" },
        { id: "bnh", fromAtomId: "n", toAtomId: "h", order: "single" },
        { id: "bnc3", fromAtomId: "n", toAtomId: "c3", order: "single" },
        { id: "bc3c4", fromAtomId: "c3", toAtomId: "c4", order: "single" }
      ]
    },
    reported: {
      atoms: [
        { index: 0, x: 3.464, y: 0.5, element: "C" },
        { index: 1, x: 2.598, y: 0, element: "C" },
        { index: 2, x: 0, y: 0.5, element: "C" },
        { index: 3, x: 1.732, y: 0.5, element: "N" },
        { index: 4, x: 0.866, y: 0, element: "C" },
        { index: 5, x: 0, y: 30, element: "H" }
      ],
      bonds: [
        { from: 0, to: 1, order: 1 }, { from: 1, to: 3, order: 1 }, { from: 4, to: 2, order: 1 }, { from: 3, to: 4, order: 1 }
      ]
    },
    peaks: [
      { ppm: 15.3, atomIndices: [0, 2] },
      { ppm: 44.16, atomIndices: [1, 4] }
    ]
  },
  hydride: {
    drawing: {
      atoms: [
        { id: "h", element: "H", x: 0, y: -30, formalCharge: 0 },
        { id: "rh", element: "Rh", x: 0, y: 0, formalCharge: 0 },
        { id: "cl", element: "Cl", x: 30, y: 0, formalCharge: 0 },
        { id: "n", element: "N", x: -30, y: 0, formalCharge: 0 },
        { id: "hn", element: "H", x: -45, y: -26, formalCharge: 0 },
        { id: "c1", element: "C", x: -56, y: 15, formalCharge: 0 },
        { id: "c2", element: "C", x: -30, y: 30, formalCharge: 0 },
        { id: "p", element: "P", x: 0, y: 30, formalCharge: 0 },
        { id: "c3", element: "C", x: 26, y: 45, formalCharge: 0 },
        { id: "c4", element: "C", x: 0, y: 60, formalCharge: 0 },
        { id: "c5", element: "C", x: -26, y: 45, formalCharge: 0 }
      ],
      bonds: [
        { id: "bhrh", fromAtomId: "h", toAtomId: "rh", order: "single" },
        { id: "brhcl", fromAtomId: "rh", toAtomId: "cl", order: "single" },
        { id: "bnrh", fromAtomId: "n", toAtomId: "rh", order: "single", display: { bondStyle: "dashed" } },
        { id: "bnhn", fromAtomId: "n", toAtomId: "hn", order: "single" },
        { id: "bnc1", fromAtomId: "n", toAtomId: "c1", order: "single" },
        { id: "bnc2", fromAtomId: "n", toAtomId: "c2", order: "single" },
        { id: "bprh", fromAtomId: "p", toAtomId: "rh", order: "single", display: { bondStyle: "dashed" } },
        { id: "bpc3", fromAtomId: "p", toAtomId: "c3", order: "single" },
        { id: "bpc4", fromAtomId: "p", toAtomId: "c4", order: "single" },
        { id: "bpc5", fromAtomId: "p", toAtomId: "c5", order: "single" }
      ]
    },
    reported: {
      atoms: [
        { index: 0, x: 1.366, y: -0.866, element: "H" },
        { index: 1, x: 0.866, y: 0, element: "Rh" },
        { index: 2, x: 0.366, y: -0.866, element: "Cl" },
        { index: 3, x: 1.732, y: 0.5, element: "N" },
        { index: 4, x: 0.5, y: 1.366, element: "C" },
        { index: 5, x: 2.598, y: 0, element: "C" },
        { index: 6, x: 1.732, y: 1.5, element: "C" },
        { index: 7, x: 0, y: 0.5, element: "P" },
        { index: 8, x: -0.866, y: 1, element: "C" },
        { index: 9, x: -0.5, y: -0.366, element: "C" },
        { index: 10, x: -45, y: -26, element: "H" }
      ],
      bonds: [
        { from: 0, to: 1, order: 1 }, { from: 1, to: 2, order: 1 }, { from: 3, to: 1, order: 1 }, { from: 7, to: 4, order: 1 },
        { from: 3, to: 5, order: 1 }, { from: 3, to: 6, order: 1 }, { from: 7, to: 1, order: 1 }, { from: 7, to: 8, order: 1 },
        { from: 7, to: 9, order: 1 }
      ]
    },
    peaks: [
      { ppm: 30.51, atomIndices: [5, 6] }
    ]
  },
  marked: {
    drawing: {
      atoms: [
        { id: "c0", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "n", element: "N", x: 26, y: -15, formalCharge: 1 },
        { id: "h", element: "H", x: 26, y: -45, formalCharge: 0 },
        { id: "c1", element: "C", x: 52, y: 0, formalCharge: 0 },
        { id: "c2", element: "C", x: 52, y: 30, formalCharge: 0 },
        { id: "c3", element: "C", x: 78, y: -15, formalCharge: 0, isotope: 13 },
        { id: "cl", element: "Cl", x: 120, y: 0, formalCharge: -1 }
      ],
      bonds: [
        { id: "bc0n", fromAtomId: "c0", toAtomId: "n", order: "single" },
        { id: "bnh", fromAtomId: "n", toAtomId: "h", order: "single" },
        { id: "bnc1", fromAtomId: "n", toAtomId: "c1", order: "single" },
        { id: "bc1c2", fromAtomId: "c1", toAtomId: "c2", order: "single" },
        { id: "bc1c3", fromAtomId: "c1", toAtomId: "c3", order: "single" }
      ]
    },
    reported: {
      atoms: [
        { index: 0, x: 1.732, y: -0.5, element: "C" },
        { index: 1, x: 1.732, y: 0.5, element: "N+" },
        { index: 2, x: 3.132, y: 0.5, element: "Cl\u2212" },
        { index: 3, x: 0.866, y: 1, element: "C" },
        { index: 4, x: 0.866, y: 2, element: "C" },
        { index: 5, x: 0, y: 0.5, element: "13C" },
        { index: 6, x: 26, y: -45, element: "H" }
      ],
      bonds: [
        { from: 0, to: 1, order: 1 }, { from: 3, to: 5, order: 1 }, { from: 1, to: 3, order: 1 }, { from: 3, to: 4, order: 1 }
      ]
    },
    peaks: [
      { ppm: 32.3, atomIndices: [0] },
      { ppm: 19.15, atomIndices: [4] },
      { ppm: 19.15, atomIndices: [5] }
    ]
  },
  noH: {
    drawing: {
      atoms: [
        { id: "c1", element: "C", x: 0, y: 0, formalCharge: 0 },
        { id: "c2", element: "C", x: 26, y: -15, formalCharge: 0 },
        { id: "o", element: "O", x: 52, y: 0, formalCharge: 0 }
      ],
      bonds: [
        { id: "bc1c2", fromAtomId: "c1", toAtomId: "c2", order: "single" },
        { id: "bc2o", fromAtomId: "c2", toAtomId: "o", order: "single" }
      ]
    },
    reported: {
      atoms: [
        { index: 0, x: 1.732, y: 0.5, element: "C" },
        { index: 1, x: 0.866, y: 0, element: "C" },
        { index: 2, x: 0, y: 0.5, element: "O" }
      ],
      bonds: [
        { from: 0, to: 1, order: 1 }, { from: 1, to: 2, order: 1 }
      ]
    },
    peaks: [
      { ppm: 13.93, atomIndices: [0] },
      { ppm: 65, atomIndices: [1] }
    ]
  },
  pph2: {
    drawing: {
      atoms: [
        { id: "pt", element: "Pt", x: 0, y: 0, formalCharge: 0 },
        { id: "p1", element: "PPh2", x: -17, y: -12, formalCharge: 0 },
        { id: "p2", element: "PPh2", x: 17, y: -12, formalCharge: 0 },
        { id: "c1", element: "C", x: -10, y: -30, formalCharge: 0 },
        { id: "c2", element: "C", x: 10, y: -30, formalCharge: 0 },
        { id: "cl", element: "Cl", x: -14, y: 14, formalCharge: 0 },
        { id: "n", element: "N", x: 14, y: 14, formalCharge: 0 },
        { id: "h", element: "H", x: 28, y: 8, formalCharge: 0 },
        { id: "m1", element: "C", x: 14, y: 31, formalCharge: 0 },
        { id: "m2", element: "C", x: 30, y: 24, formalCharge: 0 }
      ],
      bonds: [
        { id: "bp1pt", fromAtomId: "p1", toAtomId: "pt", order: "single", display: { bondStyle: "dashed" } },
        { id: "bp2pt", fromAtomId: "p2", toAtomId: "pt", order: "single", display: { bondStyle: "dashed" } },
        { id: "bp1c1", fromAtomId: "p1", toAtomId: "c1", order: "single" },
        { id: "bc1c2", fromAtomId: "c1", toAtomId: "c2", order: "single" },
        { id: "bc2p2", fromAtomId: "c2", toAtomId: "p2", order: "single" },
        { id: "bptcl", fromAtomId: "pt", toAtomId: "cl", order: "single" },
        { id: "bnpt", fromAtomId: "n", toAtomId: "pt", order: "single", display: { bondStyle: "dashed" } },
        { id: "bnh", fromAtomId: "n", toAtomId: "h", order: "single" },
        { id: "bnm1", fromAtomId: "n", toAtomId: "m1", order: "single" },
        { id: "bnm2", fromAtomId: "n", toAtomId: "m2", order: "single" }
      ]
    },
    reported: {
      atoms: [
        { index: 0, x: 0.866, y: -1, element: "Pt" },
        { index: 1, x: 1.675, y: -1.588, element: "P" },
        { index: 2, x: 0.057, y: -1.588, element: "P" },
        { index: 3, x: 1.366, y: -2.539, element: "C" },
        { index: 4, x: 0.366, y: -2.539, element: "C" },
        { index: 5, x: 0.137, y: -0.53, element: "Cl" },
        { index: 6, x: 0.87, y: 0.002, element: "N" },
        { index: 7, x: 0.574, y: -0.006, element: "C" },
        { index: 8, x: 1.732, y: 0.5, element: "C" },
        { index: 9, x: 0, y: 0.5, element: "C" },
        { index: 10, x: 2.626, y: -1.279, element: "C" },
        { index: 11, x: 2.99, y: -0.434, element: "C" },
        { index: 12, x: 3.785, y: 0.008, element: "C" },
        { index: 13, x: 4.528, y: -0.661, element: "C" },
        { index: 14, x: 4.32, y: -1.639, element: "C" },
        { index: 15, x: 3.369, y: -1.948, element: "C" },
        { index: 16, x: 1.831, y: -0.6, element: "C" },
        { index: 17, x: 1.173, y: -0.006, element: "C" },
        { index: 18, x: 1.211, y: 1.017, element: "C" },
        { index: 19, x: 2.144, y: 1.375, element: "C" },
        { index: 20, x: 2.921, y: 0.746, element: "C" },
        { index: 21, x: 2.687, y: -0.175, element: "C" },
        { index: 22, x: -0.894, y: -1.279, element: "C" },
        { index: 23, x: -1.637, y: -1.948, element: "C" },
        { index: 24, x: -2.588, y: -1.639, element: "C" },
        { index: 25, x: -2.796, y: -0.661, element: "C" },
        { index: 26, x: -2.053, y: 0.008, element: "C" },
        { index: 27, x: -1.258, y: -0.434, element: "C" },
        { index: 28, x: -0.221, y: -0.636, element: "C" },
        { index: 29, x: -0.955, y: -0.175, element: "C" },
        { index: 30, x: -1.189, y: 0.746, element: "C" },
        { index: 31, x: -0.412, y: 1.375, element: "C" },
        { index: 32, x: 0.521, y: 1.017, element: "C" },
        { index: 33, x: 28, y: 8, element: "H" }
      ],
      bonds: [
        { from: 1, to: 0, order: 1 }, { from: 2, to: 0, order: 1 }, { from: 1, to: 3, order: 1 }, { from: 3, to: 4, order: 1 },
        { from: 4, to: 2, order: 1 }, { from: 0, to: 5, order: 1 }, { from: 6, to: 0, order: 1 }, { from: 7, to: 28, order: 1 },
        { from: 6, to: 8, order: 1 }, { from: 6, to: 9, order: 1 }, { from: 1, to: 10, order: 1 }, { from: 10, to: 11, order: 2 },
        { from: 11, to: 12, order: 1 }, { from: 12, to: 13, order: 2 }, { from: 13, to: 14, order: 1 }, { from: 14, to: 15, order: 2 },
        { from: 15, to: 10, order: 1 }, { from: 1, to: 16, order: 1 }, { from: 16, to: 17, order: 2 }, { from: 17, to: 18, order: 1 },
        { from: 18, to: 19, order: 2 }, { from: 19, to: 20, order: 1 }, { from: 20, to: 21, order: 2 }, { from: 21, to: 16, order: 1 },
        { from: 2, to: 22, order: 1 }, { from: 22, to: 23, order: 2 }, { from: 23, to: 24, order: 1 }, { from: 24, to: 25, order: 2 },
        { from: 25, to: 26, order: 1 }, { from: 26, to: 27, order: 2 }, { from: 27, to: 22, order: 1 }, { from: 2, to: 28, order: 1 },
        { from: 28, to: 29, order: 2 }, { from: 29, to: 30, order: 1 }, { from: 30, to: 31, order: 2 }, { from: 31, to: 32, order: 1 },
        { from: 32, to: 7, order: 2 }
      ]
    },
    peaks: [
      { ppm: 125, atomIndices: [7, 11, 15, 17, 21, 23, 27, 29] },
      { ppm: 30.51, atomIndices: [8, 9] },
      { ppm: 128.3, atomIndices: [12, 14, 18, 20, 24, 26, 30, 32] },
      { ppm: 128.15, atomIndices: [13, 19, 25, 31] }
    ]
  }
} satisfies Record<string, DepictionFixture>;
