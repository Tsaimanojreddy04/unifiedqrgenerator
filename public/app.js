const app = document.querySelector("#app");
const nav = document.querySelector("#nav");
const toast = document.querySelector("#toast");
let authMode = "login";
let cameraStream;
let scanLoop;
let scannerBusy = false;
let apiBase = null;
let apiBasePromise;

function getToken() {
  return localStorage.getItem("qr_token");
}

function getUser() {
  try { return JSON.parse(localStorage.getItem("qr_user")); }
  catch { return null; }
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  setTimeout(() => toast.classList.remove("show"), 2800);
}

function stopCamera() {
  if (scanLoop) clearInterval(scanLoop);
  if (cameraStream) cameraStream.getTracks().forEach((track) => track.stop());
  scanLoop = undefined;
  cameraStream = undefined;
}

async function api(path, options = {}) {
  if (apiBase === null) {
    if (!apiBasePromise) {
      apiBasePromise = fetch("/api/config")
        .then(async (response) => {
          if (!response.ok) throw new Error("Could not load API configuration");
          const config = await response.json();
          apiBase = String(config.apiBase || "").replace(/\/+$/, "");
          return apiBase;
        });
    }
    await apiBasePromise;
  }
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData)) headers["Content-Type"] = "application/json";
  if (getToken()) headers.Authorization = `Bearer ${getToken()}`;
  const response = await fetch(`${apiBase}${path}`, { ...options, headers });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || "Request failed");
  return data;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function renderNav() {
  const user = getUser();
  nav.innerHTML = `${user ? `<a class="nav-link" href="/">Studio</a>` : ""}
    <a class="nav-link" href="/reader">QR Reader</a>
    ${user ? `<span class="nav-user">${escapeHtml(user.name)}</span><button id="logout" class="button button-small">Logout</button>` : ""}`;
  document.querySelector("#logout")?.addEventListener("click", () => {
    localStorage.removeItem("qr_token");
    localStorage.removeItem("qr_user");
    location.href = "/";
  });
}

function renderAuth() {
  stopCamera();
  const template = document.querySelector("#auth-template");
  app.replaceChildren(template.content.cloneNode(true));
  authMode = "login";
  const form = document.querySelector("#auth-form");
  const nameField = document.querySelector("#name-field");
  const submit = form.querySelector("button[type='submit']");

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      authMode = tab.dataset.mode;
      document.querySelectorAll(".tab").forEach((item) => item.classList.toggle("active", item === tab));
      nameField.classList.toggle("hidden", authMode !== "register");
      document.querySelector("#name").required = authMode === "register";
      submit.textContent = authMode === "register" ? "Create account" : "Login";
    });
  });

  form.onsubmit = async (event) => {
    event.preventDefault();
    const formData = new FormData(form);
    submit.disabled = true;
    try {
      const data = await api(`/api/auth/${authMode}`, {
        method: "POST",
        body: JSON.stringify({
          name: formData.get("name"),
          email: formData.get("email"),
          password: formData.get("password")
        })
      });
      localStorage.setItem("qr_token", data.token);
      localStorage.setItem("qr_user", JSON.stringify(data.user));
      location.href = "/";
    } catch (error) {
      showToast(error.message);
    } finally {
      submit.disabled = false;
    }
  };
}

const typeDetails = {
  text: { label: "Text", icon: "✦", helper: "Share a note, message, or Wi-Fi details." },
  link: { label: "Link", icon: "↗", helper: "Send people to any website." },
  image: { label: "Image", icon: "▧", helper: "Upload an image and share its QR link." },
  video: { label: "Video", icon: "▶", helper: "Upload a video and share it with a scan." }
};

async function renderDashboard() {
  stopCamera();
  app.innerHTML = `
    <section class="hero-banner">
      <div class="hero-copy">
        <span class="eyebrow"><span class="spark">✦</span> YOUR CREATIVE QR STUDIO</span>
        <h1>Make it scan.<br><span class="gradient-text">Make it shine.</span></h1>
        <p>Turn words, links, images and videos into one little square with a lot of personality.</p>
        <a class="hero-cta" href="#creator">Create something <span>↓</span></a>
      </div>
      <div class="hero-art" aria-hidden="true">
        <div class="orbit orbit-one"></div><div class="orbit orbit-two"></div>
        <div class="orbit-dot dot-one"></div><div class="orbit-dot dot-two"></div>
        <div class="hero-qr"><div class="qr-mini"><i></i><i></i><i></i><b>✦</b></div></div>
        <span class="float-tag tag-text">Aa&nbsp; Text</span>
        <span class="float-tag tag-photo">▧&nbsp; Image</span>
        <span class="float-tag tag-video">▶&nbsp; Video</span>
        <span class="float-tag tag-link">↗&nbsp; Link</span>
      </div>
      <div class="hero-bottom"><span>✦ Made for sharing</span><span>◉ Works on every phone</span><span>↗ Scan. Smile. Go.</span></div>
    </section>

    <section class="creator-section" id="creator">
      <div class="section-heading">
        <div><span class="eyebrow">THE FUN PART</span><h2>What are we making?</h2></div>
        <span class="section-note">Pick a format. Make it yours.</span>
      </div>
      <div class="creator-layout">
        <form id="qr-form" class="card creator-card">
          <div class="type-picker" role="tablist" aria-label="QR content type">
            ${Object.entries(typeDetails).map(([key, item]) => `
              <button type="button" class="type-option ${key === "text" ? "selected" : ""}" data-content-type="${key}">
                <span class="type-icon">${item.icon}</span><span>${item.label}</span>
              </button>
            `).join("")}
          </div>
          <p id="type-helper" class="helper-text">${typeDetails.text.helper}</p>
          <div class="field">
            <label for="qr-name">Give it a name</label>
            <input id="qr-name" name="name" placeholder="e.g. Summer launch" maxlength="80" required>
          </div>
          <div id="text-field" class="field">
            <label for="qr-content">Your message</label>
            <textarea id="qr-content" name="content" rows="4" maxlength="2500" placeholder="Type something lovely..." required></textarea>
            <span class="field-hint">Up to 2,500 characters for static QR codes.</span>
          </div>
          <div id="link-field" class="field hidden">
            <label for="qr-link">Website link</label>
            <input id="qr-link" name="link" type="url" placeholder="https://example.com">
          </div>
          <div id="file-field" class="field hidden">
            <label id="file-label" for="qr-file">Choose a file</label>
            <label class="upload-zone" for="qr-file">
              <input id="qr-file" name="file" type="file" accept="image/png,image/jpeg,image/gif,image/webp">
              <span class="upload-icon">↑</span><strong id="upload-title">Drop it like it's hot</strong>
              <span id="upload-hint">PNG, JPG, GIF or WEBP · max 10 MB</span>
            </label>
          </div>
          <div class="field type-choice-field">
            <label>QR behavior</label>
            <div class="segmented">
              <label><input type="radio" name="type" value="static" checked><span>Static <small>Simple &amp; direct</small></span></label>
              <label><input type="radio" name="type" value="dynamic"><span>Dynamic <small>Track every scan</small></span></label>
            </div>
            <span id="dynamic-note" class="field-hint hidden">Media QR codes use a share link, so they’re always dynamic.</span>
          </div>
          <details class="design-options">
            <summary><span>✿</span> Make it yours <span class="summary-right">Customize colors</span></summary>
            <div class="color-row">
              <div class="field"><label for="dark-color">QR color</label><input id="dark-color" name="darkColor" type="color" value="#4625db"></div>
              <div class="field"><label for="light-color">Tile color</label><input id="light-color" name="lightColor" type="color" value="#ffffff"></div>
            </div>
          </details>
          <button class="button primary generate-button" type="submit"><span>✦</span> Create my QR code <span>→</span></button>
        </form>

        <aside class="card preview-card">
          <div class="preview-topline"><span>YOUR MASTERPIECE</span><span class="live-dot">● READY</span></div>
          <div id="qr-preview" class="qr-preview"><div class="preview-placeholder"><span>✦</span><p>Your QR magic<br>will happen here</p></div></div>
          <div id="result-actions" class="result-actions hidden"></div>
          <div class="preview-foot"><span>▣</span> Point a camera. Start a story.</div>
        </aside>
      </div>
    </section>

    <section class="codes-section">
      <div class="section-heading">
        <div><span class="eyebrow">YOUR LITTLE SQUARES</span><h2>Made by you</h2></div>
        <span id="code-count" class="count-pill">Loading...</span>
      </div>
      <section id="codes-grid" class="codes-grid"></section>
    </section>
    <footer class="footer"><span class="brand">Unified<span>QR</span></span><span>Made to be scanned ✦</span></footer>
  `;

  let contentType = "text";
  const form = document.querySelector("#qr-form");
  const fileInput = document.querySelector("#qr-file");
  const uploadTitle = document.querySelector("#upload-title");
  const qrContent = document.querySelector("#qr-content");
  const qrLink = document.querySelector("#qr-link");
  const typeChoices = document.querySelector(".type-choice-field");

  document.querySelectorAll("[data-content-type]").forEach((button) => {
    button.addEventListener("click", () => {
      contentType = button.dataset.contentType;
      document.querySelectorAll("[data-content-type]").forEach((item) => item.classList.toggle("selected", item === button));
      document.querySelector("#type-helper").textContent = typeDetails[contentType].helper;
      document.querySelector("#text-field").classList.toggle("hidden", contentType !== "text");
      document.querySelector("#link-field").classList.toggle("hidden", contentType !== "link");
      document.querySelector("#file-field").classList.toggle("hidden", !["image", "video"].includes(contentType));
      qrContent.required = contentType === "text";
      qrLink.required = contentType === "link";
      fileInput.required = ["image", "video"].includes(contentType);
      typeChoices.classList.toggle("forced-dynamic", ["image", "video"].includes(contentType));
      document.querySelector("#dynamic-note").classList.toggle("hidden", !["image", "video"].includes(contentType));
      document.querySelector("#file-label").textContent = contentType === "video" ? "Choose a video" : "Choose an image";
      fileInput.accept = contentType === "video"
        ? "video/mp4,video/webm"
        : "image/png,image/jpeg,image/gif,image/webp";
      uploadTitle.textContent = contentType === "video" ? "Pick a video to share" : "Drop it like it's hot";
      document.querySelector("#upload-hint").textContent = contentType === "video"
        ? "MP4 or WEBM · max 10 MB"
        : "PNG, JPG, GIF or WEBP · max 10 MB";
      if (["image", "video"].includes(contentType)) {
        document.querySelector('input[name="type"][value="dynamic"]').checked = true;
      }
    });
  });

  fileInput.addEventListener("change", () => {
    uploadTitle.textContent = fileInput.files[0]?.name || "Choose a file to share";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const submit = form.querySelector("button[type='submit']");
    const data = new FormData(form);
    data.set("contentType", contentType);
    data.set("content", contentType === "link" ? data.get("link") : data.get("content"));
    data.set("width", "360");
    const media = ["image", "video"].includes(contentType);
    const body = media ? data : JSON.stringify(Object.fromEntries(data.entries()));
    submit.disabled = true;
    submit.classList.add("working");
    try {
      const code = await api(media ? "/api/codes/media" : "/api/codes", {
        method: "POST",
        body: media ? data : JSON.stringify({
          name: data.get("name"),
          content: data.get("content"),
          contentType,
          type: data.get("type"),
          darkColor: data.get("darkColor"),
          lightColor: data.get("lightColor"),
          width: 360
        })
      });
      document.querySelector("#qr-preview").innerHTML = `<img src="${code.qrDataUrl}" alt="${escapeHtml(code.name)} QR code">`;
      const actions = document.querySelector("#result-actions");
      actions.classList.remove("hidden");
      actions.innerHTML = `<a class="button download-button" href="${code.qrDataUrl}" download="${escapeHtml(code.name.replace(/[^a-z0-9-_]+/gi, "-"))}-qr.png">↓ Download PNG</a><button type="button" class="button secondary copy-button">Copy QR link</button>`;
      actions.querySelector(".copy-button").addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(code.qrTarget);
          showToast("QR link copied!");
        } catch { showToast(code.qrTarget); }
      });
      form.reset();
      document.querySelector("#dark-color").value = "#4625db";
      document.querySelector("#light-color").value = "#ffffff";
      if (media) document.querySelector('input[name="type"][value="dynamic"]').checked = true;
      uploadTitle.textContent = contentType === "video" ? "Pick a video to share" : "Drop it like it's hot";
      showToast("Your QR masterpiece is ready!");
      await loadCodes();
    } catch (error) {
      showToast(error.message);
    } finally {
      submit.disabled = false;
      submit.classList.remove("working");
    }
  });
  await loadCodes();
}

async function loadCodes() {
  const grid = document.querySelector("#codes-grid");
  if (!grid) return;
  try {
    const codes = await api("/api/codes");
    document.querySelector("#code-count").textContent = `${codes.length} QR${codes.length === 1 ? "" : "s"}`;
    grid.innerHTML = codes.length ? codes.map((code, index) => `
      <article class="card code-card" style="--card-delay:${Math.min(index, 6) * 70}ms">
        <div class="code-card-art ${escapeHtml(code.contentType)}"><span>${typeDetails[code.contentType]?.icon || "▦"}</span><small>${escapeHtml(code.contentType)}</small></div>
        <div class="code-card-copy"><span class="badge ${escapeHtml(code.type)}">${escapeHtml(code.type)} QR</span>
        <h3 title="${escapeHtml(code.name)}">${escapeHtml(code.name)}</h3>
        <div class="code-meta">${code.scanCount} scan${code.scanCount === 1 ? "" : "s"} <span>·</span> ${new Date(code.createdAt).toLocaleDateString()}</div>
        <div class="code-actions">
          <button class="button analytics-button" data-detail="${escapeHtml(code.id)}">Analytics <span>↗</span></button>
          <button class="button delete-button" aria-label="Delete ${escapeHtml(code.name)}" data-delete="${escapeHtml(code.id)}">×</button>
        </div></div>
      </article>
    `).join("") : `<div class="empty-state"><span>✦</span><h3>Your gallery is waiting</h3><p>Create a QR code above and it will appear here.</p></div>`;

    grid.querySelectorAll("[data-detail]").forEach((button) => {
      button.addEventListener("click", () => { location.hash = `/codes/${button.dataset.detail}`; });
    });
    grid.querySelectorAll("[data-delete]").forEach((button) => {
      button.addEventListener("click", async () => {
        if (!confirm("Delete this QR code?")) return;
        try {
          await api(`/api/codes/${button.dataset.delete}`, { method: "DELETE" });
          await loadCodes();
          showToast("QR code deleted");
        } catch (error) { showToast(error.message); }
      });
    });
  } catch (error) {
    grid.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
  }
}

async function renderCodeDetail(id) {
  stopCamera();
  app.innerHTML = `<div class="dashboard-head"><div><span class="eyebrow">THE SCAN STORY</span><h1>QR Performance</h1></div><button id="back" class="button secondary">← Back to studio</button></div><div id="detail"></div>`;
  document.querySelector("#back").addEventListener("click", () => { location.hash = ""; });
  try {
    const code = await api(`/api/codes/${id}`);
    const detail = document.querySelector("#detail");
    const rows = code.analytics.scans.slice().reverse().map((scan) => `
      <tr><td>${new Date(scan.timestamp).toLocaleString()}</td><td>${escapeHtml(scan.device || "-")}</td><td>${escapeHtml(scan.browser || "-")}</td></tr>
    `).join("");
    detail.innerHTML = `
      <div class="detail-grid">
        <div class="card creator-card detail-info">
          <span class="badge ${escapeHtml(code.type)}">${escapeHtml(code.type)} · ${escapeHtml(code.contentType)}</span>
          <h2>${escapeHtml(code.name)}</h2>
          <p class="code-meta">${escapeHtml(code.content || "Shared media file")}</p>
          ${code.shortCode ? `<p class="code-meta">Share link: ${escapeHtml(location.origin)}/${code.contentType === "link" ? "r" : "share"}/${escapeHtml(code.shortCode)}</p>` : ""}
        </div>
        <div>
          <div class="stats">
            <div class="card stat"><span class="code-meta">Total scans</span><strong>${code.analytics.total}</strong></div>
            <div class="card stat"><span class="code-meta">Devices</span><strong>${Object.keys(code.analytics.devices).length}</strong></div>
            <div class="card stat"><span class="code-meta">Browsers</span><strong>${Object.keys(code.analytics.browsers).length}</strong></div>
          </div>
          <div class="card table-card"><h3>Recent scans</h3><table><thead><tr><th>Time</th><th>Device</th><th>Browser</th></tr></thead><tbody>${rows || `<tr><td colspan="3">No scans yet. Share your QR to get started!</td></tr>`}</tbody></table></div>
        </div>
      </div>`;
  } catch (error) {
    document.querySelector("#detail").innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
  }
}

function drawDecodedResult(value) {
  const result = document.querySelector("#scan-result");
  if (!result) return;
  stopCamera();
  let link = "";
  try {
    const url = new URL(value);
    if (url.protocol === "https:" || url.protocol === "http:") {
      link = `<a class="button primary scan-open" href="${escapeHtml(url.href)}" target="_blank" rel="noopener noreferrer">Open link <span>↗</span></a>`;
    }
  } catch {}
  result.innerHTML = `<div class="scan-success"><span class="scan-check">✓</span><span class="eyebrow">GOT IT!</span><h3>Your QR says...</h3><div class="scan-value">${escapeHtml(value)}</div>${link}</div>`;
  result.classList.remove("hidden");
  document.querySelector("#reader-message").textContent = "Nice scan! Point again or upload another QR.";
}

function decodeImage(image) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  canvas.width = image.naturalWidth || image.videoWidth;
  canvas.height = image.naturalHeight || image.videoHeight;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const decoded = window.jsQR(imageData.data, imageData.width, imageData.height);
  if (decoded) drawDecodedResult(decoded.data);
  return Boolean(decoded);
}

function renderReader() {
  stopCamera();
  app.innerHTML = `
    <section class="reader-page">
      <div class="reader-intro"><span class="eyebrow">THE FLIP SIDE</span><h1>What's inside<br><span class="gradient-text">that little square?</span></h1><p>Scan any QR code with your camera, or drop in an image to decode it.</p></div>
      <div class="reader-grid">
        <div class="card reader-camera">
          <div class="reader-frame"><video id="camera-video" playsinline muted></video><div class="scan-frame"><i></i><i></i><i></i><i></i><span class="scan-line"></span></div><div id="camera-placeholder" class="camera-placeholder"><span>◉</span><p>Your camera view will show up here</p></div></div>
          <div class="reader-controls"><button id="start-camera" class="button primary">◉ &nbsp; Start camera</button><button id="stop-camera" class="button secondary" disabled>Stop</button></div>
          <p id="reader-message" class="reader-message">Camera access works on HTTPS or localhost.</p>
        </div>
        <div class="card reader-upload">
          <span class="upload-large">▧</span><h2>Got a QR picture?</h2><p>Choose an image and we’ll read the code for you.</p>
          <label class="button secondary image-pick" for="scan-image">Choose QR image</label><input id="scan-image" type="file" accept="image/*" hidden>
          <div id="scan-result" class="scan-result hidden"></div>
        </div>
      </div>
    </section>
    <footer class="footer"><a class="brand" href="/">Unified<span>QR</span></a><span>Good things happen when you scan ✦</span></footer>
  `;

  const video = document.querySelector("#camera-video");
  const start = document.querySelector("#start-camera");
  const stop = document.querySelector("#stop-camera");
  const message = document.querySelector("#reader-message");
  start.addEventListener("click", async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      message.textContent = "This browser cannot access a camera. Try uploading a QR image instead.";
      return;
    }
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
      video.srcObject = cameraStream;
      await video.play();
      document.querySelector("#camera-placeholder").classList.add("hidden");
      start.disabled = true;
      stop.disabled = false;
      message.textContent = "Hold a QR code inside the frame.";
      scanLoop = setInterval(() => {
        if (scannerBusy || video.readyState < 2) return;
        scannerBusy = true;
        try { decodeImage(video); }
        finally { scannerBusy = false; }
      }, 250);
    } catch (error) {
      message.textContent = error.name === "NotAllowedError"
        ? "Camera permission is blocked. Allow camera access or upload an image."
        : "Could not start the camera. Try uploading an image instead.";
    }
  });
  stop.addEventListener("click", () => {
    stopCamera();
    video.srcObject = null;
    document.querySelector("#camera-placeholder").classList.remove("hidden");
    start.disabled = false;
    stop.disabled = true;
    message.textContent = "Camera stopped.";
  });
  document.querySelector("#scan-image").addEventListener("change", (event) => {
    const file = event.target.files[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast("Choose an image file to scan");
      return;
    }
    const image = new Image();
    image.onload = () => {
      if (!decodeImage(image)) message.textContent = "Could not find a QR code in that image. Try a clearer picture.";
      URL.revokeObjectURL(image.src);
    };
    image.src = URL.createObjectURL(file);
  });
}

async function renderShare(shortCode) {
  stopCamera();
  app.innerHTML = `<section class="share-page"><div class="card share-card"><div class="share-mark">✦</div><span class="eyebrow">A LITTLE SOMETHING FOR YOU</span><h1>Loading your share...</h1><div id="share-content"></div></div></section>`;
  try {
    const shared = await api(`/api/share/${encodeURIComponent(shortCode)}`);
    const content = document.querySelector("#share-content");
    let body;
    if (shared.contentType === "image") {
      body = `<img class="shared-image" src="${escapeHtml(shared.mediaUrl)}" alt="${escapeHtml(shared.name)}">`;
    } else if (shared.contentType === "video") {
      body = `<video class="shared-video" src="${escapeHtml(shared.mediaUrl)}" controls playsinline></video>`;
    } else {
      body = `<p class="shared-text">${escapeHtml(shared.content)}</p>`;
    }
    content.innerHTML = `<h2>${escapeHtml(shared.name)}</h2>${body}`;
  } catch (error) {
    document.querySelector("#share-content").innerHTML = `<h2>Oops, that share is missing.</h2><p>${escapeHtml(error.message)}</p>`;
  }
}

function route() {
  if (location.pathname === "/reader") return renderReader();
  const shareMatch = location.pathname.match(/^\/share\/([^/]+)$/);
  if (shareMatch) return renderShare(shareMatch[1]);
  const codeMatch = location.hash.match(/^#\/codes\/(.+)$/);
  if (codeMatch) return getToken() ? renderCodeDetail(codeMatch[1]) : renderAuth();
  return getToken() ? renderDashboard() : renderAuth();
}

function renderApp() {
  renderNav();
  route();
}

window.addEventListener("hashchange", renderApp);
window.addEventListener("popstate", renderApp);
renderApp();
