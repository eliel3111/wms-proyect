import express from "express";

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

export default router;