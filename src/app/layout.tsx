import type { Metadata, Viewport } from "next";
import "./globals.css";
export const metadata: Metadata = { title: { default: "DropGenius AI", template: "%s | DropGenius AI" }, description: "A friendly helper that builds and runs your online store with you.", applicationName: "DropGenius AI", appleWebApp: { capable: true, title: "DropGenius", statusBarStyle: "black-translucent" }, formatDetection: { telephone: false, email: false, address: false } };
export const viewport: Viewport = { themeColor: "#070b1d", width: "device-width", initialScale: 1, viewportFit: "cover" };
export default function Root({ children }: { children: React.ReactNode }) { return <html lang="en"><body>{children}</body></html>; }
