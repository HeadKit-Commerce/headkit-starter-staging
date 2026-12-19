import { createStoreIconRoute } from "@/lib/store-icon-route";

/**
 * Historical HeadKit fallback path. Serves the store icon when one is
 * configured, and the HeadKit SVG only when the store has none.
 */
export const { GET, HEAD } = createStoreIconRoute("svg");
