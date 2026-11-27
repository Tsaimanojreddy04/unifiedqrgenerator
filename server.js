require("dotenv").config();

const path = require("path");
const crypto = require("crypto");
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const QRCode = require("qrcode");
const mongoose = require("mongoose");

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "development-secret";
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 }
});

app.set("trust proxy", 1);
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use("/vendor/jsqr", express.static(path.join(__dirname, "node_modules", "jsqr", "dist")));
app.use(express.static(path.join(__dirname, "public")));

const userSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true }
}, { timestamps: true });

const qrSchema = new mongoose.Schema({
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: ["static", "dynamic"], default: "static" },
  contentType: { type: String, enum: ["text", "link", "image", "video"], default: "link" },
  content: { type: String, default: "" },
  shortCode: { type: String, unique: true, sparse: true },
  mediaData: Buffer,
  mediaMime: String,
  mediaName: String,
  options: {
    darkColor: { type: String, default: "#111827" },
    lightColor: { type: String, default: "#ffffff" },
    width: { type: Number, default: 300 }
  },
  scans: [{
    timestamp: { type: Date, default: Date.now },
    device: String,
    browser: String,
    ip: String
  }]
}, { timestamps: true });

const User = mongoose.model("User", userSchema);
const QRCodeRecord = mongoose.model("QRCodeRecord", qrSchema);

let memoryUsers = [];
let memoryCodes = [];
let mongoReady = false;

async function connectDatabase() {
  if (!process.env.MONGO_URI) {
    console.log("MONGO_URI not set. Using in-memory storage.");
    return;
  }
  try {
    await mongoose.connect(process.env.MONGO_URI);
    mongoReady = true;
    console.log("MongoDB connected.");
  } catch (error) {
    console.warn("MongoDB unavailable. Using in-memory storage.", error.message);
  }
}

function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Authentication required" });
  }
  try {
    req.user = jwt.verify(header.slice(7), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ message: "Invalid or expired session" });
  }
}

function shortCode() {
  return crypto.randomBytes(6).toString("base64url");
}

function cleanColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(value || "") ? value : fallback;
}

function parseDevice(userAgent = "") {
  if (/mobile|android|iphone|ipad/i.test(userAgent)) return "Mobile";
  if (/tablet/i.test(userAgent)) return "Tablet";
  return "Desktop";
}

function parseBrowser(userAgent = "") {
  if (/edg/i.test(userAgent)) return "Edge";
  if (/chrome|chromium/i.test(userAgent)) return "Chrome";
  if (/firefox/i.test(userAgent)) return "Firefox";
  if (/safari/i.test(userAgent)) return "Safari";
  return "Other";
}

function normalizeOptions(options = {}) {
  return {
    darkColor: cleanColor(options.darkColor, "#111827"),
    lightColor: cleanColor(options.lightColor, "#ffffff"),
    width: Math.min(1200, Math.max(100, Number(options.width) || 300))
  };
}

function isValidDestination(value) {
  try {
    return ["http:", "https:"].includes(new URL(value).protocol);
  } catch {
    return false;
  }
}

function fileKind(file) {
  const bytes = file.buffer;
  const mime = file.mimetype;
  if (mime === "image/png" && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image";
  if (mime === "image/jpeg" && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image";
  if (mime === "image/gif" && ["GIF87a", "GIF89a"].includes(bytes.subarray(0, 6).toString())) return "image";
  if (mime === "image/webp" && bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "image";
  if (mime === "video/mp4" && bytes.subarray(4, 8).toString() === "ftyp") return "video";
  if (mime === "video/webm" && bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return "video";
  return null;
}

function publicUrl(req) {
  const base = (process.env.PUBLIC_URL || `${req.protocol}://${req.get("host")}`).replace(/\/+$/, "");
  return base;
}

function qrTarget(req, code) {
  if (code.type === "static") return code.content;
  if (code.contentType === "link") return `${publicUrl(req)}/r/${code.shortCode}`;
  return `${publicUrl(req)}/share/${code.shortCode}`;
}

function serializeCode(code) {
  return {
    id: code.id || String(code._id),
    name: code.name,
    type: code.type,
    contentType: code.contentType,
    content: code.content,
    shortCode: code.shortCode,
    options: code.options,
    scanCount: code.scans?.length || 0,
    createdAt: code.createdAt
  };
}

async function findCodeByShortCode(shortCode) {
  return mongoReady
    ? QRCodeRecord.findOne({ shortCode })
    : memoryCodes.find((code) => code.shortCode === shortCode);
}

function makeRecordFields(req, { name, content, contentType, type, options, file }) {
  const mediaKind = file ? fileKind(file) : null;
  if (!name?.trim()) throw Object.assign(new Error("Give your QR code a name"), { status: 400 });
  if (!["text", "link", "image", "video"].includes(contentType)) {
    throw Object.assign(new Error("Choose text, link, image, or video"), { status: 400 });
  }
  if (!["static", "dynamic"].includes(type)) {
    throw Object.assign(new Error("Choose static or dynamic QR"), { status: 400 });
  }
  if (file && (!mediaKind || mediaKind !== contentType)) {
    throw Object.assign(new Error("That file does not match the selected image or video type"), { status: 400 });
  }
  if ((contentType === "image" || contentType === "video") && !file) {
    throw Object.assign(new Error(`Choose a ${contentType} file to upload`), { status: 400 });
  }
  if (contentType === "link" && (!content?.trim() || !isValidDestination(content.trim()))) {
    throw Object.assign(new Error("Enter a valid http:// or https:// link"), { status: 400 });
  }
  if (contentType === "text" && !content?.trim()) {
    throw Object.assign(new Error("Enter the text you want to share"), { status: 400 });
  }
  if (contentType === "text" && type === "static" && Buffer.byteLength(content.trim(), "utf8") > 2500) {
    throw Object.assign(new Error("This text is too long for a static QR. Select Dynamic QR instead."), { status: 400 });
  }

  const actualType = file ? "dynamic" : type;
  return {
    ownerId: req.user.sub,
    name: name.trim(),
    type: actualType,
    contentType,
    content: content?.trim() || "",
    shortCode: actualType === "dynamic" ? shortCode() : undefined,
    mediaData: file?.buffer,
    mediaMime: file?.mimetype,
    mediaName: file?.originalname,
    options: normalizeOptions({
      darkColor: req.body.darkColor,
      lightColor: req.body.lightColor,
      width: req.body.width
    }),
    scans: []
  };
}

async function createCode(req, res, file) {
  try {
    const fields = makeRecordFields(req, { ...req.body, file });
    const code = mongoReady
      ? await QRCodeRecord.create(fields)
      : { id: crypto.randomUUID(), ...fields, createdAt: new Date() };
    if (!mongoReady) memoryCodes.unshift(code);

    const qrDataUrl = await QRCode.toDataURL(qrTarget(req, code), {
      width: code.options.width,
      color: { dark: code.options.darkColor, light: code.options.lightColor },
      errorCorrectionLevel: "M",
      margin: 2
    });
    res.status(201).json({ ...serializeCode(code), qrDataUrl, qrTarget: qrTarget(req, code) });
  } catch (error) {
    res.status(error.status || 500).json({ message: error.message });
  }
}

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", storage: mongoReady ? "mongodb" : "memory" });
});

app.get("/api/config", (_req, res) => {
  res.json({ apiBase: (process.env.API_BASE || "").replace(/\/+$/, "") });
});

app.post("/api/auth/register", async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password || password.length < 6) {
      return res.status(400).json({ message: "Name, email, and a 6+ character password are required" });
    }

    if (mongoReady) {
      if (await User.findOne({ email: email.toLowerCase().trim() })) {
        return res.status(409).json({ message: "Email is already registered" });
      }
      const user = await User.create({
        name: name.trim(),
        email,
        passwordHash: await bcrypt.hash(password, 10)
      });
      const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
      return res.status(201).json({ token, user: { id: user.id, name: user.name, email: user.email } });
    }

    if (memoryUsers.some((user) => user.email === email.toLowerCase().trim())) {
      return res.status(409).json({ message: "Email is already registered" });
    }
    const user = {
      id: crypto.randomUUID(),
      name: name.trim(),
      email: email.toLowerCase().trim(),
      passwordHash: await bcrypt.hash(password, 10)
    };
    memoryUsers.push(user);
    const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
    res.status(201).json({ token, user: { id: user.id, name: user.name, email: user.email } });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

app.post("/api/auth/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const normalizedEmail = (email || "").toLowerCase().trim();
    const user = mongoReady
      ? await User.findOne({ email: normalizedEmail })
      : memoryUsers.find((item) => item.email === normalizedEmail);

    if (!user || !(await bcrypt.compare(password || "", user.passwordHash))) {
      return res.status(401).json({ message: "Invalid email or password" });
    }
    const token = jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: "7d" });
    res.json({ token, user: { id: user.id, name: user.name, email: user.email } });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

app.get("/api/codes", auth, async (req, res) => {
  try {
    const codes = mongoReady
      ? await QRCodeRecord.find({ ownerId: req.user.sub }).sort({ createdAt: -1 }).lean()
      : memoryCodes.filter((code) => code.ownerId === req.user.sub).sort((a, b) => b.createdAt - a.createdAt);
    res.json(codes.map(serializeCode));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

app.post("/api/codes", auth, async (req, res) => createCode(req, res));
app.post("/api/codes/media", auth, (req, res) => {
  upload.single("file")(req, res, (error) => {
    if (error) {
      return res.status(error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE" ? 413 : 400)
        .json({ message: error.code === "LIMIT_FILE_SIZE" ? "Media files must be 10 MB or smaller" : error.message });
    }
    createCode(req, res, req.file);
  });
});

app.get("/api/codes/:id", auth, async (req, res) => {
  try {
    const code = mongoReady
      ? await QRCodeRecord.findOne({ _id: req.params.id, ownerId: req.user.sub }).lean()
      : memoryCodes.find((item) => item.id === req.params.id && item.ownerId === req.user.sub);
    if (!code) return res.status(404).json({ message: "QR code not found" });

    const scans = code.scans || [];
    const devices = {};
    const browsers = {};
    for (const scan of scans) {
      devices[scan.device] = (devices[scan.device] || 0) + 1;
      browsers[scan.browser] = (browsers[scan.browser] || 0) + 1;
    }

    res.json({
      ...serializeCode(code),
      analytics: { total: scans.length, devices, browsers, scans }
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

app.delete("/api/codes/:id", auth, async (req, res) => {
  try {
    if (mongoReady) {
      const deleted = await QRCodeRecord.findOneAndDelete({ _id: req.params.id, ownerId: req.user.sub });
      if (!deleted) return res.status(404).json({ message: "QR code not found" });
    } else {
      const index = memoryCodes.findIndex((item) => item.id === req.params.id && item.ownerId === req.user.sub);
      if (index === -1) return res.status(404).json({ message: "QR code not found" });
      memoryCodes.splice(index, 1);
    }
    res.status(204).end();
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

app.get("/api/share/:shortCode", async (req, res) => {
  try {
    const code = await findCodeByShortCode(req.params.shortCode);
    if (!code) return res.status(404).json({ message: "Shared QR content not found" });
    if (code.contentType === "link") return res.json({ contentType: "link", content: code.content });

    const scan = {
      timestamp: new Date(),
      device: parseDevice(req.headers["user-agent"]),
      browser: parseBrowser(req.headers["user-agent"]),
      ip: req.ip
    };
    if (mongoReady) {
      code.scans.push(scan);
      await code.save();
    } else {
      code.scans.push(scan);
    }
    res.json({
      name: code.name,
      contentType: code.contentType,
      content: code.content,
      mediaUrl: code.mediaMime ? `/api/media/${code.shortCode}` : null
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
});

app.get("/api/media/:shortCode", async (req, res) => {
  try {
    const code = await findCodeByShortCode(req.params.shortCode);
    if (!code || !code.mediaData || !code.mediaMime) return res.status(404).send("Media not found");
    res.set("Content-Type", code.mediaMime);
    res.set("Content-Length", String(code.mediaData.length));
    res.set("Cache-Control", "public, max-age=3600");
    res.set("X-Content-Type-Options", "nosniff");
    res.send(code.mediaData);
  } catch {
    res.status(500).send("Unable to load media");
  }
});

app.get("/r/:shortCode", async (req, res) => {
  try {
    const code = await findCodeByShortCode(req.params.shortCode);
    if (!code || code.contentType !== "link") return res.status(404).send("QR link not found");

    const scan = {
      timestamp: new Date(),
      device: parseDevice(req.headers["user-agent"]),
      browser: parseBrowser(req.headers["user-agent"]),
      ip: req.ip
    };
    if (mongoReady) {
      code.scans.push(scan);
      await code.save();
    } else {
      code.scans.push(scan);
    }
    res.redirect(code.content);
  } catch {
    res.status(500).send("Unable to process redirect");
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ message: "Unexpected server error" });
});

app.get("*splat", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

connectDatabase().then(() => {
  app.listen(PORT, () => {
    console.log(`Unified QR Platform running at http://localhost:${PORT}`);
  });
});
