// @effect-diagnostics-next-line nodeBuiltinImport:off - a fake OAuth service for the browser and server
import * as NodeHttp from "node:http";
import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test("connects an OAuth connector with Labs off", WEB, async ({ t3, app, browser, screen }) => {
  let origin = "";
  let callback: string | undefined;
  const service = NodeHttp.createServer((request, response) => {
    const url = new URL(request.url ?? "/", origin);
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(value));
    };
    switch (url.pathname) {
      case "/mcp":
        if (request.headers.authorization === "Bearer fixture-access-token") return json(200, {});
        response.writeHead(401, {
          "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"`,
        });
        return response.end();
      case "/.well-known/oauth-protected-resource/mcp":
        return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
      case "/.well-known/oauth-authorization-server":
        return json(200, {
          issuer: origin,
          authorization_endpoint: `${origin}/authorize`,
          token_endpoint: `${origin}/token`,
          registration_endpoint: `${origin}/register`,
        });
      case "/register":
        return json(201, { client_id: "fixture-client" });
      case "/authorize": {
        const redirect = new URL(url.searchParams.get("redirect_uri")!);
        redirect.searchParams.set("code", "fixture-code");
        redirect.searchParams.set("state", url.searchParams.get("state")!);
        callback = redirect.toString();
        response.writeHead(200, { "content-type": "text/html" });
        return response.end("<h1>Casebook sign-in</h1>");
      }
      case "/token":
        return json(200, { access_token: "fixture-access-token", token_type: "Bearer" });
      default:
        return json(404, {});
    }
  });
  await new Promise<void>((resolve) => service.listen(0, "localhost", resolve));
  const address = service.address();
  if (address === null || typeof address === "string") throw new Error("OAuth port unavailable");
  origin = `http://localhost:${address.port}`;
  try {
    await t3.project("Connector demo");
    await t3.open("/settings/labs");
    await expect(screen.getByRole("switch", "MCP gateway")).toHaveAttribute(
      "aria-checked",
      "false",
    );

    await t3.open("/plugins?pane=connectors");
    await screen.getByRole("button", "Add connector").tap();
    await screen.getByRole("textbox", "URL").fill(`${origin}/mcp`);
    await screen.getByRole("textbox", "Name").fill("casebook");
    await expect(
      screen.getByText("After you add it, use Connect to sign in.", { exact: false }),
    ).toBeVisible();
    await screen.getByRole("button", "Add", { exact: true }).tap();

    await t3.open("/settings/general");
    await screen.getByRole("button", "Tools", { exact: true }).tap();
    const settingsSignIn = screen.getByRole("button", "Sign in to casebook");
    await expect(settingsSignIn).toBeEnabled();
    await settingsSignIn.tap();
    const settingsDialog = screen.getByRole("dialog", "Sign in to casebook");
    await expect(settingsDialog.getByRole("button", "Open sign-in page")).toBeVisible();
    await settingsDialog.getByRole("button", "Cancel").tap();

    await t3.open("/plugins?pane=connectors");
    const connect = screen.getByRole("button", "Connect", { exact: true });
    await expect(connect).toBeVisible();
    expect(await browser.locator('[role="dialog"]').textContent()).not.toMatch(
      /\blabs\b|\bgateway\b/i,
    );
    await expect(screen.getByText(/Muse Code and Pi/)).not.toBeVisible();
    await app.screenshot("connectors-before-sign-in");
    callback = undefined;
    await connect.tap();
    await expect.poll(() => callback !== undefined).toBe(true);
    const dialog = screen.getByRole("dialog", "Sign in to casebook");
    expect(await dialog.textContent()).not.toMatch(/\blabs\b|\bgateway\b/i);
    await dialog.getByRole("textbox").fill(callback!);
    await dialog.getByRole("button", "Finish sign-in").tap();
    await expect(screen.getByRole("button", "Sign out", { exact: true })).toBeVisible();
    await expect(screen.getByText(/Muse Code and Pi/)).toBeVisible();
    await app.screenshot("connectors-after-sign-in");
    await screen.getByRole("button", "Sign out", { exact: true }).tap();
    await expect(connect).toBeVisible();
    await expect(screen.getByText(/Muse Code and Pi/)).not.toBeVisible();
    await t3.open("/settings/labs");
    await expect(screen.getByRole("switch", "MCP gateway")).toHaveAttribute(
      "aria-checked",
      "false",
    );
  } finally {
    await new Promise<void>((resolve) => service.close(() => resolve()));
  }
});
