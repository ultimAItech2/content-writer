import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Content Hub",
    short_name: "Content Hub",
    description: "Review, edit and approve articles for all sites.",
    start_url: "/review",
    scope: "/",
    display: "standalone",
    background_color: "#f6f7f9",
    theme_color: "#1c2230",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
