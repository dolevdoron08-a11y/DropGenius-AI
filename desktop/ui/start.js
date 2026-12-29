// The free server sleeps when nobody uses it, so this waits for it instead of showing an empty window.
const HOME = "https://your-app.example.com", $ = (id) => document.getElementById(id), wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function start() {
  $("b").hidden = true; $("t").textContent = "Opening DropGenius"; $("p").textContent = "";
  const slow = setTimeout(() => ($("p").textContent = "The server was asleep. Waking it up can take a minute."), 3000);
  for (let n = 0; n < 24; n++) {
    try { await fetch(`${HOME}/api/health`, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(90000) }); clearTimeout(slow); location.replace(`${HOME}/desktop`); return; }
    catch { if (!navigator.onLine) break; await wait(4000); }
  }
  clearTimeout(slow); $("t").textContent = "I can't reach DropGenius"; $("p").textContent = "Check your internet, then try again."; $("b").hidden = false;
}
$("b").addEventListener("click", start); start();
