import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mailMocks = vi.hoisted(() => ({
  createTransport: vi.fn(),
  createJsonTransport: undefined,
  messages: [],
}));

vi.mock("nodemailer", async (importOriginal) => {
  const actual = await importOriginal();
  mailMocks.createJsonTransport = actual.default.createTransport;
  return {
    ...actual,
    default: {
      ...actual.default,
      createTransport: mailMocks.createTransport,
    },
  };
});

import {
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "./email.utils.js";

describe("authentication email helpers", () => {
  const originalEnv = {
    EMAIL_HOST: process.env.EMAIL_HOST,
    EMAIL_PORT: process.env.EMAIL_PORT,
    EMAIL_USER: process.env.EMAIL_USER,
    EMAIL_PASS: process.env.EMAIL_PASS,
    EMAIL_FROM: process.env.EMAIL_FROM,
    CLIENT_URL: process.env.CLIENT_URL,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mailMocks.messages.length = 0;
    mailMocks.createTransport.mockImplementation(() => {
      const actualTransport = mailMocks.createJsonTransport({
        jsonTransport: true,
      });
      return {
        ...actualTransport,
        sendMail: async (...args) => {
          const info = await actualTransport.sendMail(...args);
          mailMocks.messages.push(JSON.parse(info.message.toString()));
          return info;
        },
      };
    });

    process.env.EMAIL_HOST = "smtp.example.test";
    process.env.EMAIL_PORT = "587";
    process.env.EMAIL_USER = "sender@example.test";
    process.env.EMAIL_PASS = "test-password";
    process.env.EMAIL_FROM = "SplitLog <sender@example.test>";
    process.env.CLIENT_URL = "https://splitlog.example.test";
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(originalEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  it("sends a verification email with the recipient, subject, and link", async () => {
    await expect(
      sendVerificationEmail("new-user@example.test", "verify-token"),
    ).resolves.toBeUndefined();

    expect(mailMocks.createTransport).toHaveBeenCalledWith({
      host: "smtp.example.test",
      port: 587,
      secure: false,
      family: 4,
      auth: {
        user: "sender@example.test",
        pass: "test-password",
      },
    });

    const message = mailMocks.messages[0];
    expect(message.to).toEqual([
      { address: "new-user@example.test", name: "" },
    ]);
    expect(message.subject).toBe("Verify your SplitLog account");
    expect(message.text).toContain(
      "https://splitlog.example.test/verify-email?token=verify-token",
    );
    expect(message.html).toContain(
      "https://splitlog.example.test/verify-email?token=verify-token",
    );
  });

  it("sends a password-reset email with the recipient, subject, and link", async () => {
    await expect(
      sendPasswordResetEmail("user@example.test", "reset-token"),
    ).resolves.toBeUndefined();

    const message = mailMocks.messages[0];
    expect(message.to).toEqual([{ address: "user@example.test", name: "" }]);
    expect(message.subject).toBe("Reset your SplitLog password");
    expect(message.text).toContain(
      "https://splitlog.example.test/reset-password?token=reset-token",
    );
    expect(message.html).toContain(
      "https://splitlog.example.test/reset-password?token=reset-token",
    );
  });
});
