import type { SVGProps } from "react";
import { roundBracketIconPath } from "../../../packages/ui-kit/src";
import type { ToolbarAssetName } from "./toolbarAssets";

export type IconName =
  | "templates"
  | "arrange"
  | "arrangeOval"
  | "arrangeGridLeft"
  | "arrangeGridCenter"
  | "arrangeGridRight"
  | "arrangeRow"
  | "arrangeColumn"

  | "close"
  | "nextTab"
  | "previousTab"
  | "align"
  | "atom"
  | "bond"
  | "doubleBond"
  | "eitherDoubleBond"
  | "dashedDoubleBond"
  | "tripleBond"
  | "wavyBond"
  | "bracket"
  | "roundBracket"
  | "charge"
  | "chain"
  | "chainFlexible"
  | "copy"
  | "export"
  | "grid"
  | "group"
  | "inspector"
  | "lasso"
  | "mechanism"
  | "new"
  | "open"
  | "palette"
  | "paste"
  | "plugin"
  | "redo"
  | "ring"
  | "ring3"
  | "ring4"
  | "ring7"
  | "ring8"
  | "save"
  | "select"
  | "style"
  | "sponge3d"
  | "text"
  | "undo"
  | "zoomIn"
  | "zoomOut";

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName;
}

/** Keep legacy asset keys working across toolbar, gallery and native flyout snapshots. */
export function ToolbarAssetIcon({ assetName, src }: { assetName?: ToolbarAssetName; src: string }) {
  if (assetName === "Custom_Structure_Cleanup_3D") {
    return <Icon name="sponge3d" />;
  }
  return <img className="tool-icon-image" src={src} alt="" aria-hidden="true" />;
}

export function Icon({ name, ...props }: IconProps) {
  const common = {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    ...props
  };

  switch (name) {
    case "sponge3d":
      return (
        <svg {...common}>
          {/* Original rectangular sponge: top, front and right faces with three simple pores. */}
          <path d="m2 8 4-4 16 3v7l-4 4-16-3Zm0 0 16 3 4-4M18 11v7" />
          <ellipse cx="11.5" cy="7.5" rx="1.8" ry="0.8" transform="rotate(10 11.5 7.5)" />
          <circle cx="7" cy="11.8" r="1.3" />
          <ellipse cx="13" cy="14" rx="1.5" ry="1.1" transform="rotate(15 13 14)" />
        </svg>
      );
    case "wavyBond":
      return <svg {...common}><path d="M3 12C4 9 5 9 6 12S8 15 9 12S11 9 12 12S14 15 15 12S17 9 18 12S20 15 21 12" /></svg>;
    case "templates":
      return <svg {...common}><path d="m8 3 5 3v6l-5 3-5-3V6z" /><rect x="14" y="13" width="7" height="8" rx="1" /><path d="M14 17h7M17.5 13v8" /></svg>;
    case "close":
      return <svg {...common}><path d="m6 6 12 12M18 6 6 18" /></svg>;
    case "nextTab":
      return <svg {...common}><path d="M4 5h16v14H4zM10 8l4 4-4 4" /></svg>;
    case "previousTab":
      return <svg {...common}><path d="M4 5h16v14H4zM14 8l-4 4 4 4" /></svg>;
    case "arrange":
      return (
        <svg {...common}>
          <circle cx="12" cy="4" r="2" />
          <circle cx="20" cy="12" r="2" />
          <circle cx="12" cy="20" r="2" />
          <circle cx="4" cy="12" r="2" />
          <path d="M7 5.8 5.8 7M17 5.8 18.2 7M18.2 17 17 18.2M7 18.2 5.8 17" />
        </svg>
      );
    case "arrangeOval":
      return (
        <svg {...common}>
          <circle cx="12" cy="6" r="1.8" />
          <circle cx="21" cy="12" r="1.8" />
          <circle cx="12" cy="18" r="1.8" />
          <circle cx="3" cy="12" r="1.8" />
          <path d="M6 7.5 8 6.5M16 6.5 18 7.5M18 16.5 16 17.5M8 17.5 6 16.5" />
        </svg>
      );
    case "arrangeGridLeft":
    case "arrangeGridCenter":
    case "arrangeGridRight": {
      const start = name === "arrangeGridLeft" ? 3 : name === "arrangeGridRight" ? 10 : 6.5;
      return (
        <svg {...common}>
          {[3, 10, 17].map((x) => <rect key={x} x={x} y="5" width="4" height="4" rx="0.5" />)}
          {[start, start + 7].map((x) => <rect key={x} x={x} y="15" width="4" height="4" rx="0.5" />)}
        </svg>
      );
    }
    case "arrangeRow":
      return <svg {...common}>{[4, 9.333, 14.667, 20].map((x) => <circle key={x} cx={x} cy="12" r="1.8" />)}</svg>;
    case "arrangeColumn":
      return <svg {...common}>{[4, 9.333, 14.667, 20].map((y) => <circle key={y} cx="12" cy={y} r="1.8" />)}</svg>;
    case "align":
      return (
        <svg {...common}>
          <path d="M6 5v14" />
          <path d="M10 7h8" />
          <path d="M10 12h5" />
          <path d="M10 17h9" />
        </svg>
      );
    case "atom":
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="2.2" />
          <path d="M4 12c2.4-4 13.6-4 16 0" />
          <path d="M4 12c2.4 4 13.6 4 16 0" />
          <path d="M12 4c4 2.4 4 13.6 0 16" />
          <path d="M12 4c-4 2.4-4 13.6 0 16" />
        </svg>
      );
    case "doubleBond":
      return <svg {...common}><path d="M4 15 18 5M6 19 20 9" /></svg>;
    case "eitherDoubleBond":
      return <svg {...common}><path d="M4 15 20 9M6 19 18 5" /></svg>;
    case "dashedDoubleBond":
      // The double bond's two lines, the second one dashed (butt caps keep the gaps open).
      return <svg {...common}><path d="M4 15 18 5" /><path d="M6 19 20 9" strokeDasharray="3.4 2.6" strokeLinecap="butt" /></svg>;
    case "tripleBond":
      return <svg {...common}><path d="M3 14 17 4M5 17 19 7M7 20 21 10" /></svg>;
    case "bond":
      return (
        <svg {...common}>
          <path d="M5 17 19 7" />
          <circle cx="5" cy="17" r="1.4" fill="currentColor" stroke="none" />
          <circle cx="19" cy="7" r="1.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case "roundBracket":
      return <svg {...common}><path d={roundBracketIconPath} /></svg>;
    case "bracket":
      return (
        <svg {...common}>
          <path d="M9 5H6v14h3" />
          <path d="M15 5h3v14h-3" />
        </svg>
      );
    case "charge":
      return (
        <svg {...common}>
          <path d="M12 5v8" />
          <path d="M8 9h8" />
          <path d="M7 18h10" />
        </svg>
      );
    case "chain":
      return (
        <svg {...common}>
          <path d="m4 14 4-4 4 4 4-4 4 4" />
          <circle cx="4" cy="14" r="1" fill="currentColor" stroke="none" />
          <circle cx="20" cy="14" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "chainFlexible":
      return (
        <svg {...common}>
          {/* A zig-zag whose axis bends: the chain-tool glyph curving up and to the right. */}
          <path d="m4 18 4-3 4 2 3-3-1-4 3-3" />
          <circle cx="4" cy="18" r="1" fill="currentColor" stroke="none" />
          <circle cx="17" cy="7" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "copy":
      return (
        <svg {...common}>
          <rect x="8" y="8" width="10" height="10" rx="1" />
          <path d="M6 15H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v1" />
        </svg>
      );
    case "export":
      return (
        <svg {...common}>
          <path d="M12 4v10" />
          <path d="m8 8 4-4 4 4" />
          <path d="M5 14v5h14v-5" />
        </svg>
      );
    case "grid":
      return (
        <svg {...common}>
          <path d="M5 5h14v14H5z" />
          <path d="M5 10h14" />
          <path d="M5 15h14" />
          <path d="M10 5v14" />
          <path d="M15 5v14" />
        </svg>
      );
    case "group":
      return (
        <svg {...common}>
          <rect x="5" y="5" width="7" height="7" rx="1" />
          <rect x="12" y="12" width="7" height="7" rx="1" />
          <path d="M12 8h4v4" />
        </svg>
      );
    case "inspector":
      return (
        <svg {...common}>
          <path d="M6 5h12" />
          <path d="M6 12h12" />
          <path d="M6 19h12" />
          <circle cx="9" cy="5" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="15" cy="12" r="1.6" fill="currentColor" stroke="none" />
          <circle cx="11" cy="19" r="1.6" fill="currentColor" stroke="none" />
        </svg>
      );
    case "lasso":
      return (
        <svg {...common}>
          <path d="M7 7c3-3 10-2 11 2 1.2 4.9-7.5 6.5-11.2 3.3C3.7 9.6 4.7 8.2 7 7Z" />
          <path d="M12 14c.6 3-1.4 5-4.8 5" />
        </svg>
      );
    case "mechanism":
      return (
        <svg {...common}>
          <path d="M5 15c5-9 11-9 14-3" />
          <path d="m16 10 3 2-3 2" />
          <circle cx="6" cy="16" r="1.2" fill="currentColor" stroke="none" />
        </svg>
      );
    case "new":
      return (
        <svg {...common}>
          <path d="M7 4h7l4 4v12H7z" />
          <path d="M14 4v5h4" />
          <path d="M9.5 14H15" />
          <path d="M12.25 11.25v5.5" />
        </svg>
      );
    case "open":
      return (
        <svg {...common}>
          <path d="M4 8h6l2 2h8v9H4z" />
          <path d="M4 8v-2h7l2 2" />
        </svg>
      );
    case "palette":
      return (
        <svg {...common}>
          <path d="M6 5h12v14H6z" />
          <path d="M9 8h6" />
          <path d="M9 12h6" />
          <path d="M9 16h4" />
        </svg>
      );
    case "paste":
      return (
        <svg {...common}>
          <path d="M9 5h6l1 2h3v13H5V7h3z" />
          <path d="M9 5v3h6V5" />
        </svg>
      );
    case "plugin":
      return (
        <svg {...common}>
          <path d="M9 4v5" />
          <path d="M15 4v5" />
          <path d="M7 9h10v4a5 5 0 0 1-10 0z" />
          <path d="M12 18v2" />
        </svg>
      );
    case "redo":
      return (
        <svg {...common}>
          <path d="M19 8v5h-5" />
          <path d="M19 13c-2.2-4.4-9.5-5.4-13-1.4" />
        </svg>
      );
    case "ring3":
    case "ring4":
    case "ring7":
    case "ring8": {
      const size = Number(name.slice(4));
      const points = Array.from({ length: size }, (_, index) => {
        const angle = -Math.PI / 2 + index * Math.PI * 2 / size;
        return `${12 + 9 * Math.cos(angle)},${12 + 9 * Math.sin(angle)}`;
      }).join(" ");
      return <svg {...common}><polygon points={points} /></svg>;
    }
    case "ring":
      return (
        <svg {...common}>
          <path d="m12 4 7 4v8l-7 4-7-4V8z" />
          <path d="m8 10 4-2 4 2v4l-4 2-4-2z" />
        </svg>
      );
    case "save":
      return (
        <svg {...common}>
          <path d="M5 5h12l2 2v12H5z" />
          <path d="M8 5v5h7V5" />
          <path d="M8 19v-5h8v5" />
        </svg>
      );
    case "select":
      return (
        <svg {...common}>
          <path d="M6 4v15l4-3 2.4 4.2 2.6-1.5-2.4-4.1H17z" />
        </svg>
      );
    case "style":
      return (
        <svg {...common}>
          <path d="M6 17h12" />
          <path d="M8 14 13 4l5 10" />
          <path d="M10 10h6" />
        </svg>
      );
    case "text":
      return (
        <svg {...common}>
          <path d="M6 6h12" />
          <path d="M12 6v12" />
          <path d="M9 18h6" />
        </svg>
      );
    case "undo":
      return (
        <svg {...common}>
          <path d="M5 8v5h5" />
          <path d="M5 13c2.2-4.4 9.5-5.4 13-1.4" />
        </svg>
      );
    case "zoomIn":
      return (
        <svg {...common}>
          <circle cx="10" cy="10" r="5" />
          <path d="M14 14 20 20" />
          <path d="M10 7v6" />
          <path d="M7 10h6" />
        </svg>
      );
    case "zoomOut":
      return (
        <svg {...common}>
          <circle cx="10" cy="10" r="5" />
          <path d="M14 14 20 20" />
          <path d="M7 10h6" />
        </svg>
      );
  }
}
