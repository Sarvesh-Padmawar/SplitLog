import { describe, expect, it } from "vitest";
import {
  checkDatabaseSafety,
  getDatabaseNameFromUri,
} from "./dbGuard.js";

describe("getDatabaseNameFromUri", () => {
  it.each([
    ["mongodb://localhost:27017/splitlog", "splitlog"],
    ["mongodb://localhost:27017/splitlog?retryWrites=true", "splitlog"],
    ["mongodb+srv://cluster.example.net/splitlog", "splitlog"],
    ["mongodb+srv://cluster.example.net/splitlog?authSource=admin", "splitlog"],
    [
      "mongodb://alice:p%40ss%3Aword%23value@localhost:27017/splitlog?retryWrites=true",
      "splitlog",
    ],
    ["mongodb://localhost:27017", null],
    ["mongodb://localhost:27017/?retryWrites=true", null],
  ])("extracts database from %s", (uri, expected) => {
    expect(getDatabaseNameFromUri(uri)).toBe(expected);
  });

  it("does not include a malformed URI in parsing errors", () => {
    const secretUri = "mongodb://private-user:private-password@ host/bad";
    expect(() => getDatabaseNameFromUri(secretUri)).toThrow(
      "Invalid MongoDB URI.",
    );
    try {
      getDatabaseNameFromUri(secretUri);
    } catch (error) {
      expect(error.message).not.toContain("private-user");
      expect(error.message).not.toContain("private-password");
      expect(error.message).not.toContain(secretUri);
    }
  });
});

describe("checkDatabaseSafety", () => {
  it("refuses a URI without an explicit database name unless explicitly overridden", () => {
    const result = checkDatabaseSafety({
      uri: "mongodb://localhost:27017/?retryWrites=true",
      nodeEnv: "development",
    });

    expect(result.allowed).toBe(false);
    expect(result.message).toContain('MongoDB would silently use "test"');
    expect(
      checkDatabaseSafety({
        uri: "mongodb://localhost:27017",
        nodeEnv: "development",
        allowDefaultDb: true,
      }).allowed,
    ).toBe(true);
  });

  it.each(["deploy", "PROD", "Live"])(
    "refuses a non-production database containing %s unless overridden",
    (marker) => {
      const result = checkDatabaseSafety({
        uri: `mongodb://localhost:27017/my-${marker}-database`,
        nodeEnv: "development",
      });

      expect(result.allowed).toBe(false);
      expect(result.message.toLowerCase()).toContain(marker.toLowerCase());
      expect(
        checkDatabaseSafety({
          uri: `mongodb://localhost:27017/my-${marker}-database`,
          nodeEnv: "development",
          allowProdDbInDev: true,
        }).allowed,
      ).toBe(true);
    },
  );

  it.each(["dev", "test", "LOCAL"])(
    "warns but allows production databases containing %s",
    (marker) => {
      const result = checkDatabaseSafety({
        uri: `mongodb://localhost:27017/my-${marker}-database`,
        nodeEnv: "production",
      });

      expect(result.allowed).toBe(true);
      expect(result.warning).toContain("WARNING");
      expect(result.warning.toLowerCase()).toContain(marker.toLowerCase());
    },
  );

  it("never includes username or password in returned messages", () => {
    const uri =
      "mongodb://private-user:private%40password@localhost:27017/prod-live-db";
    const result = checkDatabaseSafety({
      uri,
      nodeEnv: "development",
    });

    expect(result.allowed).toBe(false);
    expect(result.message).not.toContain("private-user");
    expect(result.message).not.toContain("private%40password");
    expect(result.message).not.toContain("private@password");
    expect(result.message).not.toContain(uri);

    const productionWarning = checkDatabaseSafety({
      uri:
        "mongodb+srv://private-user:p%40ss%3Aword%23value@cluster.example.net/local-db",
      nodeEnv: "production",
    });
    const returnedMessages = JSON.stringify(productionWarning);
    expect(returnedMessages).not.toContain("private-user");
    expect(returnedMessages).not.toContain("p%40ss%3Aword%23value");
    expect(returnedMessages).not.toContain("p@ss:word#value");
  });

  it("allows an ordinary explicitly named development database", () => {
    expect(
      checkDatabaseSafety({
        uri: "mongodb://localhost:27017/splitlog",
        nodeEnv: "development",
      }),
    ).toMatchObject({ allowed: true, warning: null, message: null });
  });
});
