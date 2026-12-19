import { createStoreIconRoute } from "@/lib/store-icon-route";

/** Next.js file-convention Apple touch icon, served as a per-store PNG. */
export const { GET, HEAD } = createStoreIconRoute("apple");
