import { createStoreIconRoute } from "@/lib/store-icon-route";

/** iOS home-screen icon. Safari requests this path directly. */
export const { GET, HEAD } = createStoreIconRoute("apple");
