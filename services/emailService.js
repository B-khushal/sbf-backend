const nodemailer = require("nodemailer");
const EmailLog = require("../models/EmailLog");
const { normalizeEmail, fixEmailTypo } = require("../utils/emailNormalizer");

let transporter = null;
let activeTransporterPort = null;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const isAuthSmtpError = (error) => {
  if (!error) return false;
  const code = Number(error.responseCode || 0);
  const msg = String(error.message || "") + " " + String(error.response || "");
  return (
    code === 534 ||
    code === 535 ||
    error.code === "EAUTH" ||
    /534[- ]5\.7\.9|535[- ]5\.7\.8|WebLoginRequired|Invalid login|Username and Password not accepted|Application-specific password required/i.test(msg)
  );
};

const isRetryableSmtpError = (error) => {
  if (!error || isAuthSmtpError(error)) return false;
  const code = Number(error.responseCode || 0);
  const msg = String(error.message || "") + " " + String(error.response || "");
  if (code >= 400 && code < 500) return true;
  if (
    ["ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "ENOTFOUND", "EHOSTUNREACH", "ESOCKET", "EPROTOCOL", "ECONNECTION", "EPIPE"].includes(
      error.code
    )
  ) {
    return true;
  }
  return /421[- ]|4\.4\.5|4\.7\.|450[- ]|451[- ]|452[- ]|server busy|try again later|invalid greeting|greeting never received|temporarily|rate limit|too many|timeout|connection closed|socket close|connect/i.test(
    msg
  );
};

const createSmtpTransport = ({ host, port, secure, user, pass, pool = true }) =>
  nodemailer.createTransport({
    host,
    port,
    secure,
    pool,
    ...(pool
      ? {
          maxConnections: 3,
          maxMessages: 50,
          rateDelta: 1000,
          rateLimit: 3,
        }
      : {}),
    connectionTimeout: 15000,
    greetingTimeout: 15000,
    socketTimeout: 30000,
    tls: {
      minVersion: "TLSv1.2",
    },
    auth: {
      user,
      pass,
    },
  });

const resetTransporter = () => {
  if (transporter) {
    try {
      if (typeof transporter.close === "function") {
        transporter.close();
      }
    } catch (_) {}
    transporter = null;
    activeTransporterPort = null;
  }
};

const getTransporter = () => {
  if (!transporter) {
    const host = process.env.SMTP_HOST || "smtp.gmail.com";
    const port = parseInt(process.env.SMTP_PORT || "587", 10);
    const secure = process.env.SMTP_SECURE === "true" || port === 465;
    const user = process.env.SMTP_USER || "2006sbf@gmail.com";
    const pass = process.env.SMTP_PASS || process.env.EMAIL_PASS || "";

    console.log(`[SMTP Transporter Creation] 🛠️ Initializing pooled Nodemailer SMTP transporter...`);
    console.log(`[SMTP Transporter Creation] Configuration: Host=${host}, Port=${port}, Secure=${secure}, User=${user}`);

    try {
      transporter = createSmtpTransport({ host, port, secure, user, pass, pool: true });
      activeTransporterPort = port;
      console.log(`[SMTP Transporter Creation] ✅ Pooled Nodemailer SMTP transporter successfully created`);
    } catch (err) {
      console.error(`[SMTP Transporter Creation] ❌ Failed to create SMTP transporter:`, err);
      console.error(err.stack);
      throw err;
    }
  }
  return transporter;
};

/**
 * Send an email using the centralized email service.
 * @param {Object} options
 * @param {string} options.to - Recipient email
 * @param {string} options.subject - Email subject
 * @param {string} options.html - HTML content
 * @param {string} options.text - Text fallback content
 * @param {string} options.type - Email type (e.g. 'order_confirmation', 'delivery_confirmation', 'review_request', 'contact_form')
 * @param {string} [options.cc] - Optional CC email
 * @param {string} [options.replyTo] - Optional Reply-To email
 * @param {Array} [options.attachments] - Optional attachments array
 * @param {string} [options.fromOverride] - Override sender address (e.g. for contact form submission)
 * @param {string} [options.fromNameOverride] - Override sender name (e.g. "Spring Blossoms Florist Billing")
 */
const sendEmail = async ({
  to,
  subject,
  html,
  text,
  type,
  cc,
  replyTo,
  attachments,
  fromOverride,
  fromNameOverride,
}) => {
  // Automatically fix typos like gmail.con -> gmail.com in recipient addresses
  if (Array.isArray(to)) {
    to = to.map(normalizeEmail);
  } else if (typeof to === 'string') {
    to = fixEmailTypo(to);
  }

  if (Array.isArray(cc)) {
    cc = cc.map(normalizeEmail);
  } else if (typeof cc === 'string') {
    cc = fixEmailTypo(cc);
  }

  if (typeof replyTo === 'string') {
    replyTo = fixEmailTypo(replyTo);
  }

  const isValidEmail = (em) => {
    if (!em || typeof em !== 'string') return false;
    const clean = em.trim();
    if (['n/a', 'na', 'null', 'undefined', 'none', ''].includes(clean.toLowerCase())) return false;
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean);
  };

  const recipientToCheck = Array.isArray(to) ? to[0] : to;
  if (!isValidEmail(recipientToCheck)) {
    console.error(`[Email Service] ❌ Aborting sendEmail: Recipient email address "${to}" is invalid or a placeholder. Subject: "${subject}"`);
    return {
      success: false,
      error: `Invalid recipient address: "${to}"`
    };
  }

  console.log(`\n[Email Service] 📤 getTransporter() called to retrieve SMTP transporter`);
  const activeTransporter = getTransporter();
  
  // Resolve correct From address based on email type
  let fromAddress = "";
  let fromName = fromNameOverride || "Spring Blossoms Florist";
  const emailFromEnv = process.env.EMAIL_FROM;

  if (fromOverride) {
    fromAddress = fromOverride;
  } else {
    switch (type) {
      case "order_confirmation":
      case "order_cancelled":
      case "invoice":
      case "payment_success":
      case "payment_failure":
      case "refund_notification":
        fromAddress = process.env.MAIL_FROM_ORDER || emailFromEnv || "orderconfirmation@sbflorist.in";
        if (type === "invoice") {
          fromName = fromNameOverride || "Spring Blossoms Florist Billing";
        }
        break;
      case "delivery_assigned":
      case "out_for_delivery":
      case "delivered":
      case "delivery_delay":
      case "delivery_reschedule":
        fromAddress = process.env.MAIL_FROM_DELIVERY || emailFromEnv || "deliveryconfirmation@sbflorist.in";
        fromName = fromNameOverride || "Spring Blossoms Delivery";
        break;
      case "review_request":
      case "review_reminder":
        fromAddress = process.env.MAIL_FROM_REVIEW || emailFromEnv || "review@sbflorist.in";
        fromName = fromNameOverride || "Spring Blossoms Reviews";
        break;
      case "contact_form_reply":
      case "contact_form_enquiry":
        fromAddress = process.env.MAIL_FROM_CONTACT || emailFromEnv || "contact@sbflorist.in";
        fromName = fromNameOverride || "Spring Blossoms Support";
        break;
      default:
        fromAddress = process.env.MAIL_FROM_CONTACT || emailFromEnv || "contact@sbflorist.in";
        break;
    }
  }

  const from = {
    name: fromName,
    address: fromAddress,
  };

  const mailOptions = {
    from,
    to,
    subject,
    html,
    text,
    attachments,
  };

  if (cc) mailOptions.cc = cc;
  if (replyTo) mailOptions.replyTo = replyTo;

  console.log(`[Email Service] 📧 Send Attempt details: Type="${type}", To="${to}", Subject="${subject}", CC="${cc || 'none'}"`);
  console.log(`[Email Service] Sender Address Resolved: "${from.name} <${from.address}>"`);
  if (attachments && attachments.length > 0) {
    console.log(`[Email Service] Attachments: ${attachments.length} file(s) present`);
    attachments.forEach((att, idx) => {
      console.log(`[Email Service]   Attachment #${idx + 1}: filename="${att.filename}", contentType="${att.contentType}", size=${att.content ? att.content.length : 0} bytes`);
    });
  }

  let status = "failed";
  let smtpResponse = "";
  let errorMessage = "";
  let messageId = "";
  let lastError = null;

  const host = process.env.SMTP_HOST || "smtp.gmail.com";
  const primaryPort = parseInt(process.env.SMTP_PORT || "587", 10);
  const altPort = primaryPort === 587 ? 465 : 587;
  const user = process.env.SMTP_USER || "2006sbf@gmail.com";
  const pass = process.env.SMTP_PASS || process.env.EMAIL_PASS || "";

  // Retry schedule: pooled primary -> alt port (1.2s) -> fresh primary (2.5s) -> fresh alt port (4.5s)
  const attempts = [
    { label: `pooled:${activeTransporterPort || primaryPort}`, usePooled: true, port: activeTransporterPort || primaryPort, delayMs: 0 },
    { label: `failover:${altPort}`, usePooled: false, port: altPort, delayMs: 1200 },
    { label: `retry:${primaryPort}`, usePooled: false, port: primaryPort, delayMs: 2500 },
    { label: `retry:${altPort}`, usePooled: false, port: altPort, delayMs: 4500 },
  ];

  try {
    for (let i = 0; i < attempts.length; i++) {
      const attempt = attempts[i];
      if (attempt.delayMs > 0) {
        const jitter = Math.floor(Math.random() * 400);
        await sleep(attempt.delayMs + jitter);
      }

      let currentTransport = null;
      let isEphemeral = false;

      try {
        if (attempt.usePooled) {
          currentTransport = activeTransporter;
        } else {
          currentTransport = createSmtpTransport({
            host,
            port: attempt.port,
            secure: attempt.port === 465,
            user,
            pass,
            pool: false,
          });
          isEphemeral = true;
        }

        console.log(`[Email Service] ⚡ Attempt ${i + 1}/${attempts.length} (${attempt.label}) calling sendMail...`);
        const result = await currentTransport.sendMail(mailOptions);
        status = "success";
        smtpResponse = result.response || `Sent successfully via ${attempt.label}`;
        messageId = result.messageId || "";

        // If alternate port succeeded, switch cached pool to that port for subsequent emails
        if (!attempt.usePooled && attempt.port !== activeTransporterPort) {
          resetTransporter();
          transporter = createSmtpTransport({
            host,
            port: attempt.port,
            secure: attempt.port === 465,
            user,
            pass,
            pool: true,
          });
          activeTransporterPort = attempt.port;
        }

        console.log(`[Email Service] ✅ Email Sent Successfully (${attempt.label})! Message ID="${messageId}", Response="${smtpResponse}"`);
        return {
          success: true,
          messageId,
          response: smtpResponse,
        };
      } catch (err) {
        lastError = err;
        console.warn(`[Email Service] ⚠️ Attempt ${i + 1}/${attempts.length} (${attempt.label}) failed: ${err.message}`);

        if (attempt.usePooled) {
          resetTransporter();
        }

        if (!isRetryableSmtpError(err)) {
          console.error(`[Email Service] 🛑 Non-retryable SMTP error (${err.responseCode || err.code || 'unknown'}), stopping retries.`);
          break;
        }
      } finally {
        if (isEphemeral && currentTransport && typeof currentTransport.close === "function") {
          try {
            currentTransport.close();
          } catch (_) {}
        }
      }
    }

    status = "failed";
    errorMessage = lastError?.message || "Unknown SMTP error";
    console.error(`[Email Service] ❌ All SMTP attempts failed for To="${to}":`, lastError);
    return {
      success: false,
      error: errorMessage,
      retryable: isRetryableSmtpError(lastError),
      authError: isAuthSmtpError(lastError),
    };
  } finally {
    // Log the email to database
    try {
      await EmailLog.create({
        sender: `${from.name} <${from.address}>`,
        recipient: Array.isArray(to) ? to.join(", ") : to,
        subject,
        type,
        emailType: type,
        status,
        smtpResponse,
        error: errorMessage || null,
        errorMessage,
        timestamp: new Date(),
        metadata: {
          messageId,
          cc,
          replyTo,
          smtpResponse,
          hasAttachments: !!(attachments && attachments.length),
        },
      });
    } catch (logError) {
      console.error("Failed to log outgoing email:", logError);
    }
  }
};

module.exports = {
  sendEmail,
  getTransporter,
  resetTransporter,
  isRetryableSmtpError,
  isAuthSmtpError,
};
