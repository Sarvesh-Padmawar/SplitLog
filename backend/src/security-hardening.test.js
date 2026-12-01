import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import jwt from "jsonwebtoken";
import request from "supertest";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const originalEnv = {
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
  COOKIE_SAME_SITE: process.env.COOKIE_SAME_SITE,
  JWT_SECRET: process.env.JWT_SECRET,
  NODE_ENV: process.env.NODE_ENV,
};

const mocks = vi.hoisted(() => ({
  userFindById: vi.fn(),
  userFindOne: vi.fn(),
}));

vi.mock("./models/User.model.js", () => ({
  default: {
    findById: mocks.userFindById,
    findOne: mocks.userFindOne,
  },
}));

process.env.NODE_ENV = "test";
process.env.JWT_SECRET = "security-test-secret";
process.env.ALLOWED_ORIGINS =
  "https://app.example.test, https://admin.example.test";

const { getAllowedOrigins } = await import("./config/allowedOrigins.js");
const { default: app } = await import("./app.js");
const { generateToken } = await import("./modules/auth/auth.utils.js");
const { logoutUser } = await import("./modules/auth/auth.controller.js");

const allowedOrigin = "https://app.example.test";
const secondAllowedOrigin = "https://admin.example.test";
const userId = "64a000000000000000000001";
const validJwt = jwt.sign({ userId }, process.env.JWT_SECRET);
const backendDirectory = fileURLToPath(new URL("../", import.meta.url));

const restoreEnv = (name, value) => {
  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
};

afterAll(() => {
  restoreEnv("ALLOWED_ORIGINS", originalEnv.ALLOWED_ORIGINS);
  restoreEnv("COOKIE_SAME_SITE", originalEnv.COOKIE_SAME_SITE);
  restoreEnv("JWT_SECRET", originalEnv.JWT_SECRET);
  restoreEnv("NODE_ENV", originalEnv.NODE_ENV);
});

afterEach(() => {
  process.env.NODE_ENV = "test";
  delete process.env.COOKIE_SAME_SITE;
  process.env.JWT_SECRET = "security-test-secret";
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.userFindOne.mockResolvedValue(null);
  mocks.userFindById.mockReturnValue({
    select: vi.fn().mockResolvedValue(null),
  });
});

describe("browser-facing security", () => {
  it("allows configured origins with credentials and omits CORS headers for others", async () => {
    const allowed = await request(app)
      .get("/api/unknown")
      .set("Origin", secondAllowedOrigin);
    expect(allowed.headers["access-control-allow-origin"]).toBe(
      secondAllowedOrigin,
    );
    expect(allowed.headers["access-control-allow-credentials"]).toBe("true");

    const denied = await request(app)
      .get("/api/unknown")
      .set("Origin", "https://attacker.example.test");
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
    expect(denied.headers["access-control-allow-credentials"]).toBeUndefined();
  });

  it("answers preflight only with CORS headers for configured origins", async () => {
    const allowed = await request(app)
      .options("/api/auth/loginUser")
      .set("Origin", allowedOrigin)
      .set("Access-Control-Request-Method", "POST")
      .set("Access-Control-Request-Headers", "content-type");
    expect(allowed.status).toBe(204);
    expect(allowed.headers["access-control-allow-origin"]).toBe(allowedOrigin);
    expect(allowed.headers["access-control-allow-methods"]).toContain("POST");

    const denied = await request(app)
      .options("/api/auth/loginUser")
      .set("Origin", "https://attacker.example.test")
      .set("Access-Control-Request-Method", "POST");
    expect(denied.status).toBe(204);
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it.each(["post", "put", "patch", "delete"])(
    "rejects cookie requests with missing Origin for %s",
    async (method) => {
      const response = await request(app)[method]("/api/auth/logoutUser").set(
        "Cookie",
        `jwt=${validJwt}`,
      );
      expect(response.status).toBe(403);
    },
  );

  it.each(["post", "put", "patch", "delete"])(
    "rejects cookie requests with an untrusted Origin for %s",
    async (method) => {
      const response = await request(app)
        [method]("/api/auth/logoutUser")
        .set("Cookie", `jwt=${validJwt}`)
        .set("Origin", "https://attacker.example.test");
      expect(response.status).toBe(403);
    },
  );

  it("allows unsafe cookie requests from a configured Origin", async () => {
    const response = await request(app)
      .post("/api/auth/logoutUser")
      .set("Cookie", `jwt=${validJwt}`)
      .set("Origin", allowedOrigin);

    expect(response.status).toBe(200);
  });

  it("uses Referer only when Origin is absent and rejects an untrusted fallback", async () => {
    const trustedReferer = await request(app)
      .post("/api/auth/logoutUser")
      .set("Cookie", `jwt=${validJwt}`)
      .set("Referer", `${allowedOrigin}/settings`);
    expect(trustedReferer.status).toBe(200);

    const untrustedReferer = await request(app)
      .post("/api/auth/logoutUser")
      .set("Cookie", `jwt=${validJwt}`)
      .set("Referer", "https://attacker.example.test/page");
    expect(untrustedReferer.status).toBe(403);

    const untrustedOriginWithTrustedReferer = await request(app)
      .post("/api/auth/logoutUser")
      .set("Cookie", `jwt=${validJwt}`)
      .set("Origin", "https://attacker.example.test")
      .set("Referer", `${allowedOrigin}/settings`);
    expect(untrustedOriginWithTrustedReferer.status).toBe(403);
  });

  it("does not apply the Origin check to GET, HEAD, or OPTIONS", async () => {
    const getResponse = await request(app)
      .get("/api/auth/me")
      .set("Cookie", `jwt=${validJwt}`)
      .set("Origin", "https://attacker.example.test");
    expect(getResponse.status).not.toBe(403);

    const headResponse = await request(app)
      .head("/api/auth/me")
      .set("Cookie", `jwt=${validJwt}`)
      .set("Origin", "https://attacker.example.test");
    expect(headResponse.status).not.toBe(403);

    const optionsResponse = await request(app)
      .options("/api/auth/loginUser")
      .set("Cookie", `jwt=${validJwt}`)
      .set("Origin", "https://attacker.example.test");
    expect(optionsResponse.status).not.toBe(403);
  });

  it("does not block login or registration without a cookie and Origin", async () => {
    const login = await request(app)
      .post("/api/auth/loginUser")
      .send({ emailOrUsername: "someone", password: "example" });
    expect(login.status).toBe(401);

    const register = await request(app).post("/api/auth/register").send({});
    expect(register.status).toBe(400);
  });

  it("rejects Mongo operators and dotted/dollar keys before login queries", async () => {
    const response = await request(app)
      .post("/api/auth/loginUser")
      .send({
        email: { $ne: null },
        emailOrUsername: { $ne: null },
        password: "x",
        "email.$ne": "unused",
      });

    expect(response.status).toBe(400);
    expect(mocks.userFindOne).not.toHaveBeenCalled();
  });

  it("sanitizes query keys through Express 5's query parser without assigning req.query", () => {
    const parseQuery = app.get("query parser fn");
    const parsed = parseQuery(
      "username%5B%24ne%5D=null&username.%24ne=other&page=2",
    );

    expect(Object.keys(parsed)).toEqual(["page"]);
    expect(parsed.page).toBe("2");
  });

  it("does not pass search query operators into the user lookup", async () => {
    mocks.userFindOne.mockReturnValue({
      select: vi.fn().mockResolvedValue(null),
    });

    const response = await request(app)
      .get("/api/friends/search/alice1?username%5B%24ne%5D=anything")
      .set("Cookie", `jwt=${validJwt}`)
      .set("Origin", allowedOrigin);

    expect(response.status).toBe(404);
    expect(mocks.userFindOne).toHaveBeenCalledWith({ username: "alice1" });
  });

  it("uses the localhost default outside production and fails fast in production without origins", () => {
    expect(getAllowedOrigins({ NODE_ENV: "test", ALLOWED_ORIGINS: "" })).toEqual(
      ["http://localhost:5173"],
    );

    const production = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", 'await import("./src/app.js")'],
      {
        cwd: backendDirectory,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          SystemRoot: process.env.SystemRoot,
          NODE_ENV: "production",
          ALLOWED_ORIGINS: "",
        },
      },
    );

    expect(production.status).not.toBe(0);
    expect(`${production.stdout}\n${production.stderr}`).toContain(
      "ALLOWED_ORIGINS",
    );
  }, 15000);

  it("sets cookie security options from environment for login and logout", () => {
    process.env.NODE_ENV = "production";
    process.env.COOKIE_SAME_SITE = "lax";
    const loginResponse = { cookie: vi.fn() };
    generateToken(userId, loginResponse);
    const loginOptions = loginResponse.cookie.mock.calls[0][2];

    expect(loginOptions).toMatchObject({
      maxAge: 7 * 24 * 60 * 60 * 1000,
      httpOnly: true,
      sameSite: "lax",
      secure: true,
    });
    expect(loginOptions.domain).toBeUndefined();

    const logoutResponse = {
      cookie: vi.fn(),
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    logoutUser({}, logoutResponse);
    expect(logoutResponse.cookie.mock.calls[0][2]).toMatchObject({
      maxAge: 0,
      httpOnly: true,
      sameSite: "lax",
      secure: true,
    });

    process.env.COOKIE_SAME_SITE = "none";
    expect(() => generateToken(userId, { cookie: vi.fn() })).toThrow(
      "COOKIE_SAME_SITE",
    );
  });
});
