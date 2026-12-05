import { describe, expect, it } from "vitest";
import { isLocalHost } from "./proxy";

describe("host allowlist", () => {
  it("accepts this machine, with or without a port", () => {
    for (const h of ["127.0.0.1", "127.0.0.1:3000", "localhost", "LOCALHOST:3000", "[::1]", "[::1]:3000"]) {
      expect(isLocalHost(h), h).toBe(true);
    }
  });

  it("rejects anything else, including lookalikes", () => {
    for (const h of [
      "",
      "evil.com",
      "127.0.0.1.evil.com",
      "localhost.evil.com:3000",
      "localhost.:3000",
      "[::1]evil.com",
      "[::1]:3000evil",
      "127.1:3000",
      "::1",
      "127.0.0.1:3000:4000",
      "127.0.0.1:",
      "127.0.0.1:123456",
    ]) {
      expect(isLocalHost(h), h).toBe(false);
    }
  });
});
