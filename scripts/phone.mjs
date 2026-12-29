// Serves the app to phones on the same Wi-Fi and prints a QR code to scan. Usage: npm run phone
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import qr from "qrcode-terminal";
const next = "node_modules/next/dist/bin/next", port = process.env.PORT ?? "3000";
if (!existsSync(".next/BUILD_ID") || process.argv.includes("--build")) { console.log("Building the app first. This takes a minute."); if (spawnSync(process.execPath, [next, "build"], { stdio: "inherit" }).status) process.exit(1); }
const ips = Object.entries(networkInterfaces()).flatMap(([name, l]) => l.filter((x) => x.family === "IPv4" && !x.internal).map((x) => ({ name, ip: x.address })));
const score = ({ name, ip }) => (/vEthernet|virtual|vmware|docker|wsl|tailscale|zerotier|hamachi/i.test(name) ? -5 : 0) + (/wi-?fi|wlan|^en0/i.test(name) ? 3 : 0) + (ip.startsWith("192.168.") ? 2 : ip.startsWith("10.") ? 1 : 0);
ips.sort((a, b) => score(b) - score(a));
const server = spawn(process.execPath, [next, "start", "-H", "0.0.0.0", "-p", port], { stdio: ["ignore", "ignore", "inherit"] });
server.on("exit", (c) => process.exit(c ?? 1)); process.on("SIGINT", () => server.kill());
if (!ips.length) console.log("No network was found. Connect this computer to Wi-Fi and try again.");
else {
  const url = `http://${ips[0].ip}:${port}`; qr.generate(url, { small: true });
  console.log(`Scan the code with your iPhone camera, or open ${url} in Safari.\nThe phone must be on the same Wi-Fi. If Windows asks, allow Node.js on private networks.`);
  if (ips.length > 1) console.log("If that doesn't open, try: " + ips.slice(1).map((x) => `http://${x.ip}:${port}`).join("  "));
  console.log("Press Ctrl+C to stop.");
}
