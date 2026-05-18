#!/usr/bin/env node
import { makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import pino from "pino";
import path from "path";
import { mkdirSync, writeFileSync } from "fs";
import QRCode from "qrcode";

const args = process.argv.slice(2);
function getArg(name, defaultVal) {
  const idx = args.indexOf(`--${name}`);
  return idx !== -1 && args[idx + 1] ? args[idx + 1] : defaultVal;
}

const sessionDir = getArg("session", path.join(process.env.HOME || "~", ".hermes", "whatsapp", "session"));
const htmlPath = getArg("html", path.join(process.env.HOME || "~", ".hermes", "whatsapp", "pairing.html"));

function writeHtml(body) {
  mkdirSync(path.dirname(htmlPath), { recursive: true });
  writeFileSync(
    htmlPath,
    `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="refresh" content="4" />
  <title>Hermes WhatsApp QR</title>
  <style>
    :root { font-family: Raleway, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0a122a; background: #f7f7f7; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; }
    main { width: min(720px, calc(100vw - 32px)); background: #fff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 32px; box-shadow: 0 12px 28px rgba(10,18,42,.12); text-align: center; }
    h1 { margin: 0 0 8px; font-size: 28px; line-height: 1.1; }
    p { color: #636466; font-size: 16px; line-height: 1.5; }
    img { width: min(440px, 88vw); height: auto; image-rendering: pixelated; margin: 20px auto; display: block; }
    .ok { color: #21cc36; font-weight: 700; }
    .hint { color: #8b909a; font-size: 14px; }
  </style>
</head>
<body>${body}</body>
</html>`,
  );
}

async function start() {
  writeHtml(`<main><h1>Preparando QR do Hermes</h1><p>Aguarde alguns segundos...</p></main>`);
  const { state, saveCreds } = await useMultiFileAuthState(sessionDir);
  const { version } = await fetchLatestBaileysVersion();
  const sock = makeWASocket({
    version,
    auth: state,
    printQRInTerminal: false,
    logger: pino({ level: "silent" }),
    browser: ["Hermes", "Chrome", "1.0"],
  });

  sock.ev.on("creds.update", saveCreds);
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      const dataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 480, errorCorrectionLevel: "M" });
      writeHtml(`<main>
        <h1>Conectar Hermes ao WhatsApp</h1>
        <p>Abra o WhatsApp no celular: <strong>Configurações &gt; Dispositivos conectados &gt; Conectar dispositivo</strong>.</p>
        <img src="${dataUrl}" alt="QR code para conectar WhatsApp ao Hermes" />
        <p class="hint">Esta página atualiza sozinha se o QR expirar.</p>
      </main>`);
      console.log(htmlPath);
    }
    if (connection === "open") {
      writeHtml(`<main><h1 class="ok">WhatsApp conectado</h1><p>O Hermes já pode usar esta sessão.</p></main>`);
      process.exit(0);
    }
    if (connection === "close") {
      const reason = new Boom(lastDisconnect?.error)?.output?.statusCode;
      if (reason === DisconnectReason.loggedOut) process.exit(1);
    }
  });
}

start().catch((err) => {
  writeHtml(`<main><h1>Erro ao gerar QR</h1><p>${String(err?.message || err)}</p></main>`);
  console.error(err);
  process.exit(1);
});
