# TeamChat Bots · Guía de instalación al 100%

## Paso 1 — Actualizar los skills en tu Mac (HAZLO AHORA)

Abre Terminal y pega esto:

```bash
cp "/Users/pepesevilla/Library/Application Support/Claude/local-agent-mode-sessions/05f988d9-daee-42d3-bc33-5056bdd677ed/3cce5bdc-5ec0-4f4d-8937-53210d378b3c/local_76f23372-edff-4a28-99bd-dcadbc3ff081/outputs/hermes-skills/houston.md" ~/.hermes/skills/houston.md && echo "✅ houston actualizado"
```

Eso actualiza Houston con la nueva regla absoluta de 1 pregunta a la vez.

### Verificar que funciona:
```bash
hermes --skills houston -z "mi funnel no convierte" --cli
```

**Resultado esperado:** Houston pregunta UNA COSA con opciones A/B/C/D. Sin listar causas.

---

## Paso 2 — Configurar el webhook bridge (cuando tengas el VPS)

### Opción A: Railway (más fácil)
1. Sube `outputs/teamchat-bots/` a un repo de GitHub
2. Conecta el repo en Railway
3. Agrega la variable `ANTHROPIC_API_KEY` en Railway → Variables
4. Railway te da una URL pública (ej. `https://teamchat-bots-production.up.railway.app`)
5. ⚠️ **NO uses el Railway Agent panel para staging/deploy** — solo el deploy automático por git push

### Opción B: VPS (mismo servidor que Jitsi)
```bash
# En tu VPS, desde la carpeta outputs/teamchat-bots/:
bash setup.sh
```

---

## Paso 3 — Configurar Campfire

En cada room de TeamChat, agrega un bot:
- **Houston** → webhook URL: `https://[tu-server]/webhook/houston`
- **Dora** → webhook URL: `https://[tu-server]/webhook/dora`
- **Soulomon** → webhook URL: `https://[tu-server]/webhook/soulomon`

Cómo agregar bots en Campfire:
1. Entra al room → Settings (ícono engranaje)
2. Bots → Add bot
3. Nombre: Houston / Dora / Soulomon
4. Webhook URL: la URL de arriba
5. Guarda y anota el **Bot Token** que te da Campfire

---

## Paso 4 — Configurar las variables de entorno del server

Edita el `.env` del server con los tokens de los bots de Campfire:

```bash
# En el VPS:
nano ~/teamchat-bots/.env
```

```env
ANTHROPIC_API_KEY=sk-ant-tukey
PORT=3001

# Tokens que te dio Campfire al crear cada bot:
# (Por ahora no son necesarios — el server lee el roomPath del webhook)
```

Reinicia el server:
```bash
pm2 restart teamchat-bots
```

---

## Verificar que todo está al 100%

```bash
# 1. Health check del server
curl https://[tu-server]/up

# Respuesta esperada:
# {
#   "status": "ok",
#   "bots": {
#     "houston": { "chars": 2847, "model": "claude-haiku-4-5-20251001", "source": "skill_file" },
#     "dora": { "chars": 1642, "model": "claude-haiku-4-5-20251001", "source": "skill_file" },
#     "soulomon": { "chars": 3201, "model": "claude-sonnet-4-6", "source": "skill_file" }
#   }
# }

# 2. Test manual de Houston
hermes --skills houston -z "tengo un problema con mi funnel" --cli
# → Debe preguntar con A/B/C/D, NO listar causas

# 3. Simular webhook de Campfire
curl -X POST https://[tu-server]/webhook/houston \
  -H "Content-Type: application/json" \
  -d '{"message":{"body":{"plain":"mi funnel no convierte"},"room_id":"123"},"room":{"path":"https://your-campfire/rooms/123/messages"}}'
# → Debe responder 204 y enviar reply al room
```

---

## Arquitectura completa

```
Usuario en Campfire
      │ "@houston mi funnel no convierte"
      ▼
Campfire webhook
      │ POST /webhook/houston
      ▼
Node.js Bot Server
      │ 1. Responde 204 de inmediato
      │ 2. Lee ~/.hermes/skills/houston.md
      │ 3. Llama Claude API (Haiku)
      │ 4. POST reply → Campfire room
      ▼
Campfire muestra respuesta del bot
      │ "¿En qué parte del funnel...? A) B) C) D)"
      ▼
Usuario responde → ciclo se repite
```

---

## Modelos por bot

| Bot | Modelo | Por qué |
|-----|--------|---------|
| Houston | claude-haiku-4-5-20251001 | Soporte rápido, muchas interacciones |
| Dora | claude-haiku-4-5-20251001 | Orquestación ágil |
| Soulomon | claude-sonnet-4-6 | Estrategia profunda, necesita más capacidad |

---

## Actualizar un skill sin tocar el server

Los skills viven en `~/.hermes/skills/` en el servidor. Para actualizarlos:

```bash
# Editar el skill
nano ~/.hermes/skills/houston.md

# Reiniciar el server para que recargue
pm2 restart teamchat-bots

# Verificar que cargó la versión nueva
curl http://localhost:3001/up | python3 -m json.tool
```
