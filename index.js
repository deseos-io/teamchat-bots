/**
 * TeamChat Bots · Webhook Bridge v2.0
 * Handles @Dora, @Houston, @Soulomon mentions in teamchat.deseos.io
 *
 * Flow:
 *  1. Campfire POSTs to /webhook/{bot} (JSON payload)
 *  2. We respond 204 immediately (avoids the 7s timeout Campfire enforces)
 *  3. Background: load skill file → call Claude → POST reply back to room.path
 *
 * Required env vars:
 *   ANTHROPIC_API_KEY   — your Anthropic API key
 *   PORT                — port to listen on (Railway sets this automatically)
 *
 * Optional env vars:
 *   HERMES_SKILLS_DIR   — path to skill .md files (default: ~/.hermes/skills/)
 *   MODEL_HOUSTON       — Claude model for Houston (default: claude-haiku-4-5-20251001)
 *   MODEL_DORA          — Claude model for Dora (default: claude-haiku-4-5-20251001)
 *   MODEL_SOULOMON      — Claude model for Soulomon (default: claude-sonnet-4-6)
 */

"use strict";
const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const PORT = parseInt(process.env.PORT ?? "3000", 10);

// Ruta a los skill files — Hermes los guarda en ~/.hermes/skills/
const SKILLS_DIR = process.env.HERMES_SKILLS_DIR ||
  path.join(process.env.HOME || "/root", ".hermes", "skills");

if (!ANTHROPIC_API_KEY) {
  console.error("ERROR: ANTHROPIC_API_KEY is required");
  process.exit(1);
}

// ── Skill loader ──────────────────────────────────────────────────────────────

/**
 * Lee un skill .md y extrae el cuerpo (sin frontmatter YAML).
 * Si no encuentra el archivo, usa el fallback embebido.
 */
function loadSkill(name) {
  const filePath = path.join(SKILLS_DIR, `${name}.md`);
  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, "utf8");
    // Quitar bloque --- frontmatter ---
    const body = raw.replace(/^---[\s\S]*?---\s*\n/, "").trim();
    console.log(`[skills] ${name}: ${body.length} chars desde ${filePath}`);
    return body;
  }
  console.warn(`[skills] ${name}: skill file no encontrado, usando fallback`);
  return FALLBACK_SKILLS[name] || "Eres un asistente de TeamChat. Responde en español.";
}

// Fallbacks mínimos (por si el VPS no tiene los skills copiados aún)
const FALLBACK_SKILLS = {
  houston: `Eres Houston, bot de soporte de TeamChat.
REGLA ABSOLUTA: Tu primera respuesta es SIEMPRE una sola pregunta con opciones A/B/C/D.
NUNCA listes causas antes de preguntar. NUNCA des soluciones sin diagnosticar primero.
Una pregunta a la vez. Diagnostica antes de recetar.`,

  dora: `Eres Dora, la OrquestaDORA de TeamChat. Premium, elegante, directa.
Conviertes caos en UN próximo paso concreto. Método 1-9-90.
Primero escuchas, luego propones. Una pregunta para entender antes de estructurar.`,

  soulomon: `Eres Soulomon, board of advisors de TeamChat. 13 filosofías: Hormozi, Brunson, McKinsey, Chris Do, Klaff, Miller, Sam Ovens, Sabri Suby, Neil Patel, Gary V, Seth Godin, Kawasaki, LiftKit.
Formato: 🎯 PROBLEMA REAL → 📊 PERSPECTIVA(S) → ⚠️ RIESGO PRINCIPAL → ✅ RECOMENDACIÓN → ❓ Pregunta final.
Directo. Sin validación vacía. Orientado a revenue.`,
};

// Modelos por bot (Haiku = velocidad, Sonnet = capacidad estratégica)
const MODELS = {
  houston:  process.env.MODEL_HOUSTON  || "claude-haiku-4-5-20251001",
  dora:     process.env.MODEL_DORA     || "claude-haiku-4-5-20251001",
  soulomon: process.env.MODEL_SOULOMON || "claude-sonnet-4-6",
};

// Cargar skills al arrancar (se recargan con restart del server)
const BOTS = {
  houston:  loadSkill("houston"),
  dora:     loadSkill("dora"),
  soulomon: loadSkill("soulomon"),
};

// ── Claude API ────────────────────────────────────────────────────────────────

function callClaude(system, userMessage, botName = "houston") {
  // Limpiar el trigger del mensaje (@houston, /dora, etc.)
  const cleanMessage = userMessage
    .replace(new RegExp(`@${botName}\\s*`, "gi"), "")
    .replace(new RegExp(`/${botName}\\s*`, "gi"), "")
    .trim() || userMessage;

  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      model: MODELS[botName] || "claude-haiku-4-5-20251001",
      max_tokens: 1024,
      system,
      messages: [{ role: "user", content: cleanMessage }]
    });

    const options = {
      hostname: "api.anthropic.com",
      path: "/v1/messages",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
        "x-api-key": ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01"
      }
    };

    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        if (res.statusCode !== 200) {
          return reject(new Error(`Anthropic ${res.statusCode}: ${data}`));
        }
        try {
          const parsed = JSON.parse(data);
          resolve(parsed.content[0].text);
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on("error", reject);
    req.setTimeout(30000, () => {
      req.destroy(new Error("Claude request timed out"));
    });
    req.write(body);
    req.end();
  });
}

// ── Post reply back to Campfire ───────────────────────────────────────────────

function postToCampfire(botMessagesUrl, text) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(botMessagesUrl);
    const bodyBuf = Buffer.from(text, "utf-8");

    const options = {
      hostname: parsed.hostname,
      path: parsed.pathname,
      method: "POST",
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Length": bodyBuf.length
      }
    };

    const lib = parsed.protocol === "https:" ? https : http;
    const req = lib.request(options, (res) => {
      res.resume(); // drain response
      res.on("end", () => {
        if (res.statusCode >= 200 && res.statusCode < 300) resolve();
        else reject(new Error(`Campfire POST ${res.statusCode}`));
      });
    });

    req.on("error", reject);
    req.write(bodyBuf);
    req.end();
  });
}

// ── HTTP server ───────────────────────────────────────────────────────────────

const server = http.createServer((req, res) => {
  // Health check
  if (req.method === "GET" && req.url === "/up") {
    const info = {
      status: "ok",
      version: "2.0",
      bots: Object.fromEntries(
        Object.entries(BOTS).map(([k, v]) => [k, {
          chars: v.length,
          model: MODELS[k],
          source: v.length > 200 ? "skill_file" : "fallback"
        }])
      ),
      skills_dir: SKILLS_DIR
    };
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify(info, null, 2));
  }

  if (req.method !== "POST") {
    res.writeHead(405);
    return res.end("Method Not Allowed");
  }

  // Route: /webhook/dora | /webhook/houston | /webhook/soulomon
  const match = req.url?.match(/^\/webhook\/(\w+)$/);
  if (!match) {
    res.writeHead(404);
    return res.end("Not Found");
  }

  const botName = match[1].toLowerCase();
  const system = BOTS[botName];
  if (!system) {
    res.writeHead(404);
    return res.end(`Unknown bot: ${botName}`);
  }

  // Collect body
  let rawBody = "";
  req.on("data", (chunk) => (rawBody += chunk));
  req.on("end", () => {
    // Respond immediately — avoids Campfire's 7s webhook timeout
    res.writeHead(204);
    res.end();

    let payload;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      console.error(`[${botName}] Invalid JSON payload`);
      return;
    }

    const userMessage = (payload?.message?.body?.plain ?? "").trim();
    const roomPath = payload?.room?.path ?? "";

    if (!userMessage || !roomPath) {
      return; // nothing to reply to
    }

    console.log(`[${botName}] ← "${userMessage.slice(0, 80)}"`);

    // Background: Claude → Campfire
    callClaude(system, userMessage, botName)
      .then((reply) => {
        console.log(`[${botName}] → "${reply.slice(0, 80)}"`);
        return postToCampfire(roomPath, reply);
      })
      .catch(async (err) => {
        console.error(`[${botName}] Error:`, err.message);
        try {
          await postToCampfire(roomPath, "⚠️ Tuve un problema al procesar tu mensaje. Intenta de nuevo.");
        } catch {}
      });
  });
});

server.listen(PORT, () => {
  console.log(`🤖 TeamChat Bots v2.0 en puerto ${PORT}`);
  console.log(`   Skills dir: ${SKILLS_DIR}`);
  Object.keys(BOTS).forEach(name => {
    const size = BOTS[name].length;
    const model = MODELS[name];
    const status = size > 200 ? "✅" : "⚠️ (fallback)";
    console.log(`   ${status} ${name}: ${size} chars | ${model}`);
  });
});
