#!/bin/bash
# ══════════════════════════════════════════════════════════════════
#  TeamChat Bots · Setup Script para VPS (Ubuntu 22.04)
#  Corre esto en el mismo VPS donde está Jitsi
# ══════════════════════════════════════════════════════════════════
set -e

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║   TeamChat Bots · Setup                  ║"
echo "╚══════════════════════════════════════════╝"
echo ""

# ── 1. Node.js 18 ──────────────────────────────────────────────────
if ! command -v node &> /dev/null; then
  echo "▸ Instalando Node.js 18..."
  curl -fsSL https://deb.nodesource.com/setup_18.x | sudo -E bash -
  sudo apt-get install -y nodejs
else
  echo "✅ Node.js $(node -v) ya instalado"
fi

# ── 2. PM2 (process manager) ───────────────────────────────────────
if ! command -v pm2 &> /dev/null; then
  echo "▸ Instalando PM2..."
  sudo npm install -g pm2
else
  echo "✅ PM2 ya instalado"
fi

# ── 3. Directorio del server ────────────────────────────────────────
BOT_DIR="$HOME/teamchat-bots"
echo "▸ Creando directorio $BOT_DIR..."
mkdir -p "$BOT_DIR"

# ── 4. Copiar archivos del server ───────────────────────────────────
# Asume que corres este script desde la carpeta donde está index.js
if [ -f "./index.js" ]; then
  cp ./index.js "$BOT_DIR/index.js"
  echo "✅ index.js copiado"
else
  echo "❌ ERROR: index.js no encontrado. Corre este script desde outputs/teamchat-bots/"
  exit 1
fi

# Copiar package.json si existe
if [ -f "./package.json" ]; then
  cp ./package.json "$BOT_DIR/package.json"
fi

# ── 5. Copiar skill files ────────────────────────────────────────────
echo "▸ Copiando skill files..."
mkdir -p "$HOME/.hermes/skills"
for skill in houston dora soulomon; do
  if [ -f "../hermes-skills/${skill}.md" ]; then
    cp "../hermes-skills/${skill}.md" "$HOME/.hermes/skills/${skill}.md"
    echo "  ✅ ${skill}.md copiado"
  else
    echo "  ⚠️  ${skill}.md no encontrado en ../hermes-skills/"
  fi
done

# ── 6. Instalar dependencias ─────────────────────────────────────────
cd "$BOT_DIR"
echo "▸ Instalando dependencias npm..."
# El server usa solo módulos built-in de Node, no hay npm deps
# Si en el futuro agregas express, aquí va el npm install
# npm install

# ── 7. Archivo .env ──────────────────────────────────────────────────
ENV_FILE="$BOT_DIR/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "▸ Creando .env template..."
  cat > "$ENV_FILE" << 'EOF'
# TeamChat Bots · Variables de entorno
# Edita este archivo con tus valores reales antes de arrancar el server

ANTHROPIC_API_KEY=sk-ant-XXXXXXXXXXXXXXXXXXXX
PORT=3001

# Models (opcional — estos son los defaults)
# MODEL_HOUSTON=claude-haiku-4-5-20251001
# MODEL_DORA=claude-haiku-4-5-20251001
# MODEL_SOULOMON=claude-sonnet-4-6

# Ruta a los skill files (opcional — default: ~/.hermes/skills/)
# HERMES_SKILLS_DIR=/root/.hermes/skills
EOF
  echo "⚠️  IMPORTANTE: Edita $ENV_FILE con tu ANTHROPIC_API_KEY antes de continuar"
  echo ""
  echo "  nano $ENV_FILE"
  echo ""
  read -p "Presiona Enter cuando hayas editado el .env..."
fi

# Cargar variables del .env
export $(grep -v '^#' "$ENV_FILE" | xargs)

# ── 8. Verificar ANTHROPIC_API_KEY ───────────────────────────────────
if [ -z "$ANTHROPIC_API_KEY" ] || [ "$ANTHROPIC_API_KEY" = "sk-ant-XXXXXXXXXXXXXXXXXXXX" ]; then
  echo "❌ ERROR: ANTHROPIC_API_KEY no configurada en $ENV_FILE"
  exit 1
fi
echo "✅ ANTHROPIC_API_KEY configurada"

# ── 9. Arrancar con PM2 ──────────────────────────────────────────────
echo "▸ Arrancando TeamChat Bots con PM2..."
pm2 delete teamchat-bots 2>/dev/null || true

pm2 start "$BOT_DIR/index.js" \
  --name "teamchat-bots" \
  --env-file "$ENV_FILE" \
  --log "$HOME/.pm2/logs/teamchat-bots.log" \
  --restart-delay 3000 \
  --max-restarts 10

pm2 save
pm2 startup 2>/dev/null || echo "(pm2 startup ya configurado)"

# ── 10. Test ─────────────────────────────────────────────────────────
echo ""
echo "▸ Verificando que el server responde..."
sleep 2
PORT_NUM=${PORT:-3001}
HEALTH=$(curl -s "http://localhost:${PORT_NUM}/up" 2>/dev/null || echo "ERROR")
if echo "$HEALTH" | grep -q '"status":"ok"'; then
  echo "✅ Server UP en puerto $PORT_NUM"
  echo ""
  echo "$HEALTH" | python3 -m json.tool 2>/dev/null || echo "$HEALTH"
else
  echo "⚠️  Server no responde. Revisa los logs:"
  echo "  pm2 logs teamchat-bots"
fi

# ── 11. Configurar nginx (si está instalado) ─────────────────────────
echo ""
echo "══════════════════════════════════════════════"
echo "  Configuración de Nginx (si aplica):"
echo "══════════════════════════════════════════════"
echo ""
echo "Si tienes nginx, agrega en /etc/nginx/sites-available/teamchat-bots:"
cat << NGINX
server {
    listen 80;
    server_name bots.teamchat.deseos.io;

    location / {
        proxy_pass http://localhost:${PORT_NUM};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_read_timeout 60s;
    }
}
NGINX

echo ""
echo "╔══════════════════════════════════════════╗"
echo "║  ✅ Setup completo                        ║"
echo "╠══════════════════════════════════════════╣"
echo "║  Endpoints disponibles:                   ║"
echo "║  GET  /up                                 ║"
echo "║  POST /webhook/houston                    ║"
echo "║  POST /webhook/dora                       ║"
echo "║  POST /webhook/soulomon                   ║"
echo "╠══════════════════════════════════════════╣"
echo "║  Comandos útiles:                         ║"
echo "║  pm2 logs teamchat-bots    (ver logs)     ║"
echo "║  pm2 restart teamchat-bots (reinicar)     ║"
echo "║  pm2 stop teamchat-bots    (detener)      ║"
echo "╚══════════════════════════════════════════╝"
echo ""
