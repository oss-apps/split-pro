import { type SendMailOptions, type SentMessageInfo, createTransport } from 'nodemailer';
import EmailProvider from 'next-auth/providers/email';

import { env } from '~/env';
import { sendToDiscord } from '~/server/service-notification';
import { buildSignInEmail, sendInviteEmail, sendSignUpEmail } from '~/server/mailer';

jest.mock('~/env', () => ({
  env: {
    NODE_ENV: 'production',
    EMAIL_SERVER_HOST: 'smtp.example.com',
    EMAIL_SERVER_PORT: '587',
    EMAIL_SERVER_USER: 'user',
    EMAIL_SERVER_PASSWORD: 'pass',
    EMAIL_TLS_REJECT_UNAUTHORIZED: true,
    FROM_EMAIL: 'noreply@example.com',
    NEXTAUTH_URL: 'https://splitpro.example.com',
    ENABLE_SENDING_INVITES: true,
  },
}));

jest.mock('nodemailer', () => {
  const sendMail = jest.fn();
  const createTransportMock = jest.fn(() => ({ sendMail }));
  return {
    __esModule: true,
    mockSendMail: sendMail,
    createTransport: createTransportMock,
  };
});

jest.mock('~/server/service-notification', () => ({
  sendToDiscord: jest.fn(),
}));

const mockCreateTransport = jest.mocked(createTransport);
const { mockSendMail } = jest.requireMock<{
  mockSendMail: jest.Mock<Promise<SentMessageInfo>, [SendMailOptions]>;
}>('nodemailer');
const mockSendToDiscord = jest.mocked(sendToDiscord);

const mockSentMessageInfo = {
  messageId: 'test-message-id',
  envelope: { from: 'noreply@example.com', to: ['friend@example.com'] },
  accepted: ['friend@example.com'],
  rejected: [],
  pending: [],
  response: '250 OK',
};

describe('sendInviteEmail', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
    (env as { ENABLE_SENDING_INVITES: boolean }).ENABLE_SENDING_INVITES = true;
  });

  it('creates the SMTP transport with bounded timeouts', async () => {
    mockSendMail.mockResolvedValue(mockSentMessageInfo);

    await sendInviteEmail('friend@example.com', 'Alice');

    expect(mockCreateTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 30_000,
      }),
    );
  });

  describe('when the send succeeds', () => {
    it('resolves true when the email actually sends', async () => {
      mockSendMail.mockResolvedValue(mockSentMessageInfo);

      await expect(sendInviteEmail('friend@example.com', 'Alice')).resolves.toBe(true);
      expect(mockSendMail).toHaveBeenCalledTimes(1);
    });

    it('escapes HTML special characters in the inviter name', async () => {
      mockSendMail.mockResolvedValue(mockSentMessageInfo);

      await sendInviteEmail('friend@example.com', `A&B <C> "D" 'E'`);

      const sentHtml = mockSendMail.mock.calls[0]?.[0]?.html;
      expect(sentHtml).toEqual(
        expect.stringContaining('A&amp;B &lt;C&gt; &quot;D&quot; &#39;E&#39;'),
      );
      expect(sentHtml).not.toEqual(expect.stringContaining(`A&B <C> "D" 'E'`));
    });

    it('does not alter or double-escape a plain alphanumeric name', async () => {
      mockSendMail.mockResolvedValue(mockSentMessageInfo);

      await sendInviteEmail('friend@example.com', 'Alice Smith');

      const sentHtml = mockSendMail.mock.calls[0]?.[0]?.html;
      expect(sentHtml).toEqual(expect.stringContaining('Alice Smith'));
    });
  });

  describe('when the send fails', () => {
    it('resolves false when the SMTP transport fails', async () => {
      mockSendMail.mockRejectedValue(new Error('connect ECONNREFUSED'));

      await expect(sendInviteEmail('friend@example.com', 'Alice')).resolves.toBe(false);
      expect(mockSendToDiscord).toHaveBeenCalledTimes(1);
    });

    it('resolves false when reporting the SMTP failure to Discord also fails', async () => {
      mockSendMail.mockRejectedValue(new Error('connect ECONNREFUSED'));
      mockSendToDiscord.mockRejectedValue(new Error('Discord unavailable'));

      await expect(sendInviteEmail('friend@example.com', 'Alice')).resolves.toBe(false);
    });
  });

  describe('in development mode', () => {
    it('skips sending and resolves true', async () => {
      (env as { NODE_ENV: string }).NODE_ENV = 'development';

      await expect(sendInviteEmail('friend@example.com', 'Alice')).resolves.toBe(true);
      expect(mockCreateTransport).not.toHaveBeenCalled();
      expect(mockSendMail).not.toHaveBeenCalled();
    });
  });

  describe('when invites are disabled', () => {
    it('still throws', async () => {
      (env as { ENABLE_SENDING_INVITES: boolean }).ENABLE_SENDING_INVITES = false;

      await expect(sendInviteEmail('friend@example.com', 'Alice')).rejects.toThrow(
        'Sending invites is not enabled',
      );
    });
  });
});

describe('buildSignInEmail', () => {
  const code = '040046';
  const url = `https://splitpro.example.com/api/auth/callback/email?callbackUrl=https%3A%2F%2Fsplitpro.example.com&token=${code}&email=friend%40example.com`;

  // Apple does not document email code detection; this layout mirrors emails that get AutoFill.
  describe('Apple AutoFill layout (heuristic)', () => {
    it('labels the code as a "login code" in the subject', () => {
      expect(buildSignInEmail(url, code).subject).toBe('Your SplitPro login code');
    });

    it('puts the code alone on its own line in the plain-text part', () => {
      const { text } = buildSignInEmail(url, code);
      const lines = text.split('\n');

      expect(lines).toContain(code);
      expect(lines[lines.indexOf(code) - 2]).toBe('Your SplitPro login code:');
    });

    it('puts the code alone in its own element in the HTML part', () => {
      const { html } = buildSignInEmail(url, code);

      expect(html).toEqual(
        expect.stringContaining(`<p style="font-size:26px;font-weight:bold;">${code}</p>`),
      );
    });

    it('includes a hidden preheader repeating the labelled code', () => {
      const { html } = buildSignInEmail(url, code);

      expect(html).toMatch(/^<div style="display:none;[^"]*">Your login code: 040046<\/div>/);
    });
  });

  describe('content', () => {
    it('states the expiry derived from the code lifetime', () => {
      const { text, html } = buildSignInEmail(url, code);

      expect(text).toEqual(expect.stringContaining('expires in 10 minutes'));
      expect(html).toEqual(expect.stringContaining('expires in 10 minutes'));
    });

    it('still offers the magic link in both parts', () => {
      const { text, html } = buildSignInEmail(url, code);

      expect(text).toEqual(expect.stringContaining(`\n${url}\n`));
      expect(html).toEqual(expect.stringContaining('>Sign in to splitpro.example.com</a>'));
    });

    it('escapes the URL in the HTML href so query separators stay valid', () => {
      const { html } = buildSignInEmail(url, code);

      expect(html).toEqual(
        expect.stringContaining(
          'callbackUrl=https%3A%2F%2Fsplitpro.example.com&amp;token=040046&amp;email=',
        ),
      );
      expect(html).not.toEqual(expect.stringContaining('&token='));
    });

    it('escapes HTML special characters in the token', () => {
      const { html } = buildSignInEmail(url, '<b>');

      expect(html).not.toEqual(expect.stringContaining('<b>'));
      expect(html).toEqual(expect.stringContaining('&lt;b&gt;'));
    });
  });
});

describe('sendSignUpEmail', () => {
  const url = 'https://splitpro.example.com/api/auth/callback/email?token=123456';

  beforeEach(() => {
    jest.clearAllMocks();
    (env as { NODE_ENV: string }).NODE_ENV = 'production';
  });

  it('sends the AutoFill-friendly content built by buildSignInEmail', async () => {
    mockSendMail.mockResolvedValue(mockSentMessageInfo);

    await expect(sendSignUpEmail('friend@example.com', url, '123456')).resolves.toBe(true);

    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'friend@example.com',
        from: 'noreply@example.com',
        subject: 'Your SplitPro login code',
        text: expect.stringContaining('\n123456\n'),
        html: expect.stringContaining('>123456</p>'),
      }),
    );
  });
});

describe('NextAuth email provider Nodemailer compatibility', () => {
  it('uses Nodemailer createTransport and sendMail for verification requests', async () => {
    const server = {
      host: 'smtp.example.com',
      port: 587,
      auth: { user: 'user', pass: 'pass' },
    };
    const provider = EmailProvider({ from: 'noreply@example.com', server });
    provider.server = server;
    provider.from = 'noreply@example.com';
    mockSendMail.mockResolvedValue(mockSentMessageInfo);

    await provider.sendVerificationRequest({
      identifier: 'friend@example.com',
      url: 'https://splitpro.example.com/verify?token=test',
      expires: new Date('2030-01-01T00:00:00.000Z'),
      provider,
      token: 'test',
      theme: {},
    });

    expect(mockCreateTransport).toHaveBeenCalledWith(server);
    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'friend@example.com',
        from: 'noreply@example.com',
        subject: 'Sign in to splitpro.example.com',
      }),
    );
  });
});
