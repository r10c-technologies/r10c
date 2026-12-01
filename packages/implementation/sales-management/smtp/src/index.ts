/**
 * **sales-management**, written in **SMTP**: how sales-service mails a
 * vendor's customer their statement (ADR 0088 §9). The cell is the driver's
 * adapter and nothing else — it imports `nodemailer` and may import nothing
 * that renders, serves or stores (`tech:smtp`, ADR 0060).
 */
export * from './smtp-statement-mailer.js';
