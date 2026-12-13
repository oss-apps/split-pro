import { type Transporter, createTransport } from 'nodemailer';

import { env } from '~/env';
import { escapeHtml } from '~/lib/utils';
import { VERIFICATION_CODE_MAX_AGE_SECONDS } from '~/lib/verificationCode';

import { sendToDiscord } from './service-notification';

// oxlint-disable-next-line init-declarations
let transporter: Transporter;

export const mailServerConfig = {
  host: env.EMAIL_SERVER_HOST,
  port: parseInt(env.EMAIL_SERVER_PORT ?? ''),
  auth: { user: env.EMAIL_SERVER_USER, pass: env.EMAIL_SERVER_PASSWORD },
  tls: {
    rejectUnauthorized: env.NODE_ENV !== 'development' ? env.EMAIL_TLS_REJECT_UNAUTHORIZED : false,
  },
};

const getTransporter = () => {
  if (transporter) {
    return transporter;
  }

  if (!mailServerConfig.host) {
    return undefined;
  }

  const transport = {
    ...mailServerConfig,
    secure: 465 === mailServerConfig.port,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  };

  transporter = createTransport(transport);
  return transporter;
};

/**
 * Builds the sign-in email. Apple does not document how Mail detects codes, so the layout is a
 * best-effort heuristic that mirrors emails that are offered for AutoFill (for example Cloudflare
 * Access and JetBrains Account login emails):
 * - a numeric code, introduced by the words "login code",
 * - the code alone on its own line (text part) / in its own element (HTML part),
 * - a hidden preheader repeating "Your login code: 123456" (HTML part).
 */
export const buildSignInEmail = (url: string, token: string) => {
  const { host } = new URL(url);
  const minutes = Math.round(VERIFICATION_CODE_MAX_AGE_SECONDS / 60);

  const subject = 'Your SplitPro login code';

  const text = [
    'Hey,',
    '',
    'Your SplitPro login code:',
    '',
    token,
    '',
    `This code expires in ${minutes} minutes or once it has been used.`,
    '',
    'Prefer not to use the code? Sign in with the link below instead:',
    url,
    '',
    "If you didn't request this email, you can safely ignore it.",
    '',
    'Thanks,',
    'SplitPro Team',
  ].join('\n');

  const html = [
    `<div style="display:none;max-height:0;overflow:hidden;opacity:0;">Your login code: ${escapeHtml(token)}</div>`,
    '<p>Hey,</p>',
    '<p>Your SplitPro login code:</p>',
    `<p style="font-size:26px;font-weight:bold;">${escapeHtml(token)}</p>`,
    `<p>This code expires in ${minutes} minutes or once it has been used.</p>`,
    `<p>Prefer not to use the code? <a href="${escapeHtml(url)}">Sign in to ${escapeHtml(host)}</a> instead.</p>`,
    "<p>If you didn't request this email, you can safely ignore it.</p>",
    '<p>Thanks,<br/>SplitPro Team</p>',
  ].join('');

  return { subject, text, html };
};

export async function sendSignUpEmail(email: string, url: string, token: string) {
  console.log(env.NODE_ENV);

  if ('development' === env.NODE_ENV) {
    console.log('Sign in link : ', email, url, token);
    return true;
  }

  const { subject, text, html } = buildSignInEmail(url, token);

  return await sendMail(email, subject, text, html);
}

export async function sendInviteEmail(email: string, name: string) {
  if (!env.ENABLE_SENDING_INVITES) {
    throw new Error('Sending invites is not enabled');
  }

  const { host } = new URL(env.NEXTAUTH_URL);

  if ('development' === env.NODE_ENV) {
    console.log('Sending invite email', email, name);
    return true;
  }

  const subject = 'Invitation to SplitPro';
  const text = `Hey,\n\nYou have been invited to SplitPro by ${name}. It's a completely open source free alternative to splitwise. You can sign in to SplitPro by clicking the below URL:\n${env.NEXTAUTH_URL}\n\nThanks,\nSplitPro Team`;
  const html = `<p>Hey,</p> <p>You have been invited to SplitPro by ${escapeHtml(name)}. It's a completely open source free alternative to splitwise. You can sign in to SplitPro by clicking the below URL:</p><p><a href="${env.NEXTAUTH_URL}">Sign in to ${host}</a></p><br><p>Thanks,<br/>SplitPro Team</p>`;

  return await sendMail(email, subject, text, html);
}

export async function sendFeedbackEmail(
  feedback: string,
  user: { name?: string | null; email?: string | null },
) {
  console.log('Received feedback from: ', user.email, 'Feedback: ', feedback);

  if (!env.FEEDBACK_EMAIL) {
    return;
  }

  const subject = `Feedback received on SplitPro from ${user.name}`;
  const text = `Feedback created by ${user.name} :\n\nFeedback: ${feedback}\n\nemail: ${user.email}`;

  await sendMail(env.FEEDBACK_EMAIL, subject, text, text, user.email ?? undefined);
}

async function sendMail(
  email: string,
  subject: string,
  text: string,
  html: string,
  replyTo?: string,
) {
  const mailTransporter = getTransporter();
  try {
    if (mailTransporter) {
      await mailTransporter.sendMail({
        to: email,
        from: env.FROM_EMAIL,
        subject,
        text,
        html,
        replyTo,
      });

      console.log('Email sent');
      return true;
    } else {
      console.log('SMTP server not configured, so skipping');
    }
  } catch (error) {
    console.log('Error sending email', error);
    await Promise.resolve(
      sendToDiscord(
        `Error sending email: ${
          error instanceof Error
            ? `error.message: ${error.message}\nerror.stack: ${error.stack}`
            : 'Unknown error'
        }`,
      ),
    ).catch((notificationError: unknown) => {
      console.error('Failed to report email error to Discord', notificationError);
    });
  }

  return false;
}
