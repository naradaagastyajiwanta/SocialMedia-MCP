const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);

export interface UploadPageInfo {
  appName: string;
  ext: string;
  contentType: string;
  maxMegabytes: number;
}

/** Minimal self-contained browser upload page with drag-and-drop and live XHR progress. */
export function uploadPage(info: UploadPageInfo): string {
  const title = escapeHtml(`Upload .${info.ext} — ${info.appName}`);
  const app = escapeHtml(info.appName);
  const ext = escapeHtml(info.ext);
  const accept = escapeHtml(info.ext === "jpg" ? ".jpg,.jpeg,image/jpeg" : `.${info.ext},${info.contentType}`);
  const contentTypeJson = JSON.stringify(info.contentType);
  const maxBytes = info.maxMegabytes * 1024 * 1024;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  body { font: 16px/1.5 system-ui, -apple-system, sans-serif; max-width: 34rem; margin: 10vh auto; padding: 0 1.25rem; color: #1f2937; }
  h1 { font-size: 1.5rem; margin-bottom: .25rem; }
  .meta { color: #6b7280; font-size: .9rem; margin-bottom: 1.5rem; }
  .drop { border: 2px dashed #cbd5e1; border-radius: .75rem; padding: 2.25rem 1.25rem; text-align: center; cursor: pointer; background: #f8fafc; }
  .drop.active { border-color: #2563eb; background: #eff6ff; }
  button { margin-top: 1rem; padding: .6rem 1.2rem; border: 0; border-radius: .5rem; background: #111827; color: #fff; font: inherit; cursor: pointer; }
  button:disabled { opacity: .5; cursor: not-allowed; }
  progress { width: 100%; height: .85rem; margin-top: 1rem; display: none; }
  #status { margin-top: 1rem; font-size: .95rem; }
  .ok { color: #15803d; }
  .err { color: #b91c1c; }
</style>
</head>
<body>
<h1>Upload .${ext}</h1>
<p class="meta">${app} · One-time upload link · Max ${info.maxMegabytes} MB</p>
<div id="drop" class="drop">
  <p id="label">Drop your .${ext} file here, or click to select</p>
  <input id="file" type="file" accept="${accept}" hidden>
</div>
<button id="send" disabled>Upload file</button>
<progress id="bar" max="100" value="0"></progress>
<p id="status" role="status"></p>
<script>
(() => {
  const drop = document.getElementById("drop");
  const input = document.getElementById("file");
  const label = document.getElementById("label");
  const btn = document.getElementById("send");
  const bar = document.getElementById("bar");
  const status = document.getElementById("status");
  let chosen = null;

  const setFile = (f) => {
    status.className = "";
    status.textContent = "";
    if (!f) return;
    if (f.size > ${maxBytes}) {
      status.className = "err";
      status.textContent = "File exceeds the ${info.maxMegabytes} MB limit.";
      chosen = null;
      btn.disabled = true;
      return;
    }
    chosen = f;
    label.textContent = f.name + " (" + (f.size / 1048576).toFixed(2) + " MB)";
    btn.disabled = false;
  };

  drop.addEventListener("click", () => input.click());
  input.addEventListener("change", () => setFile(input.files[0]));
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("active"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("active"); }));
  drop.addEventListener("drop", (e) => setFile(e.dataTransfer && e.dataTransfer.files[0]));

  btn.addEventListener("click", () => {
    if (!chosen) return;
    btn.disabled = true;
    bar.style.display = "block";
    bar.value = 0;
    status.className = "";
    status.textContent = "Uploading…";

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", window.location.pathname);
    xhr.setRequestHeader("Content-Type", ${contentTypeJson});
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) bar.value = Math.round((e.loaded / e.total) * 100); };
    xhr.onload = () => {
      if (xhr.status === 201) {
        bar.value = 100;
        status.className = "ok";
        status.textContent = "Upload complete! You can close this tab and continue in your AI client.";
      } else {
        let msg = "Upload failed (HTTP " + xhr.status + ").";
        try { const j = JSON.parse(xhr.responseText); if (j && j.error) msg = j.error; } catch {}
        status.className = "err";
        status.textContent = msg;
      }
    };
    xhr.onerror = () => {
      status.className = "err";
      status.textContent = "Network error while uploading.";
    };
    xhr.send(chosen);
  });
})();
</script>
</body>
</html>`;
}
