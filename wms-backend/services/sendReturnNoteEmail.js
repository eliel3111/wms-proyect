import sgMail from "@sendgrid/mail";
import db from "../db.js";

const FROM_EMAIL = "no-reply@sidialwms.com";
const PROCESS_TYPE = "RETURN_NOTE";
const SEND_BATCH_SIZE = 500;

const escapeHtml = value =>
  String(value ?? "").replace(
    /[&<>"']/g,
    char => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[char]
  );

export function buildReturnNoteEmailHtml(
  note,
  lines = []
) {
  const code = `ND-${note.id}`;

  const documentLabel =
    `${note.document_type} ` +
    `${note.erp_document_number ?? note.erp_document_id ?? "-"}`;

  const filename =
    `nota_devolucion_${code}.pdf`;

  const date = new Intl.DateTimeFormat(
    "es-DO",
    {
      timeZone: "America/Santo_Domingo",
      day: "2-digit",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit"
    }
  ).format(new Date(note.created_at));

  const total = lines.reduce(
    (sum, line) =>
      sum + Number(line.note_quantity || 0),
    0
  );

  const quantityLabel =
    new Intl.NumberFormat("es-DO", {
      maximumFractionDigits: 4
    }).format(total);

  const row = (label, value) => `
    <tr>
      <td
        style="
          padding:10px 0;
          border-bottom:1px solid #e9edf2;
          color:#697586;
          font-size:13px;
          vertical-align:top;
          width:140px;
        "
      >
        ${label}
      </td>

      <td
        style="
          padding:10px 0;
          border-bottom:1px solid #e9edf2;
          color:#17212f;
          font-size:13px;
          font-weight:bold;
          vertical-align:top;
          word-break:break-word;
        "
      >
        ${escapeHtml(value || "-")}
      </td>
    </tr>
  `;

  return `
    <!doctype html>

    <html lang="es">
      <head>
        <meta charset="utf-8">
        <meta
          name="viewport"
          content="width=device-width,initial-scale=1"
        >
      </head>

      <body
        style="
          margin:0;
          padding:0;
          background-color:#f3f5f8;
          font-family:Arial,Helvetica,sans-serif;
          color:#17212f;
        "
      >
        <div
          style="
            display:none;
            font-size:1px;
            color:#f3f5f8;
            line-height:1px;
            max-height:0;
            max-width:0;
            opacity:0;
            overflow:hidden;
          "
        >
          Nota ${escapeHtml(code)} generada para
          ${escapeHtml(documentLabel)}.
          El PDF está adjunto.
        </div>

        <table
          role="presentation"
          cellpadding="0"
          cellspacing="0"
          border="0"
          width="100%"
          bgcolor="#f3f5f8"
          style="
            border-collapse:collapse;
            background-color:#f3f5f8;
          "
        >
          <tr>
            <td
              align="center"
              style="padding:30px 12px;"
            >
              <table
                role="presentation"
                cellpadding="0"
                cellspacing="0"
                border="0"
                width="600"
                style="
                  width:100%;
                  max-width:600px;
                  border-collapse:collapse;
                  background-color:#ffffff;
                "
              >
                <tr>
                  <td
                    bgcolor="#17212f"
                    style="
                      background-color:#17212f;
                      padding:22px 30px;
                      border-bottom:4px solid #eab308;
                    "
                  >
                    <span
                      style="
                        color:#ffffff;
                        font-size:18px;
                        font-weight:bold;
                        letter-spacing:1px;
                      "
                    >
                      SIDIAL
                      <span style="color:#facc15;">
                        WMS
                      </span>
                    </span>
                  </td>
                </tr>

                <tr>
                  <td style="padding:34px 30px 18px;">
                    <p
                      style="
                        margin:0 0 12px;
                        color:#8b6a05;
                        font-size:11px;
                        font-weight:bold;
                        letter-spacing:2px;
                      "
                    >
                      DEVOLUCIÓN REGISTRADA
                    </p>

                    <h1
                      style="
                        margin:0 0 12px;
                        color:#17212f;
                        font-size:28px;
                        line-height:34px;
                        font-weight:bold;
                      "
                    >
                      Nota de devolución
                    </h1>

                    <p
                      style="
                        margin:0;
                        color:#4a5565;
                        font-size:15px;
                        line-height:24px;
                      "
                    >
                      Se generó la nota
                      <strong style="color:#17212f;">
                        ${escapeHtml(code)}
                      </strong>.
                      Encontrarás el documento PDF
                      adjunto a este correo.
                    </p>
                  </td>
                </tr>

                <tr>
                  <td style="padding:8px 30px 26px;">
                    <table
                      role="presentation"
                      cellpadding="0"
                      cellspacing="0"
                      border="0"
                      width="100%"
                      style="
                        border-collapse:collapse;
                        background-color:#fff8df;
                      "
                    >
                      <tr>
                        <td
                          style="
                            padding:18px 20px;
                            border-left:4px solid #eab308;
                          "
                        >
                          <span
                            style="
                              color:#6d560e;
                              font-size:12px;
                              font-weight:bold;
                              letter-spacing:1px;
                            "
                          >
                            NÚMERO DE NOTA
                          </span>

                          <br>

                          <span
                            style="
                              color:#17212f;
                              font-size:24px;
                              line-height:34px;
                              font-weight:bold;
                            "
                          >
                            ${escapeHtml(code)}
                          </span>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <tr>
                  <td style="padding:0 30px 24px;">
                    <p
                      style="
                        margin:0 0 10px;
                        color:#17212f;
                        font-size:14px;
                        font-weight:bold;
                      "
                    >
                      Resumen de la operación
                    </p>

                    <table
                      role="presentation"
                      cellpadding="0"
                      cellspacing="0"
                      border="0"
                      width="100%"
                      style="border-collapse:collapse;"
                    >
                      ${row("Documento", documentLabel)}
                      ${row("Cliente", note.customer_name)}
                      ${row("Ubicación", note.location_name)}
                      ${row("Fecha", date)}

                      ${
                        lines.length
                          ? row(
                              "Productos",
                              String(lines.length)
                            )
                          : ""
                      }

                      ${
                        lines.length
                          ? row(
                              "Unidades",
                              quantityLabel
                            )
                          : ""
                      }
                    </table>
                  </td>
                </tr>

                <tr>
                  <td style="padding:0 30px 34px;">
                    <table
                      role="presentation"
                      cellpadding="0"
                      cellspacing="0"
                      border="0"
                      width="100%"
                      style="
                        border-collapse:collapse;
                        background-color:#f5f7fa;
                      "
                    >
                      <tr>
                        <td
                          width="58"
                          align="center"
                          style="
                            width:58px;
                            padding:16px 0 16px 12px;
                            vertical-align:middle;
                          "
                        >
                          <span
                            style="
                              display:inline-block;
                              padding:8px 6px;
                              background-color:#bd2b2b;
                              color:#ffffff;
                              font-size:11px;
                              font-weight:bold;
                            "
                          >
                            PDF
                          </span>
                        </td>

                        <td
                          style="
                            padding:16px 12px;
                            vertical-align:middle;
                            word-break:break-word;
                          "
                        >
                          <strong
                            style="
                              color:#17212f;
                              font-size:14px;
                            "
                          >
                            ${escapeHtml(filename)}
                          </strong>

                          <br>

                          <span
                            style="
                              color:#697586;
                              font-size:12px;
                            "
                          >
                            Archivo adjunto a este mensaje
                          </span>
                        </td>
                      </tr>
                    </table>
                  </td>
                </tr>

                <tr>
                  <td
                    bgcolor="#edf1f5"
                    style="
                      padding:19px 30px;
                      background-color:#edf1f5;
                      color:#697586;
                      font-size:12px;
                      line-height:18px;
                    "
                  >
                    Mensaje automático de Sidial WMS.
                    Esta nota registra una devolución
                    interna; el PDF adjunto no es una
                    nota de crédito fiscal.
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;
}

export async function sendReturnNoteEmail({
  pdfBuffer,
  note,
  lines = []
}) {
  if (!process.env.SENDGRID_API_KEY) {
    throw new Error(
      "Falta SENDGRID_API_KEY."
    );
  }

  if (!note?.id) {
    throw new Error(
      "La nota de devolución no tiene ID."
    );
  }

  const buffer =
    Buffer.isBuffer(pdfBuffer)
      ? pdfBuffer
      : Buffer.from(
          pdfBuffer?.data ??
          pdfBuffer ??
          []
        );

  if (
    !buffer.length ||
    buffer.subarray(0, 5).toString() !==
      "%PDF-"
  ) {
    throw new Error(
      "El PDF de la nota de devolución no es válido."
    );
  }

  const recipientResult = await db.query(
    `
      SELECT email
      FROM notification_email_recipients
      WHERE process_type = $1
        AND is_active = TRUE
      ORDER BY id
    `,
    [PROCESS_TYPE]
  );

  const recipients = [
    ...new Set(
      recipientResult.rows
        .map(row =>
          String(row.email ?? "")
            .trim()
            .toLowerCase()
        )
        .filter(Boolean)
    )
  ];

  if (!recipients.length) {
    throw new Error(
      `No hay correos activos para el proceso ${PROCESS_TYPE}.`
    );
  }

  sgMail.setApiKey(
    process.env.SENDGRID_API_KEY
  );

  const code = `ND-${note.id}`;

  const documentLabel =
    `${note.document_type} ` +
    `${note.erp_document_number ?? note.erp_document_id}`;

  const message = {
    from: {
      email: FROM_EMAIL,
      name: "Sidial WMS"
    },

    subject:
      `Nota de devolución ${code} - ${documentLabel}`,

    text:
      `Se generó la nota de devolución ${code} ` +
      `para ${documentLabel}. El PDF se encuentra adjunto.`,

    html:
      buildReturnNoteEmailHtml(
        note,
        lines
      ),

    attachments: [
      {
        content:
          buffer.toString("base64"),

        filename:
          `nota_devolucion_${code}.pdf`,

        type:
          "application/pdf",

        disposition:
          "attachment"
      }
    ]
  };

  let sent = 0;

  for (
    let offset = 0;
    offset < recipients.length;
    offset += SEND_BATCH_SIZE
  ) {
    const batch = recipients.slice(
      offset,
      offset + SEND_BATCH_SIZE
    );

    try {
      await sgMail.sendMultiple({
        ...message,
        to: batch
      });

      sent += batch.length;
    } catch (error) {
      console.error(
        "❌ Error enviando nota de devolución:",
        {
          note_id: note.id,
          sent_before_error: sent,
          batch_size: batch.length,
          error:
            error.response?.body ??
            error
        }
      );

      throw new Error(
        `Falló el envío de la nota ${code}. ` +
        `${sent} de ${recipients.length} destinatarios ` +
        "fueron aceptados antes del error. " +
        "Comprueba SendGrid antes de reintentar " +
        "para evitar duplicados."
      );
    }
  }

  console.log(
    "📧 Nota de devolución enviada:",
    {
      note_id: note.id,
      process_type: PROCESS_TYPE,
      recipient_count: sent
    }
  );

  return {
    to: recipients,
    note_id: note.id,
    recipient_count: sent
  };
}