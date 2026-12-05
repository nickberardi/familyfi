import { describe, expect, it } from "vitest";
import { apiCompatibility } from "@/lib/api-compat";
import { CLIENT_SCOPES, actsLikeAgent, agentMayUseRemoteAccess, homeNetworkOnly, homeNetworkRefusal, homeNetworkRefused, mayHoldScope, signsInForGroup } from "@/lib/client-type";
import { parsePairingCode } from "@/lib/pairing-code";

describe("client types and scopes", () => {
  it("gives each client type its own scopes, stored with their group", () => {
    expect(CLIENT_SCOPES).toEqual({
      app: ["app:full"],
      "app-watch": ["app:rulesOnly"],
      "app-controls": ["app:rulesOnly"],
      me: ["me:askOnly"],
      "me-watch": ["me:askOnly"],
      "me-tv": ["me:askOnly"],
      agent: ["agent:full", "agent:rulesOnly", "agent:readOnly"],
      "home-assistant": ["home-assistant:full"],
    });
    expect(mayHoldScope("home-assistant", "home-assistant:full")).toBe(true);
    expect(mayHoldScope("home-assistant", "agent:full")).toBe(false);
    expect(mayHoldScope("agent", "home-assistant:full")).toBe(false);
    expect(mayHoldScope("app-watch", "app:rulesOnly")).toBe(true);
    expect(mayHoldScope("app-watch", "rulesOnly")).toBe(false);
    expect(mayHoldScope("watch", "app:rulesOnly")).toBe(false);
    expect(mayHoldScope("agent", null)).toBe(false);
    expect(mayHoldScope("me-watch", "me:askOnly")).toBe(true);
    expect(mayHoldScope("me-watch", "app:rulesOnly")).toBe(false);
    expect(mayHoldScope("me-tv", "me:askOnly")).toBe(true);
    expect(mayHoldScope("me-tv", "app:full")).toBe(false);
  });

  it("lets only rules-only and read-only agents use remote access", () => {
    expect(["agent:full", "agent:rulesOnly", "agent:readOnly", "app:full", "app:rulesOnly", "me:askOnly", null].filter(agentMayUseRemoteAccess)).toEqual(["agent:rulesOnly", "agent:readOnly"]);
  });

  it("keeps Home Assistant, a TV and full agents on the home network, and says which one was refused", () => {
    const home = [
      { clientType: "home-assistant", scope: "home-assistant:full" },
      { clientType: "agent", scope: "agent:full" },
      { clientType: "agent", scope: "agent:rulesOnly" },
      { clientType: "agent", scope: "agent:readOnly" },
      { clientType: "app", scope: "app:full" },
      { clientType: "me", scope: "me:askOnly" },
      { clientType: "me-tv", scope: "me:askOnly" },
    ].filter(homeNetworkOnly);
    expect(home.map((device) => device.clientType)).toEqual(["home-assistant", "agent", "me-tv"]);
    expect(homeNetworkRefusal("home-assistant").code).toBe("home_assistant_remote");
    expect(homeNetworkRefusal("me-tv")).toEqual({ code: "tv_remote", message: "A TV connects from the home network only." });
    expect(homeNetworkRefusal("agent").code).toBe("agent_remote");
    expect(["app", "app-watch", "app-controls", "me", "me-watch", "agent", "home-assistant"].filter(actsLikeAgent)).toEqual(["agent", "home-assistant"]);
  });

  it("signs FamilyFi Me, its Watch and its TV in for a group, and nothing else", () => {
    expect(["app", "app-watch", "app-controls", "me", "me-watch", "me-tv", "agent", "home-assistant"].filter(signsInForGroup)).toEqual(["me", "me-watch", "me-tv"]);
  });

  it("reads a pairing code's client type, and a code without one from an older server", () => {
    const encode = (payload: object) => Buffer.from(JSON.stringify(payload)).toString("base64url");
    const base = { version: 1, url: "https://familyfi.local", code: "invite.token", fingerprint: "f".repeat(43) };
    expect(parsePairingCode(encode({ ...base, clientType: "me" })).clientType).toBe("me");
    expect(parsePairingCode(encode(base)).clientType).toBeNull();
  });

  it("checks a client against the floor the server named for its type, else the app's or the watches'", () => {
    const client = { apiVersion: "1.6.0", minServerApi: "0.36.0" };
    expect(apiCompatibility({ apiVersion: "1.7.0", minAppApiVersion: "1.0.0", minApiVersion: "1.7.0" }, client).status).toBe("update_app");
    expect(apiCompatibility({ apiVersion: "1.7.0", minAppApiVersion: "1.7.0", minApiVersion: "1.0.0" }, client).status).toBe("ok");
    expect(apiCompatibility({ apiVersion: "1.7.0", minAppApiVersion: "1.7.0" }, client).status).toBe("update_app");
  });

  it("lets only a TV through the home port, and refuses Home Assistant and a full agent there as through remote access", () => {
    const cases: [{ clientType: string; scope: string }, [boolean, boolean, boolean]][] = [
      [{ clientType: "home-assistant", scope: "home-assistant:full" }, [false, true, true]],
      [{ clientType: "agent", scope: "agent:full" }, [false, true, true]],
      [{ clientType: "me-tv", scope: "me:askOnly" }, [false, true, false]],
      [{ clientType: "app", scope: "app:full" }, [false, false, false]],
      [{ clientType: "agent", scope: "agent:rulesOnly" }, [false, false, false]],
      [{ clientType: "me", scope: "me:askOnly" }, [false, false, false]],
    ];
    for (const [device, [direct, tunnel, home]] of cases) {
      expect(homeNetworkRefused(device, { tunnelled: false }), `${device.scope} direct`).toBe(direct);
      expect(homeNetworkRefused(device, { tunnelled: true }), `${device.scope} tunnel`).toBe(tunnel);
      expect(homeNetworkRefused(device, { tunnelled: true, home: true }), `${device.scope} home port`).toBe(home);
    }
  });
});
