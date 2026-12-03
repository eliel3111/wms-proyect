import express from "express";
import { createHmac, timingSafeEqual } from "node:crypto";

const router = express.Router();

// Meta llama a GET para verificar que controlas el webhook.
router.get("/webhook", (req, res) => {
  const expectedToken = process.env.META_WEBHOOK_VERIFY_TOKEN;

  if (!expectedToken) {
    console.error("Falta META_WEBHOOK_VERIFY_TOKEN");
    return res.sendStatus(500);
  }

  const mode = req.query["hub.mode"];
  const receivedToken = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (
    mode === "subscribe" &&
    receivedToken === expectedToken &&
    typeof challenge === "string"
  ) {
    return res.status(200).type("text/plain").send(challenge);
  }

  return res.sendStatus(403);
});





router.post("/webhook", (req, res) => {
  const appSecret = process.env.META_APP_SECRET;

  if (!appSecret) return res.sendStatus(503);
  if (!Buffer.isBuffer(req.rawBody)) return res.sendStatus(400);

  const signature = req.get("X-Hub-Signature-256");

  if (!signature || !/^sha256=[a-f0-9]{64}$/i.test(signature)) {
    return res.sendStatus(403);
  }

  const expected = createHmac("sha256", appSecret)
    .update(req.rawBody)
    .digest();

  const received = Buffer.from(signature.slice(7), "hex");

  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    return res.sendStatus(403);
  }

  if (req.body?.object === "instagram") {
    for (const entry of req.body.entry ?? []) {
      console.info("Webhook de Instagram recibido", {
        accountId: entry.id,
        messages: entry.messaging?.length ?? 0,
      });
    }
  }

  return res.sendStatus(200);
});









export default router;