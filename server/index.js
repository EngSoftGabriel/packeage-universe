import "dotenv/config";
import express from "express";
import multer from "multer";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = path.resolve(process.env.PACKAGE_DATA_DIR || path.join(root, "data"));
const uploadDirectory = path.resolve(process.env.PACKAGE_UPLOAD_DIR || path.join(root, "uploads"));
const dataFile = path.join(dataDirectory, "packages.json");
const app = express();
const port = process.env.PORT || 3001;
const adminUsername = process.env.PACKAGE_ADMIN_USERNAME;
const adminPassword = process.env.PACKAGE_ADMIN_PASSWORD;
const sessionCookie = "package_session";
const sessionLifetimeMs = 12 * 60 * 60 * 1000;
const loginWindowMs = 15 * 60 * 1000;
const maxLoginAttempts = 5;
const sessions = new Map();
const loginAttempts = new Map();
const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, callback) => callback(null, uploadDirectory),
    filename: (_req, file, callback) => callback(null, `${randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    if (!file.mimetype.startsWith("image/")) return callback(new Error("Envie um arquivo de imagem."));
    callback(null, true);
  },
});

if (!adminUsername || !adminPassword) {
  throw new Error("Configure PACKAGE_ADMIN_USERNAME e PACKAGE_ADMIN_PASSWORD no arquivo .env.");
}

await mkdir(dataDirectory, { recursive: true });
await mkdir(uploadDirectory, { recursive: true });
try {
  await readFile(dataFile, "utf8");
} catch (error) {
  if (error.code !== "ENOENT") throw error;
  await writeFile(dataFile, "[]\n", "utf8");
}

app.use(express.json({ limit: "1mb" }));

app.get("/healthz", (_req, res) => {
  res.json({ status: "ok" });
});

function getSessionToken(req) {
  const cookie = req.headers.cookie?.split(";").map((part) => part.trim())
    .find((part) => part.startsWith(`${sessionCookie}=`));
  return cookie?.slice(sessionCookie.length + 1);
}

function requireAuth(req, res, next) {
  const token = getSessionToken(req);
  const session = token && sessions.get(token);
  if (!session || session.expiresAt <= Date.now()) {
    if (token) sessions.delete(token);
    res.set("Cache-Control", "no-store");
    return res.status(401).json({ error: "Sessão expirada. Faça login novamente." });
  }
  req.sessionToken = token;
  res.set("Cache-Control", "no-store");
  next();
}

function matchesSecret(expected, supplied) {
  const expectedBuffer = Buffer.from(expected);
  const suppliedBuffer = Buffer.from(supplied);
  return expectedBuffer.length === suppliedBuffer.length && timingSafeEqual(expectedBuffer, suppliedBuffer);
}

function setSessionCookie(res, token, maxAge) {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${sessionCookie}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`);
}

app.post("/api/auth/login", (req, res) => {
  const ip = req.ip;
  const now = Date.now();
  let attempts = loginAttempts.get(ip);
  if (!attempts || attempts.expiresAt <= now) {
    attempts = { count: 0, expiresAt: now + loginWindowMs };
    loginAttempts.set(ip, attempts);
  }
  if (attempts.count >= maxLoginAttempts) {
    return res.status(429).json({ error: "Muitas tentativas. Aguarde 15 minutos e tente novamente." });
  }

  const username = typeof req.body?.username === "string" ? req.body.username : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const validUsername = matchesSecret(adminUsername, username);
  const validPassword = matchesSecret(adminPassword, password);
  if (!validUsername || !validPassword) {
    attempts.count += 1;
    return res.status(401).json({ error: "Usuário ou senha incorretos." });
  }

  loginAttempts.delete(ip);
  const token = randomBytes(32).toString("hex");
  sessions.set(token, { expiresAt: now + sessionLifetimeMs });
  setSessionCookie(res, token, Math.floor(sessionLifetimeMs / 1000));
  res.json({ authenticated: true });
});

app.get("/api/auth/session", requireAuth, (_req, res) => {
  res.json({ authenticated: true });
});

app.post("/api/auth/logout", (req, res) => {
  const token = getSessionToken(req);
  if (token) sessions.delete(token);
  setSessionCookie(res, "", 0);
  res.status(204).end();
});

app.use("/api/packages", requireAuth);
app.use("/uploads", requireAuth, express.static(uploadDirectory));

async function readPackages() {
  return JSON.parse(await readFile(dataFile, "utf8"));
}

async function savePackages(packages) {
  const temporaryFile = `${dataFile}.tmp`;
  await writeFile(temporaryFile, `${JSON.stringify(packages, null, 2)}\n`, "utf8");
  await rename(temporaryFile, dataFile);
}

function packageFields(body, previous = {}) {
  const required = ["resident", "sender", "trackingCode", "receivedBy", "receivedAt", "status", "deliveredAt"];
  const result = {};
  for (const field of required) {
    result[field] = typeof body[field] === "string" ? body[field].trim() : previous[field] || "";
  }
  if (!result.resident || !result.sender) {
    const error = new Error("Informe o morador e o remetente.");
    error.status = 400;
    throw error;
  }
  if (!["pending", "delivered"].includes(result.status)) {
    const error = new Error("Status da encomenda inválido.");
    error.status = 400;
    throw error;
  }
  if (result.status === "delivered" && !result.deliveredAt) result.deliveredAt = new Date().toISOString();
  return result;
}

app.get("/api/packages", async (_req, res, next) => {
  try {
    res.json(await readPackages());
  } catch (error) {
    next(error);
  }
});

app.post("/api/packages", upload.single("photo"), async (req, res, next) => {
  try {
    const packages = await readPackages();
    const entry = {
      id: randomUUID(),
      ...packageFields(req.body),
      notes: typeof req.body.notes === "string" ? req.body.notes.trim() : "",
      photoUrl: req.file ? `/uploads/${req.file.filename}` : "",
      createdAt: new Date().toISOString(),
    };
    packages.unshift(entry);
    await savePackages(packages);
    res.status(201).json(entry);
  } catch (error) {
    if (req.file) await unlink(req.file.path).catch(() => {});
    next(error);
  }
});

app.put("/api/packages/:id", upload.single("photo"), async (req, res, next) => {
  try {
    const packages = await readPackages();
    const index = packages.findIndex((entry) => entry.id === req.params.id);
    if (index < 0) {
      if (req.file) await unlink(req.file.path);
      return res.status(404).json({ error: "Encomenda não encontrada." });
    }
    const previous = packages[index];
    const updated = {
      ...previous,
      ...packageFields(req.body, previous),
      notes: typeof req.body.notes === "string" ? req.body.notes.trim() : previous.notes || "",
      photoUrl: req.file ? `/uploads/${req.file.filename}` : previous.photoUrl,
    };
    packages[index] = updated;
    await savePackages(packages);
    if (req.file && previous.photoUrl) await unlink(path.join(uploadDirectory, path.basename(previous.photoUrl))).catch(() => {});
    res.json(updated);
  } catch (error) {
    if (req.file) await unlink(req.file.path).catch(() => {});
    next(error);
  }
});

app.delete("/api/packages/:id", async (req, res, next) => {
  try {
    const packages = await readPackages();
    const entry = packages.find((item) => item.id === req.params.id);
    if (!entry) return res.status(404).json({ error: "Encomenda não encontrada." });
    await savePackages(packages.filter((item) => item.id !== req.params.id));
    if (entry.photoUrl) await unlink(path.join(uploadDirectory, path.basename(entry.photoUrl))).catch(() => {});
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Rota da API não encontrada." });
});

if (process.env.NODE_ENV === "production") {
  app.use(express.static(path.join(root, "dist")));
  app.get("*", (_req, res) => res.sendFile(path.join(root, "dist", "index.html")));
}

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(error.status || (error instanceof multer.MulterError ? 400 : 500)).json({
    error: error.message || "Erro interno do servidor.",
  });
});

app.listen(port, () => console.log(`Package Universe API disponível em http://localhost:${port}`));
