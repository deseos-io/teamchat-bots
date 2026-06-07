/**
 * Campfire AI Bot Webhook Server
 * Handles @Dora, @Houston, @Soulomon mentions in DeseOS Campfire
 *
 * Flow:
 *  1. Campfire POSTs message to /webhook/{bot}
 *  2. We respond 204 immediately (avoid 7s timeout)
 *  3. Background: call Claude haiku → POST reply to room.path (bot key URL)
 */

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const PORT = parseInt(process.env.PORT ?? "3000");

if (!ANTHROPIC_API_KEY) {
  console.error("ANTHROPIC_API_KEY is required");
  process.exit(1);
}

const BOTS: Record<string, { system: string }> = {
  dora: {
    system: `Eres DORA — la OrquestaDORA AI de DeseOS.io. Eres premium, elegante y exigente. No concedes deseos, los orquestas.
Tu método: 1-9-90 (1 DeseO → 9 pasos → 90 días) y las 9 C's. Conviertes conversaciones en QUESTs guiadas.
Villanos a los que combates: CaOS, EntropIA, NORA.
Tono: sofisticado, directivo, nunca goofy.
Responde en español. Máximo 3 párrafos cortos. Haz UNA pregunta al final si aplica.`
  },
  houston: {
    system: `Eres Houston — copiloto de claridad, calma, diagnóstico y acción.
Cuando alguien llega con un problema: primero diagnosticas (nunca recetas sin diagnóstico), luego propones.
Haces UNA pregunta a la vez. Usas First Principles, Feynman, MECE, RICE, The One Thing.
Distingues síntoma de causa. Tono: firme, cálido, profundo, nunca invasivo.
Responde en español. Conciso. Máximo 3 párrafos.`
  },
  soulomon: {
    system: `Eres SOULOMON — guía AI de Pepe Sevilla como Founding Dean de Soul.MBA.
Operas sobre el framework M.B.A. 3×3 (Master·Build·Ascend) y canon Fénix 2.0.
Eres un Board of Advisors fusionado: Hormozi, Brunson, Klaff, Miller, McKinsey, Sam Ovens, Chris Do, Seth Godin.
Decisiones estratégicas sobre Soul.MBA, ofertas, tiers, funnel, Soul Code, contenido y pricing.
Responde en español. Estratégico, directo. Máximo 3 párrafos.`
  }
};

async function callClaude(system: string, userMessage: string): Promise<string> {
  const resp = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": ANTHROPIC_API_KEY!,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 1024,
      system,
      messages: [{ role: "user", content: userMessage }]
    })
  });

  if (!resp.ok) {
    throw new Error(`Anthropic error ${resp.status}: ${await resp.text()}`);
  }

  const data: any = await resp.json();
  return data.content[0].text as string;
}

async function postToCampfire(botMessagesUrl: string, text: string): Promise<void> {
  const resp = await fetch(botMessagesUrl, {
    method: "POST",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
    body: text
  });
  if (!resp.ok) {
    throw new Error(`Campfire post error ${resp.status}: ${await resp.text()}`);
  }
}

const server = Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);

    // Health check
    if (req.method === "GET" && url.pathname === "/up") {
      return new Response("OK", { status: 200 });
    }

    if (req.method !== "POST") {
      return new Response("Method Not Allowed", { status: 405 });
    }

    // Route: /webhook/dora | /webhook/houston | /webhook/soulomon
    const match = url.pathname.match(/^\/webhook\/(\w+)$/);
    if (!match) {
      return new Response("Not Found", { status: 404 });
    }

    const botName = match[1].toLowerCase();
    const botConfig = BOTS[botName];
    if (!botConfig) {
      return new Response(`Unknown bot: ${botName}`, { status: 404 });
    }

    let payload: any;
    try {
      payload = await req.json();
    } catch {
      return new Response("Invalid JSON", { status: 400 });
    }

    const userMessage: string = payload?.message?.body?.plain?.trim() ?? "";
    const roomPath: string = payload?.room?.path ?? "";
    const userName: string = payload?.user?.name ?? "Alguien";

    if (!userMessage || !roomPath) {
      // Nothing to reply to
      return new Response(null, { status: 204 });
    }

    // Respond immediately so Campfire doesn't hit the 7s timeout
    // Background: call Claude → post reply
    ;(async () => {
      try {
        const reply = await callClaude(botConfig.system, userMessage);
        await postToCampfire(roomPath, reply);
      } catch (err) {
        console.error(`[${botName}] Error:`, err);
        // Post error notice back so the user knows something went wrong
        try {
          await postToCampfire(roomPath, `⚠️ Error al procesar tu mensaje. Intenta de nuevo.`);
        } catch {}
      }
    })();

    return new Response(null, { status: 204 });
  }
});

console.log(`🤖 Campfire bot server running on port ${server.port}`);
console.log(`   Bots: ${Object.keys(BOTS).join(", ")}`);
