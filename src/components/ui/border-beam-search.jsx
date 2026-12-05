// Animated border-beam effect for the search bar (UI only — no behavior change).
//
// This follows the shadcn-style convention of keeping reusable primitives in
// `src/components/ui/` so feature components never import third-party packages
// directly. The package ships its own TypeScript types; this project is plain
// JavaScript, so the .tsx type re-exports from the original snippet are omitted.
import { BorderBeam } from "border-beam";

export { BorderBeam };
export default BorderBeam;
