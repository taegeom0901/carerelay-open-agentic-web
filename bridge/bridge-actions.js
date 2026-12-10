// The actions CareRelay shares with other agent sites, through its action bridge.
// bridge/agent-manifest.json loads this module in the bridge frame, which has no page and
// no relay: so it shares the one thing that is the same for every visitor — the relay
// protocol itself: the four stages, the money rules, the document rules and where the
// insurer's published policy lives.
//
// It shares no write and no relay. A bill belongs to the visitor who opened it, and only
// CareRelay's own page may change it.
import {relayProtocol} from "../scenarios.js";

/**
 * Shares the published relay protocol with any agent site that calls CareRelay's network.
 */
class BridgeActions {
  /**
   * The sites allowed to call this read, as exact origins: this site's own published origin,
   * where the insurer peer lives too, and the two loopback origins the local check uses. No
   * wildcard: a read shared through the bridge names the sites it expects to be called from.
   * The same rules are public in the network definition, which any origin may read directly.
   */
  static CALLERS = ["https://taegeom0901.github.io", "http://localhost:8099", "http://127.0.0.1:8099"];

  /**
   * Register the shared read with the bridge's registry.
   *
   * @param actions The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.protocolAction());
  }

  /**
   * Describe the shared read.
   *
   * @return The action definition.
   */
  static protocolAction() {
    return {
      name: "get_relay_protocol",
      description: "Read CareRelay's published relay protocol: the four stages and the party that answers each, the coinsurance and deductible, the per-visit and annual caps, the documents each claim type needs, when a payment statement is issued, and where the insurer's policy is published. Changes nothing and belongs to no visitor. Call it before telling a visitor what CareRelay does or how a payout is worked out. It prices nothing; a bill runs on CareRelay's own page.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.CALLERS,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      execute: BridgeActions.protocol,
    };
  }

  /**
   * Report the protocol.
   *
   * @return The protocol object.
   */
  static protocol() {
    return relayProtocol();
  }
}

export const registerActions = BridgeActions.registerActions;
