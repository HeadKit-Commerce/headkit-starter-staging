import { createStoreIconRoute } from "@/lib/store-icon-route";

/** Safari and most browsers request `/favicon.ico` even when HTML names another icon. */
export const { GET, HEAD } = createStoreIconRoute("favicon");
