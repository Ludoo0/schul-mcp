import { describe, expect, test } from "bun:test";
import { createAccount, parseQr, registerUntisTools, ToolError } from "../src/lib";

describe("library entry point", () => {
  test("parseQr: valid link → account, invalid → INVALID_INPUT (no secret in the message)", () => {
    const a = parseQr("untis://setschool?url=demo.webuntis.com&school=demo-school&user=max&key=ABCDEFGHIJKLMNOP");
    expect(a).toEqual({ baseUrl: "https://demo.webuntis.com", school: "demo-school", username: "max", secret: "ABCDEFGHIJKLMNOP" });
    let err: unknown;
    try {
      parseQr("untis://setschool?url=demo.webuntis.com&school=demo-school&key=SECRETSECRET");
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ToolError);
    expect((err as ToolError).code).toBe("INVALID_INPUT");
    expect((err as ToolError).message).not.toContain("SECRETSECRET");
  });

  test("exports what the combined server needs", () => {
    expect(typeof createAccount).toBe("function");
    expect(typeof registerUntisTools).toBe("function");
  });
});
